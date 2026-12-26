import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  BudgetCases,
  Corpus,
  CorpusInput,
  ShardResult,
  Surface,
} from "./cross-revision-driver.js";
import { configCoverage, configFileName } from "./config-coverage.js";
import { generateJournals } from "./generate-journals.js";
import { undeclaredNames } from "./undeclared-names.js";

/*
 * The cross-revision run. It builds two revisions
 * in worktrees of their own, runs each revision's built command-line tool and orchestrator over one
 * corpus, hashes every output and compares the hashes:
 *
 *   pnpm cross-revision <base> [<head>]     head defaults to HEAD
 *
 * The corpus is written once, from this checkout: every fixture in the repository, the
 * bench's journals at seeds 1 to 1,000, of 100 to 300 transactions (each alone and as a set with its prices journal), and
 * 1,000 journals drawn from the core's fast-check generator at a fixed seed, of which a fifth
 * are corrupted, so refused journals are covered. The tool's own process is started for every
 * fixture, so its output is proven byte-identical; the rest call the built tool's runCli in a
 * driver process per revision, with a fixed clock and fixed uuids.
 *
 * With LEDGERLIB_CROSS_REVISION_DUMP=<directory>, every output's canonical text is also written
 * there under its hash, so the outputs behind a difference can be read.
 */

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** Inputs of each generated corpus, and the seed the core's generator is sampled at. */
const benchSeeds = 1000;
const coreSamples = 800;
const corruptedSamples = 200;
const coreSeed = 20_261_109;

type Arbitrary = unknown;
type FastCheck = {
  readonly sample: <T>(arbitrary: Arbitrary, parameters: { seed: number; numRuns: number }) => T[];
};
type CoreGenerator = {
  readonly generatedJournals: Arbitrary;
  readonly corruptedJournals: Arbitrary;
};

function git(args: readonly string[], cwd = repositoryRoot): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function run(command: string, args: readonly string[], cwd: string): void {
  execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });
}

function seconds(since: number): string {
  return `${((performance.now() - since) / 1000).toFixed(1)} s`;
}

function journalFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      return name === "node_modules" || name === "dist" ? [] : journalFiles(path);
    }
    return name.endsWith(".journal") ? [path] : [];
  });
}

