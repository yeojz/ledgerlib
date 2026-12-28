import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import {
  changelogSection,
  checkBase,
  checkBranch,
  checkMerged,
  checkSync,
  checkTag,
  type Commit,
  nextVersion,
  parseCommit,
  prepareRelease,
  publishedManifestPaths,
  publishOrder,
  readLog,
  releaseNotes,
  type ReleaseIo,
  sectionOf,
  withChangelog,
  withVersion,
} from "./release.ts";

const repositoryRoot = join(import.meta.dirname, "..");

function commit(subject: string, body = ""): Commit {
  return { sha: "a".repeat(40), subject, body };
}

describe("parseCommit", () => {
  it("reads a Conventional Commit's type, scope and description", () => {
    expect(parseCommit(commit("feat(cli): print the version (#190)"))).toEqual({
      type: "feat",
      scope: "cli",
      description: "print the version (#190)",
      breaking: undefined,
    });
    expect(parseCommit(commit("fix: refuse an empty journal"))).toEqual({
      type: "fix",
      scope: undefined,
      description: "refuse an empty journal",
      breaking: undefined,
    });
  });

  it("reads a breaking change from a ! before the colon or a BREAKING CHANGE footer", () => {
    expect(parseCommit(commit("feat(cli)!: rename --raw"))?.breaking).toBe("");
    expect(
      parseCommit(commit("fix(core): read dates", "Why.\n\nBREAKING CHANGE: dates are strict."))
        ?.breaking,
    ).toBe("dates are strict.");
    expect(parseCommit(commit("fix: x", "BREAKING-CHANGE: y"))?.breaking).toBe("y");
    expect(parseCommit(commit("fix: x", "It is not a BREAKING CHANGE: here."))?.breaking).toBe(
      undefined,
    );
  });

  it("reads nothing from a subject that is not a Conventional Commit", () => {
    expect(parseCommit(commit("Merge branch x"))).toBeUndefined();
    expect(parseCommit(commit("feat:no space"))).toBeUndefined();
  });
});

describe("nextVersion", () => {
  it("makes the first release 0.1.0, whatever came before it", () => {
    expect(nextVersion("0.0.0", [])).toBe("0.1.0");
    expect(nextVersion("0.0.0", [commit("feat!: x")])).toBe("0.1.0");
  });

  it("below 1.0, raises the minor for a breaking change and the patch for a feature or fix", () => {
    expect(nextVersion("0.3.4", [commit("fix: a"), commit("feat(cli)!: b")])).toBe("0.4.0");
    expect(nextVersion("0.3.4", [commit("fix: a", "BREAKING CHANGE: c")])).toBe("0.4.0");
    expect(nextVersion("0.3.4", [commit("feat: a")])).toBe("0.3.5");
    expect(nextVersion("0.3.4", [commit("fix: a")])).toBe("0.3.5");
  });

  it("from 1.0, raises the major, the minor or the patch", () => {
    expect(nextVersion("1.2.3", [commit("fix: a"), commit("feat!: b")])).toBe("2.0.0");
    expect(nextVersion("1.2.3", [commit("fix: a"), commit("feat: b")])).toBe("1.3.0");
    expect(nextVersion("1.2.3", [commit("fix: a")])).toBe("1.2.4");
  });

  it("gives nothing to release when no commit is a feature, a fix or a breaking change", () => {
    expect(
      nextVersion("0.3.4", [commit("docs: a"), commit("chore(repo): b"), commit("Merge x")]),
    ).toBeUndefined();
    expect(nextVersion("0.3.4", [])).toBeUndefined();
  });

  it("refuses a version that is not three numbers", () => {
    expect(() => nextVersion("0.3", [commit("fix: a")])).toThrow(/0\.3 is not a version/);
  });

  it("raises the part it is asked to, whatever the commits say", () => {
    expect(nextVersion("0.3.4", [commit("docs: a")], "patch")).toBe("0.3.5");
    expect(nextVersion("0.3.4", [commit("feat!: a")], "patch")).toBe("0.3.5");
    expect(nextVersion("0.3.4", [], "minor")).toBe("0.4.0");
    expect(nextVersion("0.3.4", [], "major")).toBe("1.0.0");
    expect(nextVersion("1.2.3", [], "major")).toBe("2.0.0");
  });

  it("makes the first release 0.1.0 when asked for the minor, and refuses a patch or a major", () => {
    expect(nextVersion("0.0.0", [], "minor")).toBe("0.1.0");
    expect(() => nextVersion("0.0.0", [], "patch")).toThrow(/first release is 0\.1\.0/);
    expect(() => nextVersion("0.0.0", [], "major")).toThrow(/first release is 0\.1\.0/);
  });
});

