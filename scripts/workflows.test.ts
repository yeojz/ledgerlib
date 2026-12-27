/*
 * The workflows publish the packages, so the properties that keep a release safe are held here:
 * what starts each workflow, where its jobs run and what they may do, that
 * no value reaches a shell but through the environment, that no checkout keeps a token, that the
 * guards tag-release runs refuse what they should, that only the jobs that publish to npm and to
 * GitHub Pages may ask for an OIDC token, and that only publish-packages publishes to npm.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const folder = join(import.meta.dirname, "..", ".github", "workflows");

/** A workflow's lines with comments and blank lines left out. */
function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/\s+#\s.*$/u, "").trimEnd())
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** The lines of the key `key` at `indent` spaces, itself included, until the next key as shallow. */
function block(lines: readonly string[], key: string, indent: number): string[] {
  const at = lines.findIndex(
    (line) =>
      line === `${" ".repeat(indent)}${key}:` || line.startsWith(`${" ".repeat(indent)}${key}: `),
  );
  if (at === -1) {
    return [];
  }
  const end = lines.findIndex((line, index) => index > at && indentOf(line) <= indent);
  return lines.slice(at, end === -1 ? undefined : end);
}

const workflows = new Map(
  readdirSync(folder).map((name) => [name, linesOf(readFileSync(join(folder, name), "utf8"))]),
);
const names = [...workflows.keys()].toSorted();

function workflow(name: string): string[] {
  const lines = workflows.get(name);
  if (lines === undefined) {
    throw new Error(`There is no workflow ${name}.`);
  }
  return lines;
}

function jobIds(name: string): string[] {
  return block(workflow(name), "jobs", 0)
    .filter((line) => /^ {2}\S/u.test(line))
    .map((line) => line.trim().replace(/:$/u, ""));
}

function job(name: string, id: string): string[] {
  return block(block(workflow(name), "jobs", 0), id, 2);
}

type Step = { readonly name: string; readonly lines: readonly string[] };

function steps(lines: readonly string[]): Step[] {
  const items: string[][] = [];
  for (const line of block(lines, "steps", 4).slice(1)) {
    if (line.startsWith("      - ")) {
      items.splice(items.length, 0, [line]);
    } else {
      items.at(-1)?.splice(Infinity, 0, line);
    }
  }
  return items.map((item) => ({
    name: /- name: (.+)$/u.exec(item[0] ?? "")?.[1] ?? item[0]?.trim() ?? "",
    lines: item,
  }));
}

/** Every job of every workflow, with its workflow's name. */
const jobs = names.flatMap((name) =>
  jobIds(name).map((id) => ({ name, id, lines: job(name, id) })),
);
const allSteps = jobs.flatMap(({ name, id, lines }) =>
  steps(lines).map((found) => ({ workflow: name, job: id, ...found })),
);

function step(lines: readonly string[], name: string): Step {
  const found = steps(lines).find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`There is no step ${name}.`);
  }
  return found;
}

/** A step's shell script: its run: line's value, or the lines of its run: | block. */
function runOf(found: Step): string | undefined {
  const at = found.lines.findIndex((line) => /^\s+(?:- )?run: /u.test(line));
  if (at === -1) {
    return undefined;
  }
  const value = (found.lines[at] ?? "").replace(/^\s+(?:- )?run: /u, "");
  if (value !== "|") {
    return value;
  }
  const deeper = found.lines.slice(at + 1);
  const end = deeper.findIndex((line) => indentOf(line) <= 8);
  return (end === -1 ? deeper : deeper.slice(0, end)).map((line) => line.slice(10)).join("\n");
}

/** A step's env: block, as names to their written values. */
function envOf(lines: readonly string[], indent: number): Map<string, string> {
  return new Map(
    block(lines, "env", indent)
      .slice(1)
      .map((line) => {
        const [key = "", ...rest] = line.trim().split(": ");
        return [key, rest.join(": ").replace(/^"(.*)"$/u, "$1")];
      }),
  );
}

/** The jobs, by their workflow's name and their id, with a line that matches `pattern`. */
function jobsWith(pattern: RegExp): string[] {
  return jobs
    .filter(({ lines }) => lines.some((line) => pattern.test(line)))
    .map(({ name, id }) => `${name} ${id}`);
}