/** A journal without its leading `#ledgerlib` lines, its frontmatter. */
export function withoutFrontmatter(source: string): string {
  return source.replace(/^(?:#ledgerlib [^\n]*\n)+/u, "");
}

/** The bytes of `path` at `revision`, or undefined when the revision has no such file. */
function bytesAt(revision: string, path: string): Buffer | undefined {
  try {
    return execFileSync("git", ["show", `${revision}:${path}`], {
      cwd: repositoryRoot,
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 1 << 30,
    });
  } catch {
    return undefined;
  }
}

/** A periodic posting laid out as the bench journals lay out their postings. */
function budgetLine(account: string, amount: string): string {
  return `    ${account.padEnd(36)}  ${amount}`;
}

/**
 * Appends a monthly budget to a bench journal, so its budget reports compare amounts, not two empty reports. The
 * budget names only accounts and a commodity the journal declares and adds no posting, so the journal's balance,
 * register and print reports stay as they are, while its text, and with it format, uuid and the orchestrator's text and
 * version, gain the block.
 */
export function withBenchBudget(journal: string): string {
  return [
    journal,
    "~ monthly",
    budgetLine("Expenses:Food:Groceries", "USD 400.00"),
    budgetLine("Expenses:Housing:Rent", "USD 1,000.00"),
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

/**
 * The budget cases a journal gives its input: every one when it holds a periodic transaction, a line that starts
 * with a tilde, and otherwise those `withoutPeriodic` names.
 */
export function budgetsOf(
  source: string,
  withoutPeriodic: BudgetCases | "none",
): { readonly budgets?: BudgetCases } {
  if (/^~/mu.test(source)) {
    return { budgets: "all" };
  }
  return withoutPeriodic === "none" ? {} : { budgets: withoutPeriodic };
}

const byteOrderMark = Buffer.from([0xef, 0xbb, 0xbf]);

const opening = "2024-01-02 Shop\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n";

/** The coverage inputs' files, each journal's frontmatter written as `#ledgerlib` lines. */
function frontmatterCoverage(): Readonly<Record<string, Readonly<Record<string, string>>>> {
  const uses =
    "#ledgerlib plugin uses accounts\n#ledgerlib rule accounts/undeclared-account error\n";
  return {
    "with-include": {
      "main.journal": `${uses}\ninclude part.journal\n`,
      "part.journal": opening,
    },
    "part-with-frontmatter": {
      "main.journal": `${uses}\n${opening}\ninclude part.journal\n`,
      "part.journal": `#ledgerlib plugin uses tags\n\n${opening}`,
    },
    "above-transaction": {
      "main.journal": `${uses}${opening}`,
    },
  };
}

/** Inputs of the corpus and the files they read, by path under the corpus directory. */
type CorpusPart = {
  readonly files: Readonly<Record<string, string | Buffer>>;
  readonly inputs: readonly CorpusInput[];
};

/**
 * A fixture as its input, which runs the cases of the accounts no budget names when it holds no budget. A fixture
 * that opens with a byte order mark is also read without it, as its twin, so the head's reading of the marked
 * journal is compared with the base's of the same text unmarked.
 */
export function fixtureInputs(path: string, bytes: Buffer): CorpusPart {
  const main = join("fixtures", path);
  const fixture: CorpusInput = {
    id: `fixture ${path}`,
    main,
    bin: true,
    ...budgetsOf(bytes.toString("utf8"), "unbudgeted"),
  };
  if (!bytes.subarray(0, 3).equals(byteOrderMark)) {
    return { files: { [main]: bytes }, inputs: [fixture] };
  }
  const text = bytes.subarray(3).toString("utf8");
  const twin = join("twin", "fixtures", path);
  return {
    files: { [main]: bytes, [twin]: text },
    inputs: [fixture, { id: `twin ${path}`, main: twin, bin: true, ...budgetsOf(text, "none") }],
  };
}

/**
 * A bench seed's journal, with the bench budget, alone and as a set with its prices journal. The main journal
 * names its prices journal in its frontmatter, which a run of it alone refuses, so alone it is read without those
 * lines. The budget report values nothing, so the set runs `budget --json` alone, which reads two journals.
 */
export function benchInputs(seed: number): CorpusPart {
  // From 100, the generator's least, to 300 transactions, so journal lengths vary.
  const transactions = 100 + ((seed * 37) % 201);
  const generated = generateJournals(transactions, seed);
  const main = withBenchBudget(generated.main);
  const folder = `bench/${String(seed)}`;
  const paths = {
    main: `${folder}/main.journal`,
    market: `${folder}/prices.journal`,
    alone: `${folder}/alone.journal`,
  };
  return {
    files: {
      [paths.main]: main,
      [paths.market]: generated.prices,
      [paths.alone]: withoutFrontmatter(main),
    },
    inputs: [
      { id: `bench ${String(seed)}`, main: paths.alone, bin: false, budgets: "all" },
      {
        id: `bench ${String(seed)} set`,
        main: paths.main,
        market: paths.market,
        bin: false,
        budgets: "json",
      },
    ],
  };
}

/**
 * Writes the corpus under `directory` and lists its inputs, in a fixed order. A fixture the base
 * has is written as the base holds it. Both revisions read the same files.
 */
async function writeCorpus(directory: string, base: string): Promise<Corpus> {
  const inputs: CorpusInput[] = [];
  const write = (path: string, text: string | Buffer): string => {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
    return path;
  };
  const fixtures = journalFiles(join(repositoryRoot, "packages"))
    .filter((path) => path.includes("/fixtures/"))
    .map((path) => relative(repositoryRoot, path))
    .toSorted();
  const addPart = (part: CorpusPart): void => {
    for (const [path, contents] of Object.entries(part.files)) {
      write(path, contents);
    }
    inputs.push(...part.inputs);
  };
  for (const path of fixtures) {
    addPart(fixtureInputs(path, bytesAt(base, path) ?? readFileSync(join(repositoryRoot, path))));
  }
  // Frontmatter in the places the fixtures and the bench leave out: beside an include line, in a
  // part, and directly above a transaction.
  for (const [name, files] of Object.entries(frontmatterCoverage())) {
    for (const [file, text] of Object.entries(files)) {
      write(`frontmatter/${name}/${file}`, text);
    }
    inputs.push({ id: `frontmatter ${name}`, main: `frontmatter/${name}/main.journal`, bin: true });
  }
  // The config file as ledgerlib lines: imports, disables, set lines, a refused config and a
  // journal whose option lines the config replaces, each read with --config.
  for (const input of configCoverage()) {
    for (const [file, text] of Object.entries(input.files)) {
      write(`config/${input.name}/${file}`, text);
    }
    const config = write(`config/${input.name}/${configFileName}`, input.config);
    inputs.push({
      id: `config ${input.name}`,
      main: `config/${input.name}/main.journal`,
      config,
      bin: true,
    });
  }
  for (let seed = 1; seed <= benchSeeds; seed += 1) {
    addPart(benchInputs(seed));
  }
  const fc = (await import(
    pathToFileURL(join(repositoryRoot, "packages/core/node_modules/fast-check/lib/fast-check.js"))
      .href
  )) as { readonly default: FastCheck };
  const generator = (await import(
    pathToFileURL(join(repositoryRoot, "packages/core/test-support/journal-generator.ts")).href
  )) as CoreGenerator;
  const generated = fc.default.sample<{
    readonly readableSource: string;
    readonly mixedSource: string;
  }>(generator.generatedJournals, { seed: coreSeed, numRuns: coreSamples });
  for (const [index, { readableSource, mixedSource }] of generated.entries()) {
    const readable = write(`core/${String(index)}/readable.journal`, readableSource);
    const mixed = write(`core/${String(index)}/mixed.journal`, mixedSource);
    inputs.push({
      id: `core ${String(index)} readable`,
      main: readable,
      bin: false,
      ...budgetsOf(readableSource, "none"),
    });
    inputs.push({
      id: `core ${String(index)} set`,
      main: mixed,
      market: readable,
      bin: false,
      ...budgetsOf(mixedSource, "none"),
    });
  }
  const corrupted = fc.default.sample<string>(generator.corruptedJournals, {
    seed: coreSeed,
    numRuns: corruptedSamples,
  });
  for (const [index, source] of corrupted.entries()) {
    const path = write(`corrupted/${String(index)}.journal`, source);
    inputs.push({
      id: `corrupted ${String(index)}`,
      main: path,
      bin: false,
      ...budgetsOf(source, "none"),
    });
  }
  // Picked here, from this checkout, so both revisions' drivers make the same declarations.
  const named = inputs.map((input) => ({
    ...input,
    undeclared: undeclaredNames(readFileSync(join(directory, input.main), "utf8")),
  }));
  const corpus = { inputs: named };
  writeFileSync(join(directory, "corpus.json"), `${JSON.stringify(corpus)}\n`);
  return corpus;
}

/** A copy of the corpus for the head, so the two revisions' drivers never share a file. */
function writeHeadCorpus(corpus: string, directory: string): void {
  cpSync(corpus, directory, { recursive: true });
}

/** A worktree of `revision` with its dependencies installed and its packages built. */
function buildRevision(revision: string, directory: string): void {
  git(["worktree", "add", "--detach", directory, revision]);
  try {
    run("pnpm", ["install", "--offline", "--frozen-lockfile"], directory);
  } catch {
    run("pnpm", ["install", "--frozen-lockfile"], directory);
  }
  run("pnpm", ["build"], directory);
}

function runDriver(
  revisionRoot: string,
  corpus: string,
  shard: number,
  shards: number,
  out: string,
): Promise<void> {
  const driver = fileURLToPath(new URL("./cross-revision-driver.js", import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [driver, revisionRoot, corpus, String(shard), String(shards), out],
      // The file store reads paths against the process's own directory, so it is the corpus.
      { cwd: corpus, env: { ...process.env, TZ: "UTC" }, stdio: ["ignore", "inherit", "inherit"] },
    );
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `the driver for ${revisionRoot}, shard ${String(shard)}, exited with ${String(code)}`,
          ),
        );
      }
    });
  });
}