describe("changelogSection", () => {
  it("lists the breaking changes, each with its note after it, capitalised, the features and the fixes", () => {
    const commits = [
      commit("docs(site): a page"),
      commit("fix(core): read a date (#12)"),
      commit("feat(cli)!: rename --raw (#11)", "Why.\n\nBREAKING CHANGE: use --as-written."),
      commit("feat: print the version (#10)"),
    ];
    expect(changelogSection("0.2.0", "2026-12-01", commits, false)).toBe(
      [
        "## 0.2.0 (2026-12-01)",
        "",
        "### Breaking changes",
        "",
        "- cli: rename --raw (#11). Use --as-written.",
        "",
        "### Features",
        "",
        "- print the version (#10)",
        "",
        "### Fixes",
        "",
        "- core: read a date (#12)",
        "",
      ].join("\n"),
    );
  });

  it("says a breaking change once, under its heading, with the description alone when it has no note", () => {
    expect(changelogSection("0.2.0", "2026-12-01", [commit("feat(cli)!: b")], false)).toBe(
      "## 0.2.0 (2026-12-01)\n\n### Breaking changes\n\n- cli: b\n",
    );
  });

  it("says the first release is the first", () => {
    expect(changelogSection("0.1.0", "2026-12-01", [commit("feat: a")], true)).toBe(
      "## 0.1.0 (2026-12-01)\n\nThe first release.\n",
    );
  });
});