describe("the workflows", () => {
  it("are the five release, docs and CI workflows, so a new one is reviewed here", () => {
    expect(names).toEqual([
      "ci.yml",
      "prepare-release.yml",
      "publish-docs.yml",
      "publish-packages.yml",
      "tag-release.yml",
    ]);
  });

  it("start only on their own triggers, and never on a pull request's base or another workflow", () => {
    const triggers = Object.fromEntries(
      names.map((name) => [name, block(workflow(name), "on", 0)]),
    );
    expect(triggers["ci.yml"]).toEqual([
      "on:",
      "  push:",
      "    branches: [main]",
      "  pull_request:",
      "    types: [opened, synchronize, reopened, ready_for_review]",
    ]);
    expect(triggers["prepare-release.yml"]?.slice(0, 2)).toEqual(["on:", "  workflow_dispatch:"]);
    expect(triggers["publish-docs.yml"]?.slice(0, 2)).toEqual(["on:", "  workflow_dispatch:"]);
    expect(triggers["tag-release.yml"]).toEqual([
      "on:",
      "  pull_request:",
      "    types:",
      "      - closed",
    ]);
    expect(triggers["publish-packages.yml"]).toEqual([
      "on:",
      "  workflow_dispatch:",
      "  push:",
      '    tags: ["v*.*.*"]',
    ]);
    for (const name of names) {
      expect(
        workflow(name).filter((line) => /pull_request_target|workflow_run/u.test(line)),
      ).toEqual([]);
    }
  });

  it("give no job a condition but the two the release depends on", () => {
    const conditions = jobs.flatMap(({ name, id, lines }) =>
      lines.filter((line) => /^ {4}if:/u.test(line)).map((line) => `${name} ${id} ${line.trim()}`),
    );
    expect(conditions).toEqual([
      "ci.yml check if: github.event_name == 'push' || github.event.pull_request.draft == false",
      "tag-release.yml tag-release if: ${{ github.event.pull_request.merged == true && contains(github.event.pull_request.labels.*.name, 'ci-release') }}",
    ]);
  });

  it("let no step be skipped or fail quietly", () => {
    expect(
      allSteps.filter((found) =>
        found.lines.some((line) => /^\s+(?:- )?(?:if|continue-on-error):/u.test(line)),
      ),
    ).toEqual([]);
    for (const name of names) {
      expect(workflow(name).filter((line) => /continue-on-error/u.test(line))).toEqual([]);
    }
  });

  it("pass every value a shell reads through the environment, never into the script", () => {
    const scripts = allSteps.flatMap((found) => {
      const run = runOf(found);
      return run === undefined ? [] : [{ where: `${found.workflow} ${found.name}`, run }];
    });
    expect(scripts.length).toBeGreaterThan(10);
    expect(scripts.filter(({ run }) => run.includes("${{"))).toEqual([]);
  });

  it("pin every action they use to a commit", () => {
    const uses = names.flatMap((name) =>
      workflow(name).filter((line) => /^\s+(?:- )?uses: /u.test(line)),
    );
    expect(uses.length).toBeGreaterThan(10);
    for (const line of uses) {
      expect(line).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40}$/u);
    }
  });

  it("keep no token in .git/config after any checkout", () => {
    const checkouts = allSteps.filter((found) =>
      found.lines.some((line) => line.includes("uses: actions/checkout@")),
    );
    expect(checkouts).toHaveLength(8);
    for (const found of checkouts) {
      expect({
        where: `${found.workflow} ${found.job}`,
        lines: found.lines.filter((line) => line.includes("persist-credentials")),
      }).toEqual({
        where: `${found.workflow} ${found.job}`,
        lines: ["          persist-credentials: false"],
      });
    }
  });

  it("hand the workflow's token only to the steps that push, tag, dispatch, fetch or read a release", () => {
    const holders = allSteps
      .filter((found) => found.lines.some((line) => line.includes("github.token")))
      .map((found) => `${found.workflow} ${found.name}`);
    expect(holders).toEqual([
      "prepare-release.yml Push the release branch",
      "prepare-release.yml Open the release pull request",
      "publish-docs.yml Find the version",
      "publish-packages.yml Create the GitHub Release",
      "tag-release.yml Verify the release was merged onto the commit it was prepared on",
      "tag-release.yml Create the release tag",
      "tag-release.yml Publish the tag",
    ]);
  });

  it("fetch the history each check reads", () => {
    for (const found of allSteps) {
      const run = runOf(found) ?? "";
      if (/release\.ts (?:check-tag|prepare)/u.test(run)) {
        const checkout = steps(job(found.workflow, found.job)).find((candidate) =>
          candidate.lines.some((line) => line.includes("uses: actions/checkout@")),
        );
        expect({
          where: `${found.workflow} ${found.job}`,
          depth: checkout?.lines.includes("          fetch-depth: 0"),
        }).toEqual({
          where: `${found.workflow} ${found.job}`,
          depth: true,
        });
      }
    }
    const tag = job("tag-release.yml", "tag-release");
    expect(step(tag, "Checkout the merge commit").lines).toContain("          fetch-depth: 2");
    expect(
      runOf(step(tag, "Verify the release was merged onto the commit it was prepared on")),
    ).toContain('git fetch --depth=2 origin "+refs/pull/$PR_NUMBER/head"');
  });

  it("let only the jobs that publish to npm and to GitHub Pages ask for an OIDC token", () => {
    expect(jobsWith(/id-token/u)).toEqual([
      "publish-docs.yml deploy",
      "publish-packages.yml publish",
    ]);
    expect(jobsWith(/\b(?:pnpm|npm)\b.*\bpublish\b(?!-)/u)).toEqual([
      "publish-packages.yml publish",
    ]);
    expect(jobsWith(/pages: write/u)).toEqual(["publish-docs.yml deploy"]);
    for (const name of names) {
      expect(block(workflow(name), "permissions", 0).join("\n")).toMatch(
        /^permissions:(?: \{\}|\n {2}contents: read)$/u,
      );
    }
  });
});

describe("each job", () => {
  it.each([
    ["ci.yml", "check", "test", undefined],
    ["prepare-release.yml", "verify", "general", ["contents: read"]],
    [
      "prepare-release.yml",
      "open-pull-request",
      "general",
      ["contents: write", "pull-requests: write"],
    ],
    ["publish-docs.yml", "build", undefined, undefined],
    ["publish-docs.yml", "deploy", "github-pages", ["pages: write", "id-token: write"]],
    ["tag-release.yml", "tag-release", undefined, ["contents: write", "actions: write"]],
    ["publish-packages.yml", "dry-run", "general", ["contents: read"]],
    ["publish-packages.yml", "publish", "production", ["contents: read", "id-token: write"]],
    ["publish-packages.yml", "release", "production", ["contents: write"]],
  ])(
    "%s %s runs in its environment with only the permissions it needs",
    (name, id, environment, permissions) => {
      const lines = job(name, id);
      expect(lines.filter((line) => line.startsWith("    environment:"))).toEqual(
        environment === undefined ? [] : [`    environment: ${environment}`],
      );
      expect(
        block(lines, "permissions", 4)
          .slice(1)
          .map((line) => line.trim()),
      ).toEqual(permissions ?? []);
    },
  );
});