type RevisionResult = {
  readonly hashes: Map<string, string>;
  readonly runs: Map<string, number>;
  readonly succeeded: Map<string, number>;
};

function add(into: Map<string, number>, counts: Readonly<Record<string, number>>): void {
  for (const [command, count] of Object.entries(counts)) {
    into.set(command, (into.get(command) ?? 0) + count);
  }
}

function total(counts: ReadonlyMap<string, number>, surface: Surface): number {
  return [...counts]
    .filter(([command]) => command.startsWith(`${surface}\t`))
    .reduce((sum, [, count]) => sum + count, 0);
}

async function resultOf(
  revisionRoot: string,
  corpus: string,
  work: string,
  shards: number,
): Promise<RevisionResult> {
  const outs = Array.from({ length: shards }, (_, shard) => join(work, `${String(shard)}.json`));
  mkdirSync(work, { recursive: true });
  await Promise.all(outs.map((out, shard) => runDriver(revisionRoot, corpus, shard, shards, out)));
  const result: RevisionResult = { hashes: new Map(), runs: new Map(), succeeded: new Map() };
  for (const out of outs) {
    const shard = JSON.parse(readFileSync(out, "utf8")) as ShardResult;
    for (const [key, hash] of Object.entries(shard.hashes)) {
      result.hashes.set(key, hash);
    }
    add(result.runs, shard.runs);
    add(result.succeeded, shard.succeeded);
  }
  return result;
}

const surfaces: readonly Surface[] = ["cli", "bin", "orchestrator"];

/**
 * Each surface's successes, and every command (a surface and its label) that never succeeded:
 * such a command hashes the same failure on both revisions and compares nothing.
 */