describe("a changelog the release writes", () => {
  const made: string[] = [];
  afterAll(() => {
    for (const folder of made) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  const noted = commit(
    "feat(cli)!: rename --raw (#11)",
    "Why.\n\nBREAKING CHANGE: use --as-written.",
  );
  const bare = commit("fix(core)!: read dates strictly (#12)");
  const others = [commit("feat: print the version (#10)"), commit("fix(core): read a date (#13)")];

  it.each([
    ["a noted breaking change first", [noted, bare, ...others]],
    ["a noted breaking change last", [bare, noted, ...others]],
  ])("is formatted as the gate formats it, with %s", (_order, commits) => {
    const folder = mkdtempSync(join(tmpdir(), "ledgerlib-changelog-"));
    made.splice(made.length, 0, folder);
    const file = join(folder, "CHANGELOG.md");
    const earlier = "# Changelog\n\n## 0.1.0 (2026-11-30)\n\nThe first release.\n";
    writeFileSync(
      file,
      withChangelog(earlier, changelogSection("0.2.0", "2026-12-01", commits, false)),
    );
    const checked = spawnSync(
      join(repositoryRoot, "node_modules", ".bin", "oxfmt"),
      ["--check", file],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
      },
    );
    expect({ status: checked.status, output: checked.stdout }).toEqual(
      expect.objectContaining({ status: 0 }),
    );
  });
});

describe("withChangelog", () => {
  it("starts a changelog with the section, or puts the section above the earlier ones", () => {
    expect(withChangelog(undefined, "## 0.1.0 (d)\n\nThe first release.\n")).toBe(
      "# Changelog\n\n## 0.1.0 (d)\n\nThe first release.\n",
    );
    expect(withChangelog("# Changelog\n\n## 0.1.0 (d)\n", "## 0.1.1 (e)\n\n- a\n")).toBe(
      "# Changelog\n\n## 0.1.1 (e)\n\n- a\n\n## 0.1.0 (d)\n",
    );
  });
});

describe("withVersion", () => {
  it("changes only a manifest's version line, keeping its layout", () => {
    const text =
      '{\n  "name": "@ledgerlib/core",\n  "version": "0.0.0",\n  "x": { "version": "1" }\n}\n';
    expect(withVersion(text, "0.1.0")).toBe(
      text.replace('"version": "0.0.0"', '"version": "0.1.0"'),
    );
  });

  it("refuses a manifest with no top-level version line", () => {
    expect(() => withVersion('{\n  "name": "a"\n}\n', "0.1.0")).toThrow(/no version line/);
  });
});

describe("readLog", () => {
  it("reads each commit git log printed with the release script's format", () => {
    const output = `${"a".repeat(40)}\u001ffeat: a\u001fWhy.\n\u001e\n${"b".repeat(40)}\u001ffix: b\u001f\u001e\n`;
    expect(readLog(output)).toEqual([
      { sha: "a".repeat(40), subject: "feat: a", body: "Why." },
      { sha: "b".repeat(40), subject: "fix: b", body: "" },
    ]);
    expect(readLog("")).toEqual([]);
  });
});

describe("sectionOf", () => {
  const changelog =
    "# Changelog\n\n## 0.2.0 (2026-12-01)\n\n### Features\n\n- a\n\n## 0.1.0 (2026-11-30)\n\nThe first release.\n";

  it("gives a version's section, without its heading", () => {
    expect(sectionOf(changelog, "0.2.0")).toBe("### Features\n\n- a\n");
    expect(sectionOf(changelog, "0.1.0")).toBe("The first release.\n");
  });

  it("gives nothing for a version the changelog has no section for", () => {
    expect(sectionOf(changelog, "0.3.0")).toBeUndefined();
    expect(sectionOf(changelog, "0.2")).toBeUndefined();
  });
});

const manifestPaths = ["packages/core/package.json", "packages/cli/package.json"];

/** A release's world: git answers from `answers`, every other command fails, and each call is kept. */
function fakeIo(
  answers: Readonly<Record<string, { readonly status: number; readonly stdout?: string }>>,
  files: Record<string, string>,
): {
  readonly io: ReleaseIo;
  readonly calls: readonly string[];
  readonly said: readonly string[];
  readonly outputs: Readonly<Record<string, string>>;
  readonly printed: readonly string[];
} {
  const calls: string[] = [];
  const said: string[] = [];
  const printed: string[] = [];
  const outputs: Record<string, string> = {};
  const io: ReleaseIo = {
    exec: (command, args) => {
      const call = [command, ...args].join(" ");
      calls.splice(calls.length, 0, call);
      const found = answers[call];
      return found === undefined
        ? { status: 1, stdout: "" }
        : { status: found.status, stdout: found.stdout ?? "" };
    },
    readFile: (path) => files[path],
    writeFile: (path, text) => {
      files[path] = text;
    },
    today: () => "2026-12-01",
    say: (line) => {
      said.splice(said.length, 0, line);
    },
    print: (text) => {
      printed.splice(printed.length, 0, text);
    },
    output: (name, value) => {
      outputs[name] = value;
    },
    manifestPaths,
  };
  return { io, calls, said, outputs, printed };
}

function manifest(version: string): string {
  return `{\n  "name": "a",\n  "version": "${version}"\n}\n`;
}

function filesAt(version: string, changelog?: string): Record<string, string> {
  return {
    "packages/core/package.json": manifest(version),
    "packages/cli/package.json": manifest(version),
    ...(changelog === undefined ? {} : { "CHANGELOG.md": changelog }),
  };
}

const head = "c".repeat(40);
const released = "# Changelog\n\n## 0.1.0 (2026-11-30)\n\nThe first release.\n";

describe("prepareRelease", () => {
  const onMain = {
    "git status --porcelain": { status: 0 },
    "git tag --list v*.*.* --sort=-v:refname": { status: 0, stdout: "v0.1.0\nv0.0.9\n" },
    "git log --format=%H%x1f%s%x1f%b%x1e v0.1.0..HEAD": {
      status: 0,
      stdout: `${head}\u001ffeat(cli): print it (#20)\u001fWhy.\n\u001e\n`,
    },
  };

  it("writes the next version in every manifest and its section of the changelog, and gives the version", () => {
    const written = filesAt("0.1.0", released);
    const { io, outputs, calls } = fakeIo(onMain, written);
    expect(prepareRelease(io, "auto", "main", "main")).toBe(0);
    expect(written["packages/core/package.json"]).toBe(manifest("0.1.1"));
    expect(written["packages/cli/package.json"]).toBe(manifest("0.1.1"));
    expect(written["CHANGELOG.md"]).toBe(
      "# Changelog\n\n## 0.1.1 (2026-12-01)\n\n### Features\n\n- cli: print it (#20)\n\n## 0.1.0 (2026-11-30)\n\nThe first release.\n",
    );
    expect(outputs).toEqual({ version: "0.1.1", previous: "v0.1.0" });
    expect(calls.some((call) => /^git (?:commit|push|switch|tag (?!--list))/u.test(call))).toBe(
      false,
    );
  });

  it.each([
    ["patch", "0.1.1"],
    ["minor", "0.2.0"],
    ["major", "1.0.0"],
  ] as const)("raises the %s when it is asked to, whatever the commits say", (bump, version) => {
    const written = filesAt("0.1.0", released);
    const { io, outputs } = fakeIo(onMain, written);
    expect(prepareRelease(io, bump, "main", "main")).toBe(0);
    expect(outputs["version"]).toBe(version);
    expect(written["packages/cli/package.json"]).toBe(manifest(version));
  });

  it("makes the first release 0.1.0, with no tag before it", () => {
    const written = filesAt("0.0.0");
    const { io, outputs } = fakeIo(
      { ...onMain, "git tag --list v*.*.* --sort=-v:refname": { status: 0, stdout: "" } },
      written,
    );
    expect(prepareRelease(io, "auto", "main", "main")).toBe(0);
    expect(outputs).toEqual({ version: "0.1.0", previous: "" });
    expect(written["CHANGELOG.md"]).toBe(
      "# Changelog\n\n## 0.1.0 (2026-12-01)\n\nThe first release.\n",
    );
  });

  it.each([
    [
      "it runs on another branch",
      {},
      filesAt("0.1.0", released),
      "auto",
      "release/x",
      /from main/u,
    ],
    [
      "the tree has changes",
      { "git status --porcelain": { status: 0, stdout: " M a.ts\n" } },
      filesAt("0.1.0", released),
      "auto",
      "main",
      /changes/u,
    ],
    [
      "the packages' versions differ",
      {},
      { ...filesAt("0.1.0", released), "packages/cli/package.json": manifest("0.0.9") },
      "auto",
      "main",
      /one version/u,
    ],
    [
      "the last tag is not the packages' version",
      { "git tag --list v*.*.* --sort=-v:refname": { status: 0, stdout: "v0.0.9\n" } },
      filesAt("0.1.0", released),
      "auto",
      "main",
      /v0\.0\.9.*0\.1\.0/u,
    ],
    [
      "no release is tagged but the packages are past 0.0.0",
      { "git tag --list v*.*.* --sort=-v:refname": { status: 0, stdout: "" } },
      filesAt("0.1.0", released),
      "auto",
      "main",
      /No release is tagged, but the packages are at 0\.1\.0/u,
    ],
    [
      "the first release is asked for as a patch",
      { "git tag --list v*.*.* --sort=-v:refname": { status: 0, stdout: "" } },
      filesAt("0.0.0"),
      "patch",
      "main",
      /first release is 0\.1\.0/u,
    ],
    [
      "nothing since the last tag is a feature, a fix or a breaking change",
      {
        "git log --format=%H%x1f%s%x1f%b%x1e v0.1.0..HEAD": {
          status: 0,
          stdout: `${head}\u001fdocs: a\u001f\u001e\n`,
        },
      },
      filesAt("0.1.0", released),
      "auto",
      "main",
      /Nothing to release/u,
    ],
  ] as const)(
    "refuses when %s, and writes nothing",
    (_case, overrides, files, bump, ref, message) => {
      const written: Record<string, string> = { ...files };
      const before = { ...written };
      const { io, said, outputs } = fakeIo({ ...onMain, ...overrides }, written);
      expect(prepareRelease(io, bump, ref, "main")).toBe(1);
      expect(said.join("\n")).toMatch(message);
      expect(written).toEqual(before);
      expect(outputs).toEqual({});
    },
  );

  it("refuses a bump it does not know", () => {
    const { io, said } = fakeIo(onMain, filesAt("0.1.0", released));
    expect(prepareRelease(io, "huge", "main", "main")).toBe(1);
    expect(said.join("\n")).toMatch(/auto, patch, minor or major/u);
  });
});

describe("checkSync", () => {
  const section = "# Changelog\n\n## 0.1.1 (2026-12-01)\n\n- a\n\n## 0.1.0 (2026-11-30)\n\nb\n";

  it("passes when every package and the changelog's top section name the version", () => {
    expect(checkSync(fakeIo({}, filesAt("0.1.1", section)).io, "0.1.1")).toBe(0);
  });

  it.each([
    [
      "a package names another version",
      { ...filesAt("0.1.1", section), "packages/cli/package.json": manifest("0.1.0") },
      /one version/u,
    ],
    ["every package names another version", filesAt("0.1.0", section), /0\.1\.0.*0\.1\.1/u],
    [
      "the changelog's top section is another version's",
      filesAt("0.1.1", released),
      /CHANGELOG\.md.*0\.1\.1/u,
    ],
    ["there is no changelog", filesAt("0.1.1"), /CHANGELOG\.md.*0\.1\.1/u],
  ])("refuses when %s", (_case, files, message) => {
    const { io, said } = fakeIo({}, files);
    expect(checkSync(io, "0.1.1")).toBe(1);
    expect(said.join("\n")).toMatch(message);
  });
});

describe("checkMerged", () => {
  const prepared = "e".repeat(40);
  const merge = "m".repeat(40);
  const answers = {
    [`git rev-parse ${head}^`]: { status: 0, stdout: `${prepared}\n` },
    [`git rev-parse ${merge}^`]: { status: 0, stdout: `${prepared}\n` },
  };

  it("passes a release squash-merged onto the commit it was prepared on", () => {
    expect(checkMerged(fakeIo(answers, {}).io, head, merge)).toBe(0);
  });

  it("refuses a release merged after the default branch moved, and says how to recover", () => {
    const { io, said } = fakeIo(
      { ...answers, [`git rev-parse ${merge}^`]: { status: 0, stdout: `${"f".repeat(40)}\n` } },
      {},
    );
    expect(checkMerged(io, head, merge)).toBe(1);
    expect(said.join("\n")).toMatch(
      /prepared on e{40}.*merged onto f{40}.*Revert the merged release commit through a pull request, then run the prepare-release workflow again\./su,
    );
  });

  it("refuses when either commit cannot be read", () => {
    const { io, said } = fakeIo({}, {});
    expect(checkMerged(io, head, merge)).toBe(1);
    expect(said.join("\n")).toMatch(/could not be found/u);
  });
});

describe("checkTag", () => {
  const onMain = {
    "git merge-base --is-ancestor HEAD origin/main": { status: 0 },
  };

  const section = "# Changelog\n\n## 0.1.1 (2026-12-01)\n\n- a\n";

  it("passes a v tag naming the packages' version, on a commit of the default branch, with its changelog section", () => {
    const { io, calls } = fakeIo(onMain, filesAt("0.1.1", section));
    expect(checkTag(io, "tag", "v0.1.1", "main")).toBe(0);
    expect(calls).toContain("git merge-base --is-ancestor HEAD origin/main");
  });

  it.each([
    ["a branch", "branch", "main", onMain, /not a tag/u],
    ["a tag that is not v and a version", "tag", "release-1", onMain, /not a release tag/u],
    ["a tag that goes on past its version", "tag", "v0.1.1-rc.1", onMain, /not a release tag/u],
    ["a tag of another version", "tag", "v0.1.2", onMain, /0\.1\.2.*0\.1\.1/u],
    [
      "a commit that is not on the default branch",
      "tag",
      "v0.1.1",
      { ...onMain, "git merge-base --is-ancestor HEAD origin/main": { status: 1 } },
      /not on main/u,
    ],
    [
      "a tag whose version has no changelog section, before anything is published",
      "tag",
      "v0.1.1",
      onMain,
      /CHANGELOG\.md has no section for 0\.1\.1/u,
    ],
  ])("refuses %s", (_case, refType, refName, answers, message) => {
    const files = message.source.includes("CHANGELOG")
      ? filesAt("0.1.1", released)
      : filesAt("0.1.1", section);
    const { io, said } = fakeIo(answers, files);
    expect(checkTag(io, refType, refName, "main")).toBe(1);
    expect(said.join("\n")).toMatch(message);
  });
});

describe("checkBase", () => {
  const prepared = "e".repeat(40);
  const listing = "git ls-remote --heads origin refs/heads/main";
  const answers = { [`git rev-parse ${head}^`]: { status: 0, stdout: `${prepared}\n` } };

  it("passes while the default branch is at the commit the release was prepared on", () => {
    const { io } = fakeIo(
      { ...answers, [listing]: { status: 0, stdout: `${prepared}\trefs/heads/main\n` } },
      {},
    );
    expect(checkBase(io, head, "main")).toBe(0);
  });

  it("refuses once the default branch has moved, and says how to recover", () => {
    const { io, said } = fakeIo(
      { ...answers, [listing]: { status: 0, stdout: `${"f".repeat(40)}\trefs/heads/main\n` } },
      {},
    );
    expect(checkBase(io, head, "main")).toBe(1);
    expect(said.join("\n")).toMatch(
      /prepared on e{40}, but main is at f{40} on origin.*Close the release's pull request and delete its branch if this run made them, then run prepare-release again\./u,
    );
  });

  it("refuses when the remote has no such branch, or cannot be read", () => {
    const missing = fakeIo({ ...answers, [listing]: { status: 0, stdout: "" } }, {});
    expect(checkBase(missing.io, head, "main")).toBe(1);
    expect(missing.said.join("\n")).toMatch(/main is at no commit on origin/u);
    const unread = fakeIo(answers, {});
    expect(checkBase(unread.io, head, "main")).toBe(1);
    expect(unread.said.join("\n")).toMatch(/could not be found/u);
  });
});

describe("checkBranch", () => {
  const listing = "git ls-remote --heads origin refs/heads/release/packages-v0.1.1";

  it("passes when the release branch is not on the remote yet", () => {
    const { io, said } = fakeIo({ [listing]: { status: 0, stdout: "" } }, {});
    expect(checkBranch(io, "0.1.1", head)).toBe(0);
    expect(said).toEqual([]);
  });

  it("passes when the branch holds this very release, as an earlier try of the job leaves it", () => {
    const { io, said } = fakeIo(
      { [listing]: { status: 0, stdout: `${head}\trefs/heads/release/packages-v0.1.1\n` } },
      {},
    );
    expect(checkBranch(io, "0.1.1", head)).toBe(0);
    expect(said).toEqual(["release/packages-v0.1.1 is on origin already with this run's release."]);
  });

  it("refuses a release branch at any other commit, and says how to recover", () => {
    const { io, said } = fakeIo(
      {
        [listing]: {
          status: 0,
          stdout: `${"d".repeat(40)}\trefs/heads/release/packages-v0.1.1\n`,
        },
      },
      {},
    );
    expect(checkBranch(io, "0.1.1", head)).toBe(1);
    expect(said.join("\n")).toMatch(
      /release\/packages-v0\.1\.1 is on origin at d{40}, which is not this run's release, c{40}\. Close its pull request if it has one, delete the branch, then choose Re-run failed jobs\./u,
    );
  });

  it("refuses when the remote cannot be read", () => {
    const { io, said } = fakeIo({}, {});
    expect(checkBranch(io, "0.1.1", head)).toBe(1);
    expect(said.join("\n")).toMatch(/could not be found/u);
  });
});

describe("publishedManifestPaths", () => {
  it("names the manifest of every package that is not private, and no other", () => {
    const root = join(import.meta.dirname, "..");
    const expected = readdirSync(join(root, "packages"))
      .map((folder) => `packages/${folder}/package.json`)
      .filter(
        (path) =>
          (JSON.parse(readFileSync(join(root, path), "utf8")) as { private?: boolean }).private !==
          true,
      )
      .toSorted();
    expect(publishedManifestPaths(root).toSorted()).toEqual(expected);
    expect(expected).toHaveLength(8);
    expect(expected).toContain("packages/store/package.json");
    expect(expected).not.toContain("packages/bench/package.json");
  });
});

describe("releaseNotes", () => {
  it("prints the version's changelog section", () => {
    const { io, printed } = fakeIo({}, filesAt("0.1.0", released));
    expect(releaseNotes(io, "0.1.0")).toBe(0);
    expect(printed).toEqual(["The first release.\n"]);
  });

  it("refuses a version the changelog has no section for", () => {
    const { io, said, printed } = fakeIo({}, filesAt("0.1.0", released));
    expect(releaseNotes(io, "0.2.0")).toBe(1);
    expect(said.join("\n")).toMatch(/no section for 0\.2\.0/u);
    expect(printed).toEqual([]);
  });
});

/** A world where tar reads each tarball's manifest from `manifests`. */
function tarballWorld(manifests: Readonly<Record<string, Readonly<Record<string, unknown>>>>) {
  return fakeIo(
    Object.fromEntries(
      Object.entries(manifests).map(([file, contents]) => [
        `tar -xzOf ${file} package/package.json`,
        { status: 0, stdout: JSON.stringify(contents) },
      ]),
    ),
    {},
  );
}

describe("publishOrder", () => {
  it("prints each package and its tarball, every package after the ones it needs", () => {
    const { io, printed } = tarballWorld({
      "./example-tool-1.2.0.tgz": {
        name: "@example/tool",
        version: "1.2.0",
        dependencies: { "@example/runner": "1.2.0", zod: "^4.0.0" },
      },
      "./example-runner-1.2.0.tgz": {
        name: "@example/runner",
        version: "1.2.0",
        dependencies: { "@example/parts": "1.2.0" },
        peerDependencies: { "@example/core": "1.2.0" },
      },
      "./example-parts-1.2.0.tgz": {
        name: "@example/parts",
        version: "1.2.0",
        peerDependencies: { "@example/core": "1.2.0" },
      },
      "./example-core-1.2.0.tgz": { name: "@example/core", version: "1.2.0" },
      "./example-store-1.2.0.tgz": { name: "@example/store", version: "1.2.0" },
    });
    expect(
      publishOrder(io, "1.2.0", [
        "./example-tool-1.2.0.tgz",
        "./example-runner-1.2.0.tgz",
        "./example-parts-1.2.0.tgz",
        "./example-core-1.2.0.tgz",
        "./example-store-1.2.0.tgz",
      ]),
    ).toBe(0);
    expect(printed.join("")).toBe(
      [
        "@example/core ./example-core-1.2.0.tgz",
        "@example/parts ./example-parts-1.2.0.tgz",
        "@example/runner ./example-runner-1.2.0.tgz",
        "@example/store ./example-store-1.2.0.tgz",
        "@example/tool ./example-tool-1.2.0.tgz",
        "",
      ].join("\n"),
    );
  });

  it("publishes @ledgerlib/core first, even before a package whose name sorts ahead of it", () => {
    const { io, printed } = tarballWorld({
      "./ledgerlib-adapters-1.2.0.tgz": { name: "@ledgerlib/adapters", version: "1.2.0" },
      "./ledgerlib-cli-1.2.0.tgz": {
        name: "@ledgerlib/cli",
        version: "1.2.0",
        dependencies: { "@ledgerlib/core": "1.2.0" },
      },
      "./ledgerlib-core-1.2.0.tgz": { name: "@ledgerlib/core", version: "1.2.0" },
    });
    expect(
      publishOrder(io, "1.2.0", [
        "./ledgerlib-adapters-1.2.0.tgz",
        "./ledgerlib-cli-1.2.0.tgz",
        "./ledgerlib-core-1.2.0.tgz",
      ]),
    ).toBe(0);
    expect(printed.join("")).toBe(
      [
        "@ledgerlib/core ./ledgerlib-core-1.2.0.tgz",
        "@ledgerlib/adapters ./ledgerlib-adapters-1.2.0.tgz",
        "@ledgerlib/cli ./ledgerlib-cli-1.2.0.tgz",
        "",
      ].join("\n"),
    );
  });

  // If publishing the plain name fails, every other package is on the registry by then.
  it("publishes the plain name ledgerlib last, after the tool it runs and every other package", () => {
    const { io, printed } = tarballWorld({
      "./ledgerlib-1.2.0.tgz": {
        name: "ledgerlib",
        version: "1.2.0",
        dependencies: { "@ledgerlib/cli": "1.2.0" },
      },
      "./ledgerlib-cli-1.2.0.tgz": {
        name: "@ledgerlib/cli",
        version: "1.2.0",
        dependencies: { "@ledgerlib/core": "1.2.0" },
      },
      "./ledgerlib-core-1.2.0.tgz": { name: "@ledgerlib/core", version: "1.2.0" },
      "./ledgerlib-mcp-1.2.0.tgz": {
        name: "@ledgerlib/mcp",
        version: "1.2.0",
        dependencies: { "@ledgerlib/core": "1.2.0" },
      },
    });
    expect(
      publishOrder(io, "1.2.0", [
        "./ledgerlib-1.2.0.tgz",
        "./ledgerlib-cli-1.2.0.tgz",
        "./ledgerlib-core-1.2.0.tgz",
        "./ledgerlib-mcp-1.2.0.tgz",
      ]),
    ).toBe(0);
    expect(printed.join("")).toBe(
      [
        "@ledgerlib/core ./ledgerlib-core-1.2.0.tgz",
        "@ledgerlib/cli ./ledgerlib-cli-1.2.0.tgz",
        "@ledgerlib/mcp ./ledgerlib-mcp-1.2.0.tgz",
        "ledgerlib ./ledgerlib-1.2.0.tgz",
        "",
      ].join("\n"),
    );
  });

  it("refuses a tarball of another version than the release's, and prints nothing", () => {
    const { io, said, printed } = tarballWorld({
      "./example-core-1.2.0.tgz": { name: "@example/core", version: "1.2.0" },
      "./example-tool-1.1.0.tgz": { name: "@example/tool", version: "1.1.0" },
    });
    expect(
      publishOrder(io, "1.2.0", ["./example-core-1.2.0.tgz", "./example-tool-1.1.0.tgz"]),
    ).toBe(1);
    expect(said).toEqual([
      "./example-tool-1.1.0.tgz holds @example/tool 1.1.0, not the release's 1.2.0.",
    ]);
    expect(printed).toEqual([]);
  });

  it("refuses a tarball tar cannot read, or one with no package name", () => {
    const unreadable = tarballWorld({});
    expect(publishOrder(unreadable.io, "1.2.0", ["./broken.tgz"])).toBe(1);
    expect(unreadable.said).toEqual(["tar could not read the manifest in ./broken.tgz."]);
    const nameless = tarballWorld({ "./nameless.tgz": { version: "1.2.0" } });
    expect(publishOrder(nameless.io, "1.2.0", ["./nameless.tgz"])).toBe(1);
    expect(nameless.said).toEqual(["./nameless.tgz holds a manifest with no package name."]);
  });

  it("refuses two tarballs of one package", () => {
    const { io, said } = tarballWorld({
      "./a.tgz": { name: "@example/core", version: "1.2.0" },
      "./b.tgz": { name: "@example/core", version: "1.2.0" },
    });
    expect(publishOrder(io, "1.2.0", ["./a.tgz", "./b.tgz"])).toBe(1);
    expect(said).toEqual(["./a.tgz and ./b.tgz both hold @example/core."]);
  });

  it("refuses packages that need each other, which have no order", () => {
    const { io, said } = tarballWorld({
      "./a.tgz": { name: "@example/a", version: "1.2.0", dependencies: { "@example/b": "1.2.0" } },
      "./b.tgz": { name: "@example/b", version: "1.2.0", dependencies: { "@example/a": "1.2.0" } },
    });
    expect(publishOrder(io, "1.2.0", ["./a.tgz", "./b.tgz"])).toBe(1);
    expect(said).toEqual(["@example/a, @example/b need each other, so no order publishes them."]);
  });

  it("refuses to order no tarballs at all", () => {
    const { io, said } = tarballWorld({});
    expect(publishOrder(io, "1.2.0", [])).toBe(1);
    expect(said).toEqual(["There are no tarballs to publish."]);
  });
});