describe("prepare-release", () => {
  const verify = job("prepare-release.yml", "verify");
  const open = job("prepare-release.yml", "open-pull-request");
  const made: string[] = [];
  afterAll(() => {
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
  });

  it("installs without lifecycle scripts, so no developer hook runs on the release commit", () => {
    expect(runOf(step(verify, "Install dependencies"))).toBe(
      "pnpm install --frozen-lockfile --ignore-scripts",
    );
  });

  it("commits the release with a message the commit-msg hook would pass, since no hook checks it there", () => {
    const run = runOf(step(verify, "Commit the release")) ?? "";
    const commit = /^git commit -m "([^"]+)" -m "([^"]+)"$/mu.exec(run);
    expect(commit).not.toBeNull();
    const message = `${commit?.[1] ?? ""}\n\n${commit?.[2] ?? ""}\n`.replaceAll(
      "$VERSION",
      "0.1.0",
    );
    const file = join(mkdtempSync(join(tmpdir(), "ledgerlib-commit-msg-")), "COMMIT_EDITMSG");
    made.splice(made.length, 0, join(file, ".."));
    writeFileSync(file, message);
    const checked = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "check-text.ts"), "--commit-msg", file],
      { encoding: "utf8" },
    );
    expect({ status: checked.status, stderr: checked.stderr }).toEqual({ status: 0, stderr: "" });
  });

  it("asks for a bump that reads the commits unless told otherwise", () => {
    const input = block(block(workflow("prepare-release.yml"), "on", 0), "bump", 6);
    expect(input).toContain("        default: auto");
    expect(input.filter((line) => line.startsWith("          - "))).toEqual([
      "          - auto",
      "          - patch",
      "          - minor",
      "          - major",
    ]);
  });

  it("commits the release before any dependency runs, tests that commit, then saves it", () => {
    expect(steps(verify).map((found) => found.name)).toEqual([
      "Checkout",
      "Set up Node.js",
      "Set up pnpm",
      "Set up Nix",
      "Install ledger 3.4.1",
      "Install dependencies",
      "Write the version and the changelog",
      "Commit the release",
      "Check",
      "Smoke test the packed packages",
      "Conformance",
      "Save the tested release",
      "Upload the tested release",
    ]);
    expect(runOf(step(verify, "Check"))).toBe("pnpm check");
    expect(runOf(step(verify, "Smoke test the packed packages"))).toBe("pnpm smoke:packed");
    expect(runOf(step(verify, "Conformance"))).toBe("pnpm test:conformance");
  });

  it("compares with ledger 3.4.1 from the pinned snapshot", () => {
    expect(runOf(step(verify, "Install ledger 3.4.1"))).toContain("grep -F 'Ledger 3.4.1'");
    expect(envOf(workflow("prepare-release.yml"), 0).get("NIXPKGS")).toBe(
      "https://releases.nixos.org/nixpkgs/nixpkgs-26.11pre1109744.4fe25e12eb9f/nixexprs.tar.zst?narHash=sha256-4/Yzr1fWTh/zBAR1tR84ZQ1Zhmor8AXwgD4AS7sPn60%3D",
    );
  });

  it("hands the tested release on as an artifact, with its version and commit as job outputs", () => {
    expect(
      block(verify, "outputs", 4)
        .slice(1)
        .map((line) => line.trim()),
    ).toEqual([
      "version: ${{ steps.release.outputs.version }}",
      "commit: ${{ steps.commit.outputs.commit }}",
    ]);
    const upload = step(verify, "Upload the tested release").lines.map((line) => line.trim());
    expect(upload[1]).toMatch(/^uses: actions\/upload-artifact@[0-9a-f]{40}$/u);
    expect(upload.slice(2)).toEqual([
      "with:",
      "name: release",
      "path: ${{ runner.temp }}/release.bundle",
      "if-no-files-found: error",
      "overwrite: true",
    ]);
    const download = step(open, "Download the tested release").lines.map((line) => line.trim());
    expect(download[1]).toMatch(/^uses: actions\/download-artifact@[0-9a-f]{40}$/u);
    expect(download.slice(2)).toEqual([
      "with:",
      "name: release",
      "path: ${{ runner.temp }}/release",
      "digest-mismatch: error",
    ]);
  });

  it("opens the pull request in a job of its own, which only waits for verify and runs no dependency", () => {
    expect(open).toContain("    needs: verify");
    expect(steps(open).map((found) => found.name)).toEqual([
      "Checkout",
      "Set up Node.js",
      "Download the tested release",
      "Take the tested release",
      "Push the release branch",
      "Open the release pull request",
    ]);
    expect(open.filter((line) => /\b(?:pnpm|npm|npx|corepack|nix)\b/u.test(line))).toEqual([]);
    const imports = readFileSync(join(import.meta.dirname, "release.ts"), "utf8").matchAll(
      /\bfrom "([^"]+)"|\bimport\("([^"]+)"\)/gu,
    );
    const modules = [...imports].map((found) => found[1] ?? found[2] ?? "");
    expect(modules.length).toBeGreaterThan(0);
    expect(modules.filter((name) => !name.startsWith("node:"))).toEqual([]);
  });

  it("holds the pull request's author to the account tag-release does", () => {
    expect(envOf(workflow("prepare-release.yml"), 0).get("RELEASE_BOT_ID")).toBe(
      envOf(workflow("tag-release.yml"), 0).get("RELEASE_BOT_ID"),
    );
  });
});

