import { describe, expect, it } from "vitest";
import { defaultBranchOf, docsBuildReason, type Git, reasonToBuild } from "./docs-build-check.ts";

describe("docsBuildReason", () => {
  it("builds the site when a push changes a page, a snapshot, the site config or its code", () => {
    for (const path of [
      "docs/site/guide/getting-started.md",
      "docs/site/use-cases/everyday-ledger/runs.snapshot.json",
      "docs/site/use-cases/everyday-ledger/accounts.journal",
      "docs/site/.vitepress/config.mts",
      "docs/site/.vitepress/use-cases/runner.ts",
      "docs/site/.vitepress/use-cases/render.ts",
      "docs/site/.vitepress/page-links.ts",
      "docs/site/.vitepress/theme/style.css",
      "docs/site/orchestrator/examples/first.out.txt",
    ]) {
      expect(docsBuildReason([path])).toBe(`${path} changed`);
    }
  });

  it("builds the site when the README or the lockfile changes", () => {
    expect(docsBuildReason(["README.md"])).toBe("README.md changed");
    expect(docsBuildReason(["pnpm-lock.yaml"])).toBe("pnpm-lock.yaml changed");
  });

  it("names the first path that needs the build", () => {
    expect(docsBuildReason(["packages/core/src/index.ts", "README.md", "docs/site/index.md"])).toBe(
      "README.md changed",
    );
  });

  it("skips the build when nothing the site is built from changed", () => {
    for (const paths of [
      [],
      ["packages/core/src/index.ts"],
      ["scripts/text-checks.ts", "docs/architecture/index.md", "PROVENANCE.md"],
      ["CONTRIBUTING.md", "AGENTS.md", "package.json"],
      ["docs/sites/a.md", "docs/site.md", "packages/docs/site/a.md", "a/README.md"],
      ["README.md.bak", "pnpm-lock.yaml.orig"],
    ]) {
      expect(docsBuildReason(paths)).toBeUndefined();
    }
  });
});

describe("defaultBranchOf", () => {
  it("reads the branch the remote's HEAD names", () => {
    expect(
      defaultBranchOf(
        "ref: refs/heads/main\tHEAD\n1fd9feb4dd1ec937bc367062ef79f806638440dc\tHEAD\n",
      ),
    ).toBe("main");
    expect(defaultBranchOf("ref: refs/heads/release/2024\tHEAD\nabc\tHEAD\n")).toBe("release/2024");
  });

  it("gives nothing when the remote names no branch", () => {
    expect(defaultBranchOf("")).toBeUndefined();
    expect(
      defaultBranchOf("1fd9feb4dd1ec937bc367062ef79f806638440dc\trefs/heads/feature\n"),
    ).toBeUndefined();
    expect(defaultBranchOf("1fd9feb4dd1ec937bc367062ef79f806638440dc\tHEAD\n")).toBeUndefined();
  });
});

/** A git that answers each command from `answers`, fails any other, and records each call. */
function fakeGit(answers: Readonly<Record<string, string>>): {
  readonly git: Git;
  readonly calls: readonly string[];
} {
  const calls: string[] = [];
  const git: Git = (args) => {
    const call = args.join(" ");
    calls.splice(calls.length, 0, call);
    const answer = answers[call];
    if (answer === undefined) {
      throw new Error(`git ${call} failed`);
    }
    return answer;
  };
  return { git, calls };
}

describe("reasonToBuild", () => {
  const unfound = "the default branch or the branch's fork point could not be found";
  const listing = "ref: refs/heads/trunk\tHEAD\nabc\tHEAD\n";

  const found = {
    "ls-remote --symref origin HEAD": listing,
    "merge-base HEAD origin/trunk": "f0f0f0\n",
  };

  it("diffs the fork point against HEAD and builds when a page changed", () => {
    const { git, calls } = fakeGit({
      ...found,
      "diff --name-only f0f0f0 HEAD": "packages/core/src/index.ts\ndocs/site/guide/a.md\n",
    });
    expect(reasonToBuild(git)).toBe("docs/site/guide/a.md changed");
    expect(calls).toEqual([
      "ls-remote --symref origin HEAD",
      "merge-base HEAD origin/trunk",
      "diff --name-only f0f0f0 HEAD",
    ]);
  });

  it("skips the build when only code changed", () => {
    const { git } = fakeGit({
      ...found,
      "diff --name-only f0f0f0 HEAD": "packages/core/src/index.ts\n",
    });
    expect(reasonToBuild(git)).toBeUndefined();
  });

  it("builds when the remote names no default branch", () => {
    const { git, calls } = fakeGit({ "ls-remote --symref origin HEAD": "abc\tHEAD\n" });
    expect(reasonToBuild(git)).toBe(unfound);
    expect(calls).toEqual(["ls-remote --symref origin HEAD"]);
  });

  it("builds when the fork point cannot be found", () => {
    expect(reasonToBuild(fakeGit({ "ls-remote --symref origin HEAD": listing }).git)).toBe(unfound);
  });

  it("builds when the remote cannot be reached", () => {
    expect(reasonToBuild(fakeGit({}).git)).toBe(unfound);
  });
});
