/*
 * The release workflows' steps: one version for every published package, raised by the Conventional
 * Commits squash-merged since the last tag or as the person releasing asks, with a changelog
 * written from the same commits. Each step is one command the workflows run:
 *
 *   node scripts/release.ts prepare <auto|patch|minor|major> <ref> <default branch>
 *       prepare-release: writes the next version in every manifest and its changelog section, and
 *       gives the version as the step's output.
 *   node scripts/release.ts check-base <release commit> <default branch>
 *       prepare-release: refuses a release the default branch has moved past since it was prepared.
 *   node scripts/release.ts check-branch <version> <release commit>
 *       prepare-release: refuses a release branch on the remote that does not hold this release.
 *   node scripts/release.ts check-sync <version>
 *       tag-release: refuses unless every package and the changelog's top section name the version.
 *   node scripts/release.ts check-merged <release commit> <merge commit>
 *       tag-release: refuses a release squash-merged onto another commit than it was prepared on.
 *   node scripts/release.ts check-tag <ref type> <ref name> <default branch>
 *       publish-packages: refuses anything but a v tag of the packages' version on the default
 *       branch, with its section in the changelog.
 *   node scripts/release.ts notes <version>
 *       publish-packages: prints the version's changelog section, for the GitHub Release.
 *   node scripts/release.ts publish-order <version> <tarball>...
 *       publish-packages: prints each tarball's package name and path, one to a line, every package
 *       after the ones it depends on or takes as a peer, and refuses one of another version.
 *
 * The script commits, pushes, tags and publishes nothing; the workflows do.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A commit as `git log` gives it. */
export type Commit = { readonly sha: string; readonly subject: string; readonly body: string };

/** What a Conventional Commit's subject and body say. `breaking` is its note, empty for a `!` alone. */
export type ParsedCommit = {
  readonly type: string;
  readonly scope: string | undefined;
  readonly description: string;
  readonly breaking: string | undefined;
};

/** How to raise the version: from the commits, or the part the person releasing names. */
export type Bump = "auto" | "patch" | "minor" | "major";

/** What a command printed on standard output, and how it exited. */
export type Ran = { readonly status: number; readonly stdout: string };

/** Everything a step touches outside itself, so a test can stand in for each. */
export type ReleaseIo = {
  /** Runs a command and gives what it printed. */
  readonly exec: (command: string, args: readonly string[]) => Ran;
  readonly readFile: (path: string) => string | undefined;
  readonly writeFile: (path: string, text: string) => void;
  /** Today's date, as YYYY-MM-DD. */
  readonly today: () => string;
  /** Tells the person reading the workflow's log, on standard error. */
  readonly say: (line: string) => void;
  /** Writes a step's result on standard output, such as the release notes. */
  readonly print: (text: string) => void;
  /** Sets one of the step's outputs, which later steps read. */
  readonly output: (name: string, value: string) => void;
  /** The manifest of every published package, from the repository's root. */
  readonly manifestPaths: readonly string[];
};

/** Why a release step will not go on; the script says it and changes nothing. */
class Refusal extends Error {}

const conventional = /^(?<type>[a-z]+)(?:\((?<scope>[^()]+)\))?(?<bang>!)?: (?<description>\S.*)$/u;
const breakingFooter = /^BREAKING[ -]CHANGE: (?<note>.+)$/mu;

export function parseCommit(commit: Commit): ParsedCommit | undefined {
  const match = conventional.exec(commit.subject);
  if (match?.groups === undefined) {
    return undefined;
  }
  const { type = "", scope, bang, description = "" } = match.groups;
  const note = breakingFooter.exec(commit.body)?.groups?.["note"];
  return {
    type,
    scope,
    description,
    breaking: note ?? (bang === undefined ? undefined : ""),
  };
}

type Level = "major" | "minor" | "patch";