describe("prepare-release's steps, run as GitHub runs bash against a remote of their own", () => {
  const bot = "41898282";
  const branch = "release/packages-v0.1.0";
  const made: string[] = [];
  afterAll(() => {
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
  });

  /**
   * A gh that keeps its pull requests in `$GH_PULLS`, a line of number and author's id for each,
   * and opens none while `$GH_REFUSES` exists, as when Actions may not create pull requests.
   */
  const fakeGh = [
    "#!/usr/bin/env bash",
    'echo "gh $*" >> "$GH_CALLS"',
    'case "$1 $2 $3" in',
    '  "auth setup-git ") exit 0 ;;',
    '  "api --method GET") cat "$GH_PULLS" ;;',
    '  "api --method POST") exit 0 ;;',
    `  "pr create --base") if [ -e "$GH_REFUSES" ]; then exit 1; fi; echo "7 ${bot}" >> "$GH_PULLS" ;;`,
    "  *) exit 1 ;;",
    "esac",
    "",
  ].join("\n");

  /** A remote with one commit on main, and a runner that has finished verify on it. */
  function release() {
    const root = mkdtempSync(join(tmpdir(), "ledgerlib-prepare-"));
    made.splice(made.length, 0, root);
    const at = (name: string) => join(root, name);
    for (const name of ["bin", "home", "source", "temp"]) {
      mkdirSync(at(name));
    }
    writeFileSync(join(at("bin"), "gh"), fakeGh, { mode: 0o755 });
    writeFileSync(at("pulls"), "");
    const env = {
      PATH: `${at("bin")}:${process.env["PATH"] ?? ""}`,
      HOME: at("home"),
      GIT_CONFIG_NOSYSTEM: "1",
      GH_CALLS: at("calls"),
      GH_PULLS: at("pulls"),
      GH_REFUSES: at("refuses"),
      GITHUB_REF_NAME: "main",
      GITHUB_REPOSITORY: "example/ledgerlib",
      GITHUB_REPOSITORY_OWNER: "example",
      RELEASE_BOT_ID: bot,
      RUNNER_TEMP: at("temp"),
    };
    const git = (cwd: string, ...args: readonly string[]): string => {
      const ran = spawnSync("git", args, { cwd, env, encoding: "utf8" });
      if (ran.status !== 0) {
        throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
      }
      return ran.stdout.trim();
    };
    const person = ["-c", "user.name=a", "-c", "user.email=a@example.com"];

    const source = at("source");
    for (const name of ["scripts", "packages/core", "packages/cli"]) {
      mkdirSync(join(source, name), { recursive: true });
    }
    writeFileSync(join(source, "package.json"), '{\n  "type": "module"\n}\n');
    writeFileSync(
      join(source, "scripts", "release.ts"),
      readFileSync(join(import.meta.dirname, "release.ts"), "utf8"),
    );
    for (const name of ["core", "cli"]) {
      writeFileSync(
        join(source, "packages", name, "package.json"),
        `{\n  "name": "@example/${name}",\n  "version": "0.0.0"\n}\n`,
      );
    }
    git(source, "init", "-q", "-b", "main");
    git(source, "add", ".");
    git(source, ...person, "commit", "-q", "-m", "feat: a");
    git(root, "clone", "-q", "--bare", source, "origin.git");
    const origin = at("origin.git");

    /** Runs a step of `id` in `cwd`, giving each name of its env from `values`. */
    function run(id: string, name: string, cwd: string, values: Readonly<Record<string, string>>) {
      const found = step(job("prepare-release.yml", id), name);
      const output = join(at("temp"), "output");
      writeFileSync(output, "");
      const own = Object.fromEntries(
        [...envOf(found.lines, 8).keys()].map((key) => {
          const value = values[key];
          if (value === undefined) {
            throw new Error(`The test gives no value for ${key} in ${name}.`);
          }
          return [key, value];
        }),
      );
      const ran = spawnSync("bash", ["-e", "-c", runOf(found) ?? ""], {
        cwd,
        env: { ...env, ...own, GITHUB_OUTPUT: output },
        encoding: "utf8",
      });
      return {
        status: ran.status,
        text: `${ran.stdout}${ran.stderr}`,
        output: readFileSync(output, "utf8"),
      };
    }

    git(root, "clone", "-q", `file://${origin}`, "verify");
    const shared = { DEFAULT_BRANCH: "main", GH_TOKEN: "none" };
    const verifying = (name: string, values: Readonly<Record<string, string>>) =>
      run("verify", name, at("verify"), values);
    expect(
      verifying("Write the version and the changelog", { ...shared, BUMP: "minor" }).output,
    ).toContain("version=0.1.0\n");
    const committed = verifying("Commit the release", { VERSION: "0.1.0" });
    const commit = /^commit=([0-9a-f]{40})$/mu.exec(committed.output)?.[1] ?? "";
    expect(commit).not.toBe("");
    const values = { ...shared, VERSION: "0.1.0", COMMIT: commit };

    const base = git(origin, "rev-parse", "main");
    let tries = 0;
    /** Runs open-pull-request in a fresh shallow checkout, as each try does, until a step fails. */
    function openPullRequest(commitTested = commit) {
      tries += 1;
      const checkout = `try-${String(tries)}`;
      git(root, "init", "-q", "-b", "main", checkout);
      const cwd = at(checkout);
      git(cwd, "remote", "add", "origin", `file://${origin}`);
      git(cwd, "fetch", "-q", "--depth=1", "origin", base);
      git(cwd, "checkout", "-q", "-B", "main", base);
      for (const name of [
        "Take the tested release",
        "Push the release branch",
        "Open the release pull request",
      ]) {
        const ran = run("open-pull-request", name, cwd, { ...values, COMMIT: commitTested });
        if (ran.status !== 0) {
          return { failed: name, text: ran.text };
        }
      }
      return { failed: undefined, text: "" };
    }

    return {
      base,
      commit,
      openPullRequest,
      /** Saves the tested release and hands its bundle to the next job, as the artifact does. */
      save: () => {
        const saved = verifying("Save the tested release", values);
        if (saved.status === 0) {
          mkdirSync(join(at("temp"), "release"), { recursive: true });
          renameSync(
            join(at("temp"), "release.bundle"),
            join(at("temp"), "release", "release.bundle"),
          );
        }
        return saved;
      },
      write: (path: string, text: string) => {
        writeFileSync(join(at("verify"), path), text);
      },
      git: (...args: readonly string[]) => git(origin, ...args),
      /** Pushes a new commit on top of `from` to `to` on the remote, as a person would. */
      pushAnother: (from: string, to: string) => {
        git(source, "fetch", "-q", origin, from);
        git(source, "checkout", "-q", "--detach", "FETCH_HEAD");
        git(source, ...person, "commit", "-q", "--allow-empty", "-m", "fix: b");
        git(source, "push", "-q", "-f", origin, `HEAD:refs/heads/${to}`);
      },
      refusePullRequests: (refused: boolean) => {
        if (refused) {
          writeFileSync(at("refuses"), "");
        } else {
          rmSync(at("refuses"));
        }
      },
      setPulls: (text: string) => {
        writeFileSync(at("pulls"), text);
      },
      pulls: () => readFileSync(at("pulls"), "utf8"),
      calls: () => loggedCalls(at("calls")),
    };
  }

  it("pushes the commit verify made, on the commit it was prepared on, and opens the pull request", () => {
    const world = release();
    expect(world.save().status).toBe(0);
    expect(world.openPullRequest()).toEqual({ failed: undefined, text: "" });
    expect(world.git("rev-parse", branch)).toBe(world.commit);
    expect(world.git("rev-parse", `${branch}^`)).toBe(world.base);
    expect(world.git("log", "-1", "--format=%an|%ae|%s", branch)).toBe(
      `github-actions[bot]|${bot}+github-actions[bot]@users.noreply.github.com|chore(release): v0.1.0`,
    );
    expect(world.git("diff", "--name-only", world.base, branch).split("\n")).toEqual([
      "CHANGELOG.md",
      "packages/cli/package.json",
      "packages/core/package.json",
    ]);
    expect(world.calls().filter((call) => call.startsWith("gh api"))).toEqual([
      `gh api --method GET repos/example/ledgerlib/pulls -f state=open -f head=example:${branch} -f base=main --jq .[] | "\\(.number) \\(.user.id)"`,
    ]);
    expect(world.calls().filter((call) => call.startsWith("gh pr create"))).toEqual([
      expect.stringMatching(
        /^gh pr create --base main --head release\/packages-v0\.1\.0 --title chore\(release\): v0\.1\.0 --label ci-release --body-file /u,
      ),
    ]);
  });

  it("goes on in a second try from the branch its first try pushed", () => {
    const world = release();
    world.save();
    world.refusePullRequests(true);
    expect(world.openPullRequest().failed).toBe("Open the release pull request");
    expect(world.git("rev-parse", branch)).toBe(world.commit);
    expect(world.pulls()).toBe("");
    world.refusePullRequests(false);
    expect(world.openPullRequest()).toEqual({ failed: undefined, text: "" });
    expect(world.git("rev-parse", branch)).toBe(world.commit);
    expect(world.pulls()).toBe(`7 ${bot}\n`);
  });

  it("keeps a pull request the bot opened already, and puts the label on it", () => {
    const world = release();
    world.save();
    world.setPulls(`5 ${bot}\n`);
    expect(world.openPullRequest()).toEqual({ failed: undefined, text: "" });
    const calls = world.calls();
    expect(calls).toContain(
      "gh api --method POST repos/example/ledgerlib/issues/5/labels -f labels[]=ci-release --silent",
    );
    expect(calls.filter((call) => call.startsWith("gh pr create"))).toEqual([]);
  });

  it("refuses a pull request a person opened from the branch, which tag-release would not accept", () => {
    const world = release();
    world.save();
    world.setPulls("5 1\n");
    const ran = world.openPullRequest();
    expect(ran.failed).toBe("Open the release pull request");
    expect(ran.text).toContain("::error::Pull request 5 was opened from");
  });

  it("refuses a branch of the release's name that holds another commit, and leaves it as it is", () => {
    const world = release();
    world.save();
    world.pushAnother("main", branch);
    const foreign = world.git("rev-parse", branch);
    const ran = world.openPullRequest();
    expect(ran.failed).toBe("Push the release branch");
    expect(ran.text).toContain("which is not this run's release");
    expect(world.git("rev-parse", branch)).toBe(foreign);
    expect(world.pulls()).toBe("");
  });

  it("refuses once the default branch has moved, before it pushes anything", () => {
    const world = release();
    world.save();
    world.pushAnother("main", "main");
    const ran = world.openPullRequest();
    expect(ran.failed).toBe("Push the release branch");
    expect(ran.text).toContain("so tag-release would refuse it");
    expect(world.git("branch", "--list", branch)).toBe("");
  });

  it("refuses a saved release that is not the commit that was tested", () => {
    const world = release();
    world.save();
    const ran = world.openPullRequest("a".repeat(40));
    expect(ran.failed).toBe("Take the tested release");
    expect(ran.text).toContain("::error::The saved release is");
    expect(world.git("branch", "--list", branch)).toBe("");
  });

  it("saves no release whose files the checks changed", () => {
    const world = release();
    world.write("CHANGELOG.md", "# Changelog\n");
    expect(world.save().status).not.toBe(0);
  });
});

