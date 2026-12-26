/*
 * The pre-push hook's site build. `pnpm check` does not build the site, and CI runs nothing but
 * `pnpm check`, so a dead link would reach a pull request unseen. The hook runs this after
 * `pnpm check`: it builds the site with `pnpm docs:build` when the commits since the default
 * branch change anything the site is built from, and says why it skips the build otherwise.
 * When it cannot find the default branch or where the branch left it, it builds.
 */
import { execFileSync, spawnSync } from "node:child_process";

// What the site is built from: its pages, their snapshots and journals, its config and the code
// that renders it, all under docs/site; the README, which the site does not build but a
// reader of the repository sees beside it; and the lockfile, which pins the site's tools.
const sitePaths = [/^docs\/site\//, /^README\.md$/, /^pnpm-lock\.yaml$/];

/** Why the site needs building after a change to `paths`, or undefined when it does not. */
export function docsBuildReason(paths: readonly string[]): string | undefined {
  const path = paths.find((changed) => sitePaths.some((pattern) => pattern.test(changed)));
  return path === undefined ? undefined : `${path} changed`;
}

/** The default branch named by `git ls-remote --symref <remote> HEAD`, if it names one. */
export function defaultBranchOf(listing: string): string | undefined {
  return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(listing)?.[1];
}

/** Runs git with `args` and gives what it printed, or throws when git fails. */
export type Git = (args: readonly string[]) => string;

const runGit: Git = (args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** The commit the branch left the remote's default branch at, or undefined when it cannot be found. */
function forkPoint(git: Git): string | undefined {
  try {
    const branch = defaultBranchOf(git(["ls-remote", "--symref", "origin", "HEAD"]));
    return branch === undefined
      ? undefined
      : git(["merge-base", "HEAD", `origin/${branch}`]).trim();
  } catch {
    return undefined;
  }
}

/** Why the commits since the default branch need the site built, or undefined when they do not. */
export function reasonToBuild(git: Git = runGit): string | undefined {
  const base = forkPoint(git);
  if (base === undefined) {
    return "the default branch or the branch's fork point could not be found";
  }
  return docsBuildReason(git(["diff", "--name-only", base, "HEAD"]).split("\n").filter(Boolean));
}

function main(): number {
  const reason = reasonToBuild();
  if (reason === undefined) {
    process.stdout.write("docs:build skipped: nothing the site is built from changed.\n");
    return 0;
  }
  process.stdout.write(`docs:build runs: ${reason}.\n`);
  return spawnSync("pnpm", ["docs:build"], { stdio: "inherit" }).status ?? 1;
}

if (import.meta.main) {
  process.exitCode = main();
}