function versionParts(version: string): readonly [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(version);
  if (match === null) {
    throw new Refusal(`${version} is not a version of three numbers, such as 0.1.0.`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * The version after `current`: the part `bump` names, or, for `auto`, the one the commits since
 * its tag call for, or undefined when none of them is a feature, a fix or a breaking change. Below 1.0 a breaking change raises the minor and
 * anything else the patch; from 1.0 a breaking change raises the major, a feature the minor and a
 * fix the patch. The first release, from 0.0.0, is 0.1.0.
 */
export function nextVersion(
  current: string,
  commits: readonly Commit[],
  bump: Bump = "auto",
): string | undefined {
  const [major, minor, patch] = versionParts(current);
  if (current === "0.0.0") {
    if (bump === "patch" || bump === "major") {
      throw new Refusal(
        `The first release is 0.1.0, so it is not a ${bump}. Ask for auto or minor.`,
      );
    }
    return "0.1.0";
  }
  if (bump !== "auto") {
    return raised(major, minor, patch, bump);
  }
  const levels = new Set(
    commits.flatMap((commit): Level[] => {
      const parsed = parseCommit(commit);
      if (parsed === undefined) {
        return [];
      }
      if (parsed.breaking !== undefined) {
        return [major === 0 ? "minor" : "major"];
      }
      if (parsed.type === "feat") {
        return [major === 0 ? "patch" : "minor"];
      }
      return parsed.type === "fix" ? ["patch"] : [];
    }),
  );
  const level = (["major", "minor", "patch"] as const).find((candidate) => levels.has(candidate));
  return level === undefined ? undefined : raised(major, minor, patch, level);
}

function raised(major: number, minor: number, patch: number, level: Level): string {
  if (level === "major") {
    return `${String(major + 1)}.0.0`;
  }
  return level === "minor"
    ? `${String(major)}.${String(minor + 1)}.0`
    : `${String(major)}.${String(minor)}.${String(patch + 1)}`;
}

/**
 * A breaking change's note as a sentence: its first letter capitalised. It stays on its entry's
 * line, since a paragraph under one entry would make the list loose and the formatter rewrite it.
 */
function sentenceOf(note: string): string {
  return `${note.charAt(0).toUpperCase()}${note.slice(1)}`;
}

function entryOf(parsed: ParsedCommit): string {
  return parsed.scope === undefined ? parsed.description : `${parsed.scope}: ${parsed.description}`;
}

/**
 * The changelog's section for `version`: the breaking changes, the features and the fixes among the
 * commits, each under its heading. The first release lists nothing, as there is nothing before it.
 */
export function changelogSection(
  version: string,
  date: string,
  commits: readonly Commit[],
  first: boolean,
): string {
  const heading = `## ${version} (${date})\n\n`;
  if (first) {
    return `${heading}The first release.\n`;
  }
  const parsed = commits.flatMap((commit) => {
    const read = parseCommit(commit);
    return read === undefined ? [] : [read];
  });
  const groups: readonly (readonly [string, readonly string[]])[] = [
    [
      "Breaking changes",
      parsed.flatMap((item) =>
        item.breaking === undefined
          ? []
          : [
              item.breaking === ""
                ? entryOf(item)
                : `${entryOf(item)}. ${sentenceOf(item.breaking)}`,
            ],
      ),
    ],
    [
      "Features",
      parsed.filter((item) => item.breaking === undefined && item.type === "feat").map(entryOf),
    ],
    [
      "Fixes",
      parsed.filter((item) => item.breaking === undefined && item.type === "fix").map(entryOf),
    ],
  ];
  const blocks = groups
    .filter(([, entries]) => entries.length > 0)
    .map(
      ([title, entries]) => `### ${title}\n\n${entries.map((entry) => `- ${entry}`).join("\n")}\n`,
    );
  return `${heading}${blocks.join("\n")}`;
}

/** The changelog with `section` above the sections before it. */
export function withChangelog(existing: string | undefined, section: string): string {
  const title = "# Changelog\n\n";
  const earlier = existing === undefined ? "" : existing.replace(/^# Changelog\n\n/u, "");
  return earlier === "" ? `${title}${section}` : `${title}${section}\n${earlier}`;
}

/** A manifest's text with its top-level version set to `version`, its layout kept. */
export function withVersion(text: string, version: string): string {
  const line = /^ {2}"version": "[^"]*",?$/mu;
  if (!line.test(text)) {
    throw new Refusal('A package.json has no version line, "version": "...", to change.');
  }
  return text.replace(line, (found) => found.replace(/"[^"]*"(,?)$/u, `"${version}"$1`));
}

const field = "\u001f";
const record = "\u001e";
const logFormat = "--format=%H%x1f%s%x1f%b%x1e";

/** The commits `git log` printed with the format the script asks for. */
export function readLog(output: string): Commit[] {
  return output
    .split(record)
    .map((entry) => entry.replace(/^\n/u, ""))
    .filter((entry) => entry.trim() !== "")
    .map((entry) => {
      const [sha = "", subject = "", body = ""] = entry.split(field);
      return { sha, subject, body: body.trim() };
    });
}

/** A version's section of the changelog, without its heading, or undefined when it has none. */
export function sectionOf(changelog: string, version: string): string | undefined {
  const escaped = version.replaceAll(".", "\\.");
  const match = new RegExp(
    `^## ${escaped} \\([^)]*\\)\\n\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`,
    "mu",
  ).exec(changelog);
  return match?.[1]?.replace(/\n+$/u, "\n");
}

const bumps: readonly Bump[] = ["auto", "patch", "minor", "major"];

function isBump(word: string): word is Bump {
  return (bumps as readonly string[]).includes(word);
}

function git(io: ReleaseIo, args: readonly string[], what: string): string {
  const ran = io.exec("git", args);
  if (ran.status !== 0) {
    throw new Refusal(`git ${args.join(" ")} failed, so ${what} could not be found.`);
  }
  return ran.stdout;
}

/** The one version every published package has. */
function sharedVersion(io: ReleaseIo): string {
  const versions = io.manifestPaths.map((path) => {
    const text = io.readFile(path);
    const version = text === undefined ? undefined : /^ {2}"version": "([^"]*)"/mu.exec(text)?.[1];
    if (version === undefined) {
      throw new Refusal(`${path} has no version.`);
    }
    return version;
  });
  const distinct = [...new Set(versions)];
  if (distinct.length !== 1 || distinct[0] === undefined) {
    throw new Refusal(
      `The packages must share one version, and they have ${distinct.join(", ")}. Set them alike, then run the release again.`,
    );
  }
  return distinct[0];
}

function prepare(io: ReleaseIo, bump: string, ref: string, defaultBranch: string): void {
  if (!isBump(bump)) {
    throw new Refusal(`${bump} is not a bump. Ask for auto, patch, minor or major.`);
  }
  if (ref !== defaultBranch) {
    throw new Refusal(
      `A release is prepared from ${defaultBranch}, not from ${ref}. Run the workflow from ${defaultBranch}.`,
    );
  }
  if (git(io, ["status", "--porcelain"], "the state of the tree").trim() !== "") {
    throw new Refusal("The tree has changes, so the release would not be the default branch's.");
  }
  const current = sharedVersion(io);
  const lastTag =
    git(io, ["tag", "--list", "v*.*.*", "--sort=-v:refname"], "the last release's tag")
      .split("\n")[0]
      ?.trim() ?? "";
  const first = lastTag === "";
  if (first && current !== "0.0.0") {
    throw new Refusal(
      `No release is tagged, but the packages are at ${current}. The first release starts from 0.0.0: set the packages to 0.0.0, or push the tag v${current} if that release was made, then run the release again.`,
    );
  }
  if (!first && lastTag !== `v${current}`) {
    throw new Refusal(
      `The last release's tag is ${lastTag}, but the packages are at ${current}. Set them to the tag's version, then run the release again.`,
    );
  }
  const commits = first
    ? []
    : readLog(
        git(io, ["log", logFormat, `${lastTag}..HEAD`], "the commits since the last release"),
      );
  const version = nextVersion(current, commits, bump);
  if (version === undefined) {
    throw new Refusal(
      `Nothing to release: no commit since ${lastTag} is a feature, a fix or a breaking change. Ask for patch, minor or major to release anyway.`,
    );
  }
  for (const path of io.manifestPaths) {
    io.writeFile(path, withVersion(io.readFile(path) ?? "", version));
  }
  const section = changelogSection(version, io.today(), commits, first);
  io.writeFile("CHANGELOG.md", withChangelog(io.readFile("CHANGELOG.md"), section));
  io.output("version", version);
  io.output("previous", lastTag);
  io.say(`Prepared ${version}${first ? ", the first release" : `, after ${lastTag}`}.`);
}

/** The commit `branch` is at on origin, or undefined when origin has no such branch. */
function remoteTip(io: ReleaseIo, branch: string): string | undefined {
  const listed = git(
    io,
    ["ls-remote", "--heads", "origin", `refs/heads/${branch}`],
    `${branch} on origin`,
  );
  return listed.trim() === "" ? undefined : listed.split("\t")[0];
}

function checkBaseOf(io: ReleaseIo, releaseCommit: string, defaultBranch: string): void {
  const preparedOn = git(
    io,
    ["rev-parse", `${releaseCommit}^`],
    "the commit the release was prepared on",
  ).trim();
  const tip = remoteTip(io, defaultBranch);
  if (tip !== preparedOn) {
    throw new Refusal(
      `The release was prepared on ${preparedOn}, but ${defaultBranch} is at ${tip ?? "no commit"} on origin, so tag-release would refuse it. Close the release's pull request and delete its branch if this run made them, then run prepare-release again.`,
    );
  }
}

function checkBranchOf(io: ReleaseIo, version: string, releaseCommit: string): void {
  const branch = `release/packages-v${version}`;
  const tip = remoteTip(io, branch);
  if (tip === undefined) {
    return;
  }
  if (tip !== releaseCommit) {
    throw new Refusal(
      `${branch} is on origin at ${tip}, which is not this run's release, ${releaseCommit}. Close its pull request if it has one, delete the branch, then choose Re-run failed jobs.`,
    );
  }
  io.say(`${branch} is on origin already with this run's release.`);
}

function checkSyncOf(io: ReleaseIo, version: string): void {
  const shared = sharedVersion(io);
  if (shared !== version) {
    throw new Refusal(`The packages are at ${shared}, but the release is ${version}.`);
  }
  const top = /^## (\d+\.\d+\.\d+) \(/mu.exec(io.readFile("CHANGELOG.md") ?? "")?.[1];
  if (top !== version) {
    throw new Refusal(
      `CHANGELOG.md's top section is ${top ?? "missing"}, but the release is ${version}.`,
    );
  }
}

function checkMergedOf(io: ReleaseIo, releaseCommit: string, mergeCommit: string): void {
  // The release was read from the default branch when it was prepared. A commit that landed after
  // that, a breaking one perhaps, would be published under a version and a changelog that never
  // counted it, so the squash-merged release must sit on the commit the release branch started from.
  const preparedOn = git(
    io,
    ["rev-parse", `${releaseCommit}^`],
    "the commit the release was prepared on",
  ).trim();
  const mergedOnto = git(
    io,
    ["rev-parse", `${mergeCommit}^`],
    "the commit the release was merged onto",
  ).trim();
  if (preparedOn !== mergedOnto) {
    throw new Refusal(
      `The release was prepared on ${preparedOn}, but it was merged onto ${mergedOnto}, so the default branch moved in between. Revert the merged release commit through a pull request, then run the prepare-release workflow again.`,
    );
  }
}

function checkTagOf(io: ReleaseIo, refType: string, refName: string, defaultBranch: string): void {
  if (refType !== "tag") {
    throw new Refusal(
      `The packages are published from a release tag, and ${refName} is not a tag but a ${refType}.`,
    );
  }
  const match = /^v(\d+\.\d+\.\d+)$/u.exec(refName);
  if (match === null) {
    throw new Refusal(`${refName} is not a release tag, v and a version such as v0.1.0.`);
  }
  const version = sharedVersion(io);
  if (match[1] !== version) {
    throw new Refusal(`${refName} names ${match[1] ?? ""}, but the packages are at ${version}.`);
  }
  // The workflow checks out every branch, so the default branch's tip is there to compare with.
  if (
    io.exec("git", ["merge-base", "--is-ancestor", "HEAD", `origin/${defaultBranch}`]).status !== 0
  ) {
    throw new Refusal(`${refName} is not on ${defaultBranch}, so it is not published.`);
  }
  // A tag pushed by hand may name a version no release prepared; it is refused here, before
  // anything is published, rather than when the GitHub Release is made.
  if (sectionOf(io.readFile("CHANGELOG.md") ?? "", version) === undefined) {
    throw new Refusal(
      `CHANGELOG.md has no section for ${version}, so ${refName} is not published.`,
    );
  }
}

function notesOf(io: ReleaseIo, version: string): void {
  const section = sectionOf(io.readFile("CHANGELOG.md") ?? "", version);
  if (section === undefined) {
    throw new Refusal(`CHANGELOG.md has no section for ${version}.`);
  }
  io.print(section);
}

/** A packed tarball's package: its name and the names it depends on or takes as a peer. */
type Packed = { readonly file: string; readonly name: string; readonly needs: readonly string[] };

function packedOf(io: ReleaseIo, version: string, file: string): Packed {
  const read = io.exec("tar", ["-xzOf", file, "package/package.json"]);
  if (read.status !== 0) {
    throw new Refusal(`tar could not read the manifest in ${file}.`);
  }
  const manifest = JSON.parse(read.stdout) as {
    readonly name?: unknown;
    readonly version?: unknown;
    readonly dependencies?: Readonly<Record<string, string>>;
    readonly peerDependencies?: Readonly<Record<string, string>>;
    readonly optionalDependencies?: Readonly<Record<string, string>>;
  };
  if (typeof manifest.name !== "string" || manifest.name === "") {
    throw new Refusal(`${file} holds a manifest with no package name.`);
  }
  if (manifest.version !== version) {
    throw new Refusal(
      `${file} holds ${manifest.name} ${String(manifest.version)}, not the release's ${version}.`,
    );
  }
  return {
    file,
    name: manifest.name,
    needs: [
      manifest.dependencies,
      manifest.peerDependencies,
      manifest.optionalDependencies,
    ].flatMap((ranges) => Object.keys(ranges ?? {})),
  };
}

/** The package every other takes as a peer, published first so none is ever without it. */
const core = "@ledgerlib/core";

/** Where a package ranks among those ready to publish: the core before the rest. */
function rankOf(name: string): number {
  return name === core ? 0 : 1;
}

function publishOrderOf(io: ReleaseIo, version: string, files: readonly string[]): void {
  if (files.length === 0) {
    throw new Refusal("There are no tarballs to publish.");
  }
  const byName = new Map<string, Packed>();
  for (const packed of files.map((file) => packedOf(io, version, file))) {
    const other = byName.get(packed.name);
    if (other !== undefined) {
      throw new Refusal(`${other.file} and ${packed.file} both hold ${packed.name}.`);
    }
    byName.set(packed.name, packed);
  }
  const ordered: Packed[] = [];
  let waiting = [...byName.values()].toSorted(
    (a, b) => rankOf(a.name) - rankOf(b.name) || (a.name < b.name ? -1 : 1),
  );
  while (waiting.length > 0) {
    const placed = new Set(ordered.map((packed) => packed.name));
    const ready = waiting.filter((packed) =>
      packed.needs.every((name) => !byName.has(name) || placed.has(name)),
    );
    if (ready.length === 0) {
      throw new Refusal(
        `${waiting.map((packed) => packed.name).join(", ")} need each other, so no order publishes them.`,
      );
    }
    const next = ready[0] as Packed;
    ordered.splice(ordered.length, 0, next);
    waiting = waiting.filter((packed) => packed !== next);
  }
  io.print(ordered.map((packed) => `${packed.name} ${packed.file}\n`).join(""));
}

function attempt(io: ReleaseIo, step: () => void): number {
  try {
    step();
    return 0;
  } catch (error) {
    if (error instanceof Refusal) {
      io.say(error.message);
      return 1;
    }
    throw error;
  }
}

export function prepareRelease(
  io: ReleaseIo,
  bump: string,
  ref: string,
  defaultBranch: string,
): number {
  return attempt(io, () => {
    prepare(io, bump, ref, defaultBranch);
  });
}

export function checkBase(io: ReleaseIo, releaseCommit: string, defaultBranch: string): number {
  return attempt(io, () => {
    checkBaseOf(io, releaseCommit, defaultBranch);
  });
}

export function checkBranch(io: ReleaseIo, version: string, releaseCommit: string): number {
  return attempt(io, () => {
    checkBranchOf(io, version, releaseCommit);
  });
}

export function checkSync(io: ReleaseIo, version: string): number {
  return attempt(io, () => {
    checkSyncOf(io, version);
  });
}

export function checkMerged(io: ReleaseIo, releaseCommit: string, mergeCommit: string): number {
  return attempt(io, () => {
    checkMergedOf(io, releaseCommit, mergeCommit);
  });
}

export function checkTag(
  io: ReleaseIo,
  refType: string,
  refName: string,
  defaultBranch: string,
): number {
  return attempt(io, () => {
    checkTagOf(io, refType, refName, defaultBranch);
  });
}

export function releaseNotes(io: ReleaseIo, version: string): number {
  return attempt(io, () => {
    notesOf(io, version);
  });
}

export function publishOrder(io: ReleaseIo, version: string, files: readonly string[]): number {
  return attempt(io, () => {
    publishOrderOf(io, version, files);
  });
}

const root = join(import.meta.dirname, "..");

/** The manifest of every package under `root`'s packages folder that is not private. */
export function publishedManifestPaths(repository: string): string[] {
  return readdirSync(join(repository, "packages"))
    .map((folder) => `packages/${folder}/package.json`)
    .filter((path) => {
      const manifest = JSON.parse(readFileSync(join(repository, path), "utf8")) as {
        readonly private?: unknown;
      };
      return manifest.private !== true;
    });
}

const nodeIo: ReleaseIo = {
  exec: (command, args) => {
    const ran = spawnSync(command, args, { cwd: root, encoding: "utf8" });
    return { status: ran.status ?? 1, stdout: ran.stdout ?? "" };
  },
  readFile: (path) => {
    try {
      return readFileSync(join(root, path), "utf8");
    } catch {
      return undefined;
    }
  },
  writeFile: (path, text) => {
    writeFileSync(join(root, path), text);
  },
  today: () => new Date().toISOString().slice(0, 10),
  say: (line) => {
    process.stderr.write(`${line}\n`);
  },
  print: (text) => {
    process.stdout.write(text);
  },
  output: (name, value) => {
    const file = process.env["GITHUB_OUTPUT"];
    if (file === undefined || file === "") {
      process.stdout.write(`${name}=${value}\n`);
    } else {
      appendFileSync(file, `${name}=${value}\n`);
    }
  },
  manifestPaths: publishedManifestPaths(root),
};

const usage =
  "Usage: node scripts/release.ts prepare <auto|patch|minor|major> <ref> <default branch> | check-base <release commit> <default branch> | check-branch <version> <release commit> | check-sync <version> | check-merged <release commit> <merge commit> | check-tag <ref type> <ref name> <default branch> | notes <version> | publish-order <version> <tarball>...";

function main(argv: readonly string[]): number {
  const [step, ...words] = argv;
  const [first = "", second = "", third = ""] = words;
  if (step === "prepare" && words.length === 3) {
    return prepareRelease(nodeIo, first, second, third);
  }
  if (step === "check-base" && words.length === 2) {
    return checkBase(nodeIo, first, second);
  }
  if (step === "check-branch" && words.length === 2) {
    return checkBranch(nodeIo, first, second);
  }
  if (step === "check-sync" && words.length === 1) {
    return checkSync(nodeIo, first);
  }
  if (step === "check-merged" && words.length === 2) {
    return checkMerged(nodeIo, first, second);
  }
  if (step === "check-tag" && words.length === 3) {
    return checkTag(nodeIo, first, second, third);
  }
  if (step === "notes" && words.length === 1) {
    return releaseNotes(nodeIo, first);
  }
  if (step === "publish-order" && words.length >= 1) {
    return publishOrder(nodeIo, first, words.slice(1));
  }
  nodeIo.say(usage);
  return 2;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