describe("tag-release's guards", () => {
  const tag = job("tag-release.yml", "tag-release");
  const workflowEnv = envOf(workflow("tag-release.yml"), 0);
  const made: string[] = [];
  afterAll(() => {
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
  });

  /** Runs a step's script as GitHub runs bash, with the workflow's env and `values` for its own. */
  function runGuard(name: string, values: Readonly<Record<string, string>>, cwd?: string) {
    const found = step(tag, name);
    const output = join(mkdtempSync(join(tmpdir(), "ledgerlib-guard-")), "output");
    made.splice(made.length, 0, join(output, ".."));
    const env: Record<string, string> = {
      PATH: process.env["PATH"] ?? "",
      HOME: process.env["HOME"] ?? "",
      GITHUB_OUTPUT: output,
      ...Object.fromEntries(workflowEnv),
    };
    for (const key of envOf(found.lines, 8).keys()) {
      const value = values[key];
      if (value === undefined) {
        throw new Error(`The test gives no value for ${key} in ${name}.`);
      }
      env[key] = value;
    }
    const ran = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", runOf(found) ?? ""],
      {
        cwd,
        env,
        encoding: "utf8",
      },
    );
    return {
      status: ran.status,
      output: (() => {
        try {
          return readFileSync(output, "utf8");
        } catch {
          return "";
        }
      })(),
    };
  }

  it.each([
    ["41898282", 0],
    ["1", 1],
    ["", 1],
    ["418982820", 1],
  ])("lets through only the bot's account id, here %j", (id, status) => {
    expect(
      runGuard("Verify the pull request's author", { PR_AUTHOR_ID: id, PR_AUTHOR: "someone" })
        .status,
    ).toBe(status);
  });

  it.each([
    ["main", "main", 0],
    ["release/2024", "main", 1],
    ["main", "trunk", 1],
  ])(
    "lets through only a base of the default branch, here %s into %s",
    (base, defaultBranch, status) => {
      expect(
        runGuard("Verify the pull request's base", {
          BASE_REF: base,
          DEFAULT_BRANCH: defaultBranch,
        }).status,
      ).toBe(status);
    },
  );

  it.each([
    ["41898282+github-actions[bot]@users.noreply.github.com", 0],
    ["owner@example.com", 1],
  ])("lets through only the bot's commit identity, here %s", (email, status) => {
    const repository = mkdtempSync(join(tmpdir(), "ledgerlib-guard-repo-"));
    made.splice(made.length, 0, repository);
    const git = (args: readonly string[]) =>
      spawnSync("git", args, {
        cwd: repository,
        encoding: "utf8",
        env: { PATH: process.env["PATH"] ?? "", HOME: repository },
      });
    git(["init", "-q"]);
    git([
      "-c",
      `user.email=${email}`,
      "-c",
      "user.name=a",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "a",
    ]);
    expect(runGuard("Verify the release commit's identity", {}, repository).status).toBe(status);
  });

  it.each([
    ["release/packages-v0.1.0", 0, "version=0.1.0\n"],
    ["release/packages-v10.20.30", 0, "version=10.20.30\n"],
    ["release/packages-v0.1.0-rc.1", 1, ""],
    ["release/packages-v0.1", 1, ""],
    ["release/cli-v0.1.0", 1, ""],
    ["feature/release/packages-v0.1.0", 1, ""],
  ])("reads the version only from a release branch's name, here %s", (headRef, status, output) => {
    expect(runGuard("Resolve the version", { HEAD_REF: headRef })).toEqual({ status, output });
  });
});