export function successes(result: Pick<RevisionResult, "runs" | "succeeded">): {
  readonly line: string;
  readonly silent: readonly string[];
} {
  return {
    line: surfaces
      .map(
        (surface) =>
          `${surface} ${String(total(result.succeeded, surface))} of ${String(total(result.runs, surface))}`,
      )
      .join(", "),
    silent: [...result.runs.keys()]
      .filter((command) => (result.succeeded.get(command) ?? 0) === 0)
      .toSorted(),
  };
}

/** Every key whose hash differs, or that only one revision gave, in key order. */
export function differences(
  base: ReadonlyMap<string, string>,
  head: ReadonlyMap<string, string>,
): readonly string[] {
  const keys = [...new Set([...base.keys(), ...head.keys()])].toSorted();
  return keys.filter((key) => base.get(key) !== head.get(key));
}

/**
 * The refusal of a run in a shallow clone, given what `git rev-parse --is-shallow-repository` printed,
 * or undefined in a whole clone: the run asks the history which of a revision's features it has, and
 * a shallow clone, missing that history, gave hundreds of differences that were none.
 */
export function shallowCloneRefusal(isShallow: string): string | undefined {
  return isShallow.trim() === "true"
    ? "This clone is shallow, so cross-revision cannot read the history it compares by, and would report differences that are none. Run git fetch --unshallow, then run it again.\n"
    : undefined;
}

async function crossRevision(args: readonly string[]): Promise<number> {
  const keep = args.includes("--keep");
  const [baseName, headName = "HEAD"] = args.filter((arg) => !arg.startsWith("--"));
  if (baseName === undefined) {
    process.stderr.write("usage: pnpm cross-revision <base> [<head>] [--keep]\n");
    return 2;
  }
  const shallow = shallowCloneRefusal(git(["rev-parse", "--is-shallow-repository"]));
  if (shallow !== undefined) {
    process.stderr.write(shallow);
    return 2;
  }
  const started = performance.now();
  const base = git(["rev-parse", "--verify", `${baseName}^{commit}`]);
  const head = git(["rev-parse", "--verify", `${headName}^{commit}`]);
  const work = mkdtempSync(join(tmpdir(), "ledgerlib-cross-revision-"));
  const roots = { base: join(work, "base"), head: join(work, "head") };
  try {
    let step = performance.now();
    const corpusDirectory = join(work, "corpus");
    const corpus = await writeCorpus(corpusDirectory, base);
    const headCorpusDirectory = join(work, "corpus-head");
    writeHeadCorpus(corpusDirectory, headCorpusDirectory);
    process.stdout.write(
      `corpus: ${String(corpus.inputs.length)} inputs written in ${seconds(step)}\n`,
    );
    step = performance.now();
    buildRevision(base, roots.base);
    buildRevision(head, roots.head);
    process.stdout.write(`built ${base.slice(0, 7)} and ${head.slice(0, 7)} in ${seconds(step)}\n`);
    step = performance.now();
    // Each revision gets half the processors, as one driver process per shard.
    const shards = Math.max(1, Math.floor(availableParallelism() / 2));
    const [baseResult, headResult] = await Promise.all([
      resultOf(roots.base, corpusDirectory, join(work, "hashes-base"), shards),
      resultOf(roots.head, headCorpusDirectory, join(work, "hashes-head"), shards),
    ]);
    const baseHashes = baseResult.hashes;
    process.stdout.write(
      `ran ${String(baseHashes.size)} outputs per revision in ${seconds(step)}\n`,
    );
    let silent = false;
    for (const [name, result] of [
      [base.slice(0, 7), baseResult],
      [head.slice(0, 7), headResult],
    ] as const) {
      const counted = successes(result);
      process.stdout.write(`succeeded on ${name}: ${counted.line}\n`);
      for (const command of counted.silent) {
        process.stdout.write(
          `no run of ${command.replace("\t", " ")} succeeded on ${name}, so it compares nothing\n`,
        );
        silent = true;
      }
    }
    const found = differences(baseHashes, headResult.hashes);
    for (const key of found) {
      process.stdout.write(`differs: ${key.replaceAll("\t", " | ")}\n`);
    }
    process.stdout.write(
      `${String(found.length)} of ${String(baseHashes.size)} outputs differ between ${base.slice(0, 7)} and ${head.slice(0, 7)}; ${seconds(started)} in all\n`,
    );
    if (silent) {
      return 2;
    }
    return found.length === 0 ? 0 : 1;
  } finally {
    if (keep) {
      process.stdout.write(`kept ${work}\n`);
    } else {
      for (const root of Object.values(roots)) {
        // A revision that was never checked out leaves no worktree to remove.
        if (existsSync(root)) {
          git(["worktree", "remove", "--force", root]);
        }
      }
      rmSync(work, { recursive: true, force: true });
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await crossRevision(process.argv.slice(2));
}