describe("tag-release", () => {
  const tag = job("tag-release.yml", "tag-release");

  it("checks the author, the base, the commit, the version, the packages and the merge before it tags, and dispatches last", () => {
    expect(steps(tag).map((found) => found.name)).toEqual([
      "Verify the pull request's author",
      "Verify the pull request's base",
      "Checkout the merge commit",
      "Verify the release commit's identity",
      "Set up Node.js",
      "Resolve the version",
      "Verify the packages and the changelog name the version",
      "Verify the release was merged onto the commit it was prepared on",
      "Create the release tag",
      "Publish the tag",
    ]);
    expect(runOf(step(tag, "Verify the packages and the changelog name the version"))).toBe(
      'node scripts/release.ts check-sync "$VERSION"',
    );
    expect(
      runOf(step(tag, "Verify the release was merged onto the commit it was prepared on")),
    ).toContain('node scripts/release.ts check-merged "$HEAD_SHA" "$MERGE_SHA"');
  });

  it("waits its turn at the job, so a closed pull request that is no release holds nothing up", () => {
    expect(block(workflow("tag-release.yml"), "concurrency", 0)).toEqual([]);
    expect(
      block(tag, "concurrency", 4)
        .slice(1)
        .map((line) => line.trim()),
    ).toEqual(["group: tag-release", "cancel-in-progress: false"]);
  });

  it("creates the tag on the merge commit, and can neither move nor delete one", () => {
    const create = step(tag, "Create the release tag").lines.join("\n");
    expect(create).toContain("SHA: ${{ github.event.pull_request.merge_commit_sha }}");
    expect(create).toContain(
      "await github.rest.git.createRef({ ...context.repo, ref: `refs/tags/${tag}`, sha });",
    );
    expect(create).toMatch(/if \(data\.object\.sha !== sha\) \{\n\s+core\.setFailed\(/u);
    expect(tag.join("\n")).not.toMatch(/updateRef|deleteRef|force/u);
  });

  it("dispatches publish-packages on the tag's full ref", () => {
    const publish = step(tag, "Publish the tag").lines.join("\n");
    expect(publish).toContain('workflow_id: "publish-packages.yml",');
    expect(publish).toContain("ref: `refs/tags/v${process.env.VERSION}`,");
  });
});

describe("publish-docs", () => {
  const build = job("publish-docs.yml", "build");
  const deploy = job("publish-docs.yml", "deploy");

  const made: string[] = [];
  afterAll(() => {
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
  });

  /** A gh that knows the releases v0.1.0 and v0.2.0, the latest, and refuses any other name. */
  const fakeGh = [
    "#!/usr/bin/env bash",
    '[ "${*:1:7}" = "release view --json tagName --jq .tagName --" ] || exit 2',
    'case "$8" in',
    '  "") echo v0.2.0 ;;',
    '  v0.1.0 | v0.2.0) echo "$8" ;;',
    '  *) echo "release not found" >&2; exit 1 ;;',
    "esac",
    "",
  ].join("\n");

  it.each([
    ["", 0, "ref=refs/tags/v0.2.0\n"],
    ["v0.1.0", 0, "ref=refs/tags/v0.1.0\n"],
    ["main", 0, "ref=refs/heads/main\n"],
    ["v9.9.9", 1, ""],
    ["feat/a", 1, ""],
    ["refs/heads/main", 1, ""],
  ])(
    "builds a release, the latest by default, or main and no other branch, here %j",
    (version, status, output) => {
      const root = mkdtempSync(join(tmpdir(), "ledgerlib-docs-"));
      made.splice(made.length, 0, root);
      writeFileSync(join(root, "gh"), fakeGh, { mode: 0o755 });
      writeFileSync(join(root, "output"), "");
      const ran = spawnSync("bash", ["-e", "-c", runOf(step(build, "Find the version")) ?? ""], {
        env: {
          PATH: `${root}:${process.env["PATH"] ?? ""}`,
          GITHUB_OUTPUT: join(root, "output"),
          VERSION: version,
        },
      });
      expect({ status: ran.status, output: readFileSync(join(root, "output"), "utf8") }).toEqual({
        status,
        output,
      });
    },
  );

  it("reads the version from its input and checks out what the step found", () => {
    const input = block(block(workflow("publish-docs.yml"), "on", 0), "version", 6);
    expect(input).toContain("        type: string");
    expect(input.filter((line) => /^\s+(?:required|default):/u.test(line))).toEqual([]);
    expect(envOf(step(build, "Find the version").lines, 8).get("VERSION")).toBe(
      "${{ inputs.version }}",
    );
    expect(build).toContain("          ref: ${{ steps.version.outputs.ref }}");
  });

  it("deploys the built site in a job of its own, which runs nothing else", () => {
    expect(build).toContain("      - run: pnpm docs:build");
    expect(build).toContain("          path: docs/site/.vitepress/dist");
    expect(deploy).toContain("    needs: build");
    expect(steps(deploy)).toHaveLength(1);
    expect(steps(deploy)[0]?.lines).toEqual([
      expect.stringMatching(/^ {6}- uses: actions\/deploy-pages@[0-9a-f]{40}$/u),
    ]);
  });
});

describe("publish-packages", () => {
  const dryRun = job("publish-packages.yml", "dry-run");
  const publish = job("publish-packages.yml", "publish");
  const release = job("publish-packages.yml", "release");

  it("runs every step in bash with -eo pipefail, so a failing command in a pipe fails its step", () => {
    expect(block(workflow("publish-packages.yml"), "defaults", 0)).toEqual([
      "defaults:",
      "  run:",
      "    shell: bash",
    ]);
  });

  it.each([
    ["dry-run", dryRun, "Install dependencies"],
    ["publish", publish, "Download the packed packages"],
    ["release", release, "Download the packed packages"],
  ])("refuses anything but a release tag in %s before %s", (_id, lines, first) => {
    const order = steps(lines).map((found) => found.name);
    expect(order.indexOf("Verify the release tag")).toBeGreaterThan(-1);
    expect(order.indexOf("Verify the release tag")).toBeLessThan(order.indexOf(first));
    expect(runOf(step(lines, "Verify the release tag"))).toBe(
      'node scripts/release.ts check-tag "$REF_TYPE" "$GITHUB_REF_NAME" "$DEFAULT_BRANCH"',
    );
  });

  it("runs the gate in the dry run, which holds no OIDC token, then packs every published package once", () => {
    const order = steps(dryRun).map((found) => found.name);
    expect(order.indexOf("Check")).toBeGreaterThan(order.indexOf("Install dependencies"));
    expect(runOf(step(dryRun, "Check"))).toBe("pnpm check");
    expect(order.indexOf("Check")).toBeLessThan(order.indexOf("Pack the packages"));
    expect(runOf(step(dryRun, "Pack the packages"))).toBe(
      [
        'mkdir "$RUNNER_TEMP/packages"',
        'pnpm -r --filter "./packages/*" --filter "!@ledgerlib/bench" pack --pack-destination "$RUNNER_TEMP/packages"',
      ].join("\n"),
    );
    expect(
      dryRun.filter((line) => /\bpack\b/u.test(line) && !line.includes("- name:")),
    ).toHaveLength(1);
  });

  it("smoke-tests the very tarballs it packed, before the publish job holds an OIDC token", () => {
    const order = steps(dryRun).map((found) => found.name);
    expect(order.indexOf("Pack the packages")).toBeLessThan(
      order.indexOf("Smoke test the packed packages"),
    );
    expect(runOf(step(dryRun, "Smoke test the packed packages"))).toBe(
      'pnpm smoke:packed --tarballs "$RUNNER_TEMP/packages"',
    );
    expect(publish).toContain("    needs: dry-run");
    expect(steps(publish).map((found) => found.name)).not.toContain(
      "Smoke test the packed packages",
    );
  });

  it("hands the tested tarballs on as an artifact, with their checksums as a job output", () => {
    const order = steps(dryRun).map((found) => found.name);
    expect(order.slice(order.indexOf("Smoke test the packed packages"))).toEqual([
      "Smoke test the packed packages",
      "Record the packed packages' checksums",
      "Upload the packed packages",
    ]);
    const record = step(dryRun, "Record the packed packages' checksums");
    expect(record.lines).toContain("        id: checksums");
    expect(runOf(record)).toBe(
      [
        'cd "$RUNNER_TEMP/packages"',
        "{",
        '  echo "sha256<<EOF"',
        "  sha256sum -- *.tgz",
        '  echo "EOF"',
        '} >> "$GITHUB_OUTPUT"',
      ].join("\n"),
    );
    expect(
      block(dryRun, "outputs", 4)
        .slice(1)
        .map((line) => line.trim()),
    ).toEqual(["checksums: ${{ steps.checksums.outputs.sha256 }}"]);
    const upload = step(dryRun, "Upload the packed packages").lines.map((line) => line.trim());
    expect(upload[1]).toMatch(/^uses: actions\/upload-artifact@[0-9a-f]{40}$/u);
    expect(upload.slice(2)).toEqual([
      "with:",
      "name: packages",
      "path: ${{ runner.temp }}/packages/*.tgz",
      "if-no-files-found: error",
      "overwrite: true",
    ]);
  });

  it.each([
    ["publish", publish],
    ["release", release],
  ])("downloads the artifact in %s and checks it against the dry run's checksums", (_id, lines) => {
    const download = step(lines, "Download the packed packages").lines.map((line) => line.trim());
    expect(download[1]).toMatch(/^uses: actions\/download-artifact@[0-9a-f]{40}$/u);
    expect(download.slice(2)).toEqual([
      "with:",
      "name: packages",
      "path: ${{ runner.temp }}/packages",
      "digest-mismatch: error",
    ]);
    const verify = step(lines, "Verify the packed packages' checksums");
    expect(envOf(verify.lines, 8)).toEqual(
      new Map([["CHECKSUMS", "${{ needs.dry-run.outputs.checksums }}"]]),
    );
    expect(runOf(verify)).toBe(runOf(step(publish, "Verify the packed packages' checksums")));
    expect(runOf(verify)).toContain("sha256sum --check --strict");
  });

  it("publishes only after the dry run, from the downloaded tarballs, and never builds, packs or releases", () => {
    expect(publish).toContain("    needs: dry-run");
    expect(steps(publish).map((found) => found.name)).toEqual([
      "Checkout",
      "Set up Node.js",
      "Verify the release tag",
      "Download the packed packages",
      "Verify the packed packages' checksums",
      "Publish to npm",
    ]);
    expect(
      publish.filter((line) =>
        /\bpnpm\b|\bpack\b|\bbuild\b|pack-destination|github\.token|\bgh\b/u.test(line),
      ),
    ).toEqual([]);
  });

  it("creates the GitHub Release in its own job, after the publish, with the same tarballs and no OIDC token", () => {
    expect(release).toContain("    needs: [dry-run, publish]");
    expect(steps(release).map((found) => found.name)).toEqual([
      "Checkout",
      "Set up Node.js",
      "Verify the release tag",
      "Download the packed packages",
      "Verify the packed packages' checksums",
      "Create the GitHub Release",
    ]);
    expect(release.filter((line) => /\bpnpm\b|\bpack\b|\bbuild\b|\bnpm\b/u.test(line))).toEqual([]);
    const create = runOf(step(release, "Create the GitHub Release")) ?? "";
    expect(create).toContain('gh release create "$GITHUB_REF_NAME" --verify-tag');
    expect(create).toMatch(/ "\$RUNNER_TEMP"\/packages\/\*\.tgz$/u);
  });
});

/** The calls a stand-in command logged, none when it was never run. */
function loggedCalls(log: string): string[] {
  try {
    return readFileSync(log, "utf8").trimEnd().split("\n");
  } catch {
    return [];
  }
}

/** The commands a step could publish, install or reach GitHub with, each stood in for by a stub. */
const stubbed = ["npm", "pnpm", "npx", "yarn", "corepack", "gh"];

/** The integrity npm records for a tarball, its SHA-512 in base64. */
function integrityOf(file: string): string {
  return `sha512-${createHash("sha512").update(readFileSync(file)).digest("base64")}`;
}

/**
 * An npm that answers as the registry would, with `published` mapping each name@version on it to
 * its integrity, and reads stdin as a prompt would, so a step must not feed it a list it reads.
 */
function registryNpm(version: string, published: Readonly<Record<string, string>>): string {
  return [
    'echo "npm $*" >> "$STUB_LOG"',
    `if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi`,
    'if [ "$1" = "view" ]; then',
    '  case "$2" in',
    ...Object.entries(published).map(
      ([spec, integrity]) =>
        `    "${spec}") if [ "$3" = "version" ]; then echo "${spec.replace(/^.*@/u, "")}"; else echo "${integrity}"; fi; exit 0 ;;`,
    ),
    "  esac",
    '  echo "npm error 404" >&2; exit 1',
    "fi",
    'if [ "$1" = "publish" ]; then cat > /dev/null; exit 0; fi',
    "exit 1",
    "",
  ].join("\n");
}

describe("publish-packages' steps, run as GitHub runs bash", () => {
  const publish = job("publish-packages.yml", "publish");
  const made: string[] = [];
  afterAll(() => {
    for (const path of made) {
      rmSync(path, { recursive: true, force: true });
    }
  });

  function tempFolder(prefix: string): string {
    const path = mkdtempSync(join(tmpdir(), prefix));
    made.splice(made.length, 0, path);
    return path;
  }

  /** A tarball as pnpm packs one, holding only its manifest. */
  function tarball(into: string, manifest: Readonly<Record<string, unknown>>): string {
    const source = tempFolder("ledgerlib-tarball-");
    mkdirSync(join(source, "package"));
    writeFileSync(join(source, "package", "package.json"), JSON.stringify(manifest));
    const name = `${String(manifest["name"]).replace(/^@/u, "").replace("/", "-")}-${String(manifest["version"])}.tgz`;
    spawnSync("tar", ["-czf", join(into, name), "-C", source, "package"]);
    return name;
  }

  /** The release's tarballs, written into a runner's temporary folder as the download leaves them. */
  function runnerTemp(): { readonly temp: string; readonly checksums: string } {
    const temp = tempFolder("ledgerlib-runner-");
    const packages = join(temp, "packages");
    mkdirSync(packages);
    tarball(packages, {
      name: "@example/tool",
      version: "1.2.0",
      dependencies: { "@example/core": "1.2.0", "@example/parts": "1.2.0" },
    });
    tarball(packages, {
      name: "@example/parts",
      version: "1.2.0",
      peerDependencies: { "@example/core": "1.2.0" },
    });
    tarball(packages, { name: "@example/core", version: "1.2.0" });
    const summed = spawnSync("bash", ["-c", "sha256sum -- *.tgz"], {
      cwd: packages,
      encoding: "utf8",
    });
    return { temp, checksums: summed.stdout.trimEnd() };
  }

  /**
   * A folder of stubs, first on the PATH of every step a test runs: each command a step could
   * publish, install or reach GitHub with logs its call and fails, unless `npm` is given.
   */
  function stubs(npm?: string): { readonly bin: string; readonly log: string } {
    const bin = tempFolder("ledgerlib-stubs-");
    const log = join(bin, "calls");
    for (const command of stubbed) {
      const script =
        command === "npm" && npm !== undefined
          ? npm
          : `echo "${command} $*" >> "$STUB_LOG"\nexit 1\n`;
      writeFileSync(join(bin, command), `#!/usr/bin/env bash\n${script}`, { mode: 0o755 });
    }
    return { bin, log };
  }

  /**
   * Runs a script as GitHub runs a step's, with the stubs first on the PATH, a home and an npm user
   * config of its own, and a registry nothing answers on.
   */
  function runScript(script: string, env: Readonly<Record<string, string>>, npm?: string) {
    const stub = stubs(npm);
    const home = tempFolder("ledgerlib-home-");
    const ran = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      cwd: join(import.meta.dirname, ".."),
      env: {
        GITHUB_WORKSPACE: join(import.meta.dirname, ".."),
        GITHUB_REF_NAME: "v1.2.0",
        ...env,
        PATH: `${stub.bin}:${process.env["PATH"] ?? ""}`,
        HOME: home,
        NPM_CONFIG_USERCONFIG: join(home, ".npmrc"),
        NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/",
        STUB_LOG: stub.log,
      },
      encoding: "utf8",
    });
    return {
      status: ran.status,
      stdout: ran.stdout,
      stderr: ran.stderr,
      calls: loggedCalls(stub.log),
    };
  }

  function runStep(name: string, env: Readonly<Record<string, string>>, npm?: string) {
    return runScript(runOf(step(publish, name)) ?? "", env, npm);
  }

  it("stands in for every command that could publish, install or reach GitHub, and points npm nowhere", () => {
    const ran = runScript(
      [
        ...stubbed.map((command) => `${command} --version || echo "${command} failed"`),
        'echo "$HOME|$NPM_CONFIG_USERCONFIG|$NPM_CONFIG_REGISTRY"',
      ].join("\n"),
      {},
    );
    expect(ran.status).toBe(0);
    const lines = ran.stdout.trimEnd().split("\n");
    expect(lines.slice(0, stubbed.length)).toEqual(stubbed.map((command) => `${command} failed`));
    const [home = "", userconfig, registry] = (lines.at(-1) ?? "").split("|");
    expect(home.startsWith(tmpdir())).toBe(true);
    expect(userconfig).toBe(join(home, ".npmrc"));
    expect(registry).toBe("http://127.0.0.1:9/");
    expect(ran.calls).toEqual(stubbed.map((command) => `${command} --version`));
  });

  it("lets through the tarballs the dry run recorded", () => {
    const { temp, checksums } = runnerTemp();
    expect(
      runStep("Verify the packed packages' checksums", {
        RUNNER_TEMP: temp,
        CHECKSUMS: checksums,
      }).status,
    ).toBe(0);
  });

  it.each([
    [
      "a tarball whose bytes changed",
      (packages: string) => {
        writeFileSync(join(packages, "example-core-1.2.0.tgz"), "changed");
      },
    ],
    [
      "a tarball the dry run did not pack",
      (packages: string) => {
        writeFileSync(join(packages, "example-extra-1.2.0.tgz"), "extra");
      },
    ],
    [
      "a tarball missing",
      (packages: string) => {
        rmSync(join(packages, "example-parts-1.2.0.tgz"));
      },
    ],
  ])("refuses %s", (_what, change) => {
    const { temp, checksums } = runnerTemp();
    change(join(temp, "packages"));
    expect(
      runStep("Verify the packed packages' checksums", {
        RUNNER_TEMP: temp,
        CHECKSUMS: checksums,
      }).status,
    ).not.toBe(0);
  });

  it("refuses an empty list of checksums", () => {
    const { temp } = runnerTemp();
    expect(
      runStep("Verify the packed packages' checksums", { RUNNER_TEMP: temp, CHECKSUMS: "" }).status,
    ).not.toBe(0);
  });

  it("publishes each tarball file with provenance, the core before the packages that need it", () => {
    const { temp } = runnerTemp();
    const ran = runStep("Publish to npm", { RUNNER_TEMP: temp }, registryNpm("11.21.3", {}));
    expect(ran).toMatchObject({ status: 0 });
    expect(ran.calls.filter((call) => call.startsWith("npm publish"))).toEqual([
      `npm publish ${temp}/packages/example-core-1.2.0.tgz --access public --provenance`,
      `npm publish ${temp}/packages/example-parts-1.2.0.tgz --access public --provenance`,
      `npm publish ${temp}/packages/example-tool-1.2.0.tgz --access public --provenance`,
    ]);
  });

  it("skips a version already on the registry with this run's integrity, so a run after a publish by hand from its artifact still succeeds", () => {
    const { temp } = runnerTemp();
    const core = join(temp, "packages", "example-core-1.2.0.tgz");
    const ran = runStep(
      "Publish to npm",
      { RUNNER_TEMP: temp },
      registryNpm("11.21.3", { "@example/core@1.2.0": integrityOf(core) }),
    );
    expect(ran).toMatchObject({ status: 0 });
    expect(ran.stdout).toContain(
      "@example/core@1.2.0 is on the registry already, with this run's integrity, so it is not published again.",
    );
    expect(ran.calls.filter((call) => call.startsWith("npm publish"))).toEqual([
      `npm publish ${temp}/packages/example-parts-1.2.0.tgz --access public --provenance`,
      `npm publish ${temp}/packages/example-tool-1.2.0.tgz --access public --provenance`,
    ]);
  });

  it("publishes nothing and fails when a version on the registry differs from this run's tarball", () => {
    const { temp } = runnerTemp();
    const ran = runStep(
      "Publish to npm",
      { RUNNER_TEMP: temp },
      registryNpm("11.21.3", { "@example/tool@1.2.0": "sha512-other" }),
    );
    expect(ran.status).toBe(1);
    expect(ran.stdout).toContain(
      `::error::The registry's @example/tool@1.2.0 differs from ${temp}/packages/example-tool-1.2.0.tgz, which this run tested.`,
    );
    expect(ran.calls.filter((call) => call.startsWith("npm publish"))).toEqual([]);
  });

  it("refuses an npm older than trusted publishing needs, before it publishes anything", () => {
    const { temp } = runnerTemp();
    const ran = runStep("Publish to npm", { RUNNER_TEMP: temp }, registryNpm("11.5.0", {}));
    expect(ran.status).toBe(1);
    expect(ran.stderr).toContain("npm 11.5.0 is older than 11.5.1");
    expect(ran.calls).toEqual(["npm --version"]);
  });

  it("publishes nothing when a tarball holds another version than the tag's", () => {
    const { temp } = runnerTemp();
    tarball(join(temp, "packages"), { name: "@example/extra", version: "1.1.0" });
    const ran = runStep("Publish to npm", { RUNNER_TEMP: temp }, registryNpm("11.21.3", {}));
    expect(ran.status).not.toBe(0);
    expect(ran.calls.filter((call) => call.startsWith("npm publish"))).toEqual([]);
  });
});
