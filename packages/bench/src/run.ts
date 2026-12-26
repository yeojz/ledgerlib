import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { generateJournals } from "./generate-journals.js";
import { generateHledgerShapeJournal, type LotDensity } from "./hledger-shape.js";
import {
  captureOutput,
  hledgerAcceptanceCommand,
  journalVerdict,
  ledgerAcceptanceCommand,
  measureNativeCase,
  peakMemoryTool,
  probeCommand,
  runChecked,
  timeCommandPath,
  type Command,
  type JournalVerdict,
  type Limits,
  type Outcome,
  type PeakMemoryTool,
  type RunOnce,
} from "./measure.js";
import {
  buildReportJson,
  renderCorpusTable,
  type CaseResult,
  type Environment,
  type NativeTool,
} from "./report.js";

// The limits hledger's performance page ends its runs at: 5 minutes, or 10 GB of memory.
const limits: Limits = { timeMs: 300_000, memoryKb: 10e9 / 1024 };
const reportMoment = ["--now", "2040-01-01"] as const;
const expensesPattern = ["Expenses"] as const;

type JournalPaths = { readonly main: string; readonly prices: string | null };

type Arguments = (paths: JournalPaths) => readonly string[];

type BenchCase = {
  readonly name: string;
  readonly ledgerlib: Arguments;
  readonly ledger: Arguments | null;
  readonly hledger: Arguments | null;
};

type Size = { readonly transactions: number; readonly runs: number };

type Corpus = {
  readonly name: string;
  readonly seed: number;
  readonly sizes: readonly Size[];
  readonly tools: readonly NativeTool[];
  readonly generate: (transactions: number) => {
    readonly main: string;
    readonly prices: string | null;
  };
  readonly cases: readonly BenchCase[];
};

function ledgerlibJournals(paths: JournalPaths): readonly string[] {
  const prices = paths.prices === null ? [] : ["-j", `market=${paths.prices}`];
  return ["-j", `main=${paths.main}`, ...prices];
}

function ledgerJournals(paths: JournalPaths): readonly string[] {
  const prices = paths.prices === null ? [] : ["--price-db", paths.prices];
  return ["-f", paths.main, ...prices];
}

function mixedReport(name: string, report: string, flags: readonly string[]): BenchCase {
  return {
    name,
    ledgerlib: (paths) => [report, ...ledgerlibJournals(paths), ...flags],
    ledger: (paths) => [...ledgerJournals(paths), report, ...flags],
    hledger: null,
  };
}

// The three reports hledger's performance page compares, each with the closest command in each tool.
const hledgerShapeCases: readonly BenchCase[] = [
  {
    name: "balance",
    ledgerlib: (paths) => ["balance", "--flat", paths.main],
    ledger: (paths) => ["-f", paths.main, "balance", "--flat"],
    hledger: (paths) => ["-f", paths.main, "balance"],
  },
  {
    name: "print",
    ledgerlib: (paths) => ["print", paths.main],
    ledger: (paths) => ["-f", paths.main, "print"],
    hledger: (paths) => ["-f", paths.main, "print"],
  },
  {
    name: "register",
    ledgerlib: (paths) => ["register", paths.main],
    ledger: (paths) => ["-f", paths.main, "register"],
    hledger: (paths) => ["-f", paths.main, "register"],
  },
];

const mixedCases: readonly BenchCase[] = [
  {
    name: "format",
    ledgerlib: (paths) => ["format", paths.main],
    ledger: (paths) => ["-f", paths.main, "print"],
    hledger: null,
  },
  mixedReport("balance", "balance", []),
  mixedReport("balance -V", "balance", ["-V", ...reportMoment]),
  mixedReport("balance -X", "balance", ["-X", "USD", ...reportMoment]),
  mixedReport("balance -B", "balance", ["-B"]),
  mixedReport("register", "register", expensesPattern),
  mixedReport("register (full)", "register", []),
  mixedReport("register -V", "register", ["-V", ...reportMoment, ...expensesPattern]),
  {
    name: "lots",
    ledgerlib: (paths) => ["lots", ...ledgerlibJournals(paths)],
    ledger: null,
    hledger: null,
  },
  {
    name: "instruments",
    ledgerlib: (paths) => ["instruments", ...reportMoment, ...ledgerlibJournals(paths)],
    ledger: null,
    hledger: null,
  },
];

const bestOfThree = (transactions: number): Size => ({ transactions, runs: 3 });

// Best of three, and a single run at a million transactions, as the page measures.
const hledgerShapeSizes: readonly Size[] = [
  bestOfThree(1000),
  bestOfThree(10000),
  bestOfThree(100000),
  { transactions: 1000000, runs: 1 },
];

// ledger turns each @ cost into a lot and scans every account's lots, so its time follows how many there are.
function hledgerShapeCorpus(density: LotDensity): Corpus {
  return {
    name: `hledger-shape-${density}-lots`,
    seed: 20240601,
    sizes: hledgerShapeSizes,
    tools: ["ledger", "hledger"],
    generate: (transactions) => ({
      main: generateHledgerShapeJournal(transactions, 20240601, density),
      prices: null,
    }),
    cases: hledgerShapeCases,
  };
}

const corpora: readonly Corpus[] = [
  hledgerShapeCorpus("many"),
  hledgerShapeCorpus("few"),
  {
    name: "mixed",
    seed: 20240601,
    sizes: [bestOfThree(1000), bestOfThree(10000), bestOfThree(100000)],
    tools: ["ledger"],
    generate: (transactions) => generateJournals(transactions, 20240601),
    cases: mixedCases,
  },
];

function logProgress(message: string): void {
  process.stderr.write(`${message}\n`);
}

function writeJournals(outDirectory: string, corpus: Corpus, transactions: number): JournalPaths {
  const directory = join(outDirectory, "journals", corpus.name, String(transactions));
  mkdirSync(directory, { recursive: true });
  const generated = corpus.generate(transactions);
  const mainPath = join(directory, "main.journal");
  writeFileSync(mainPath, generated.main);
  if (generated.prices === null) {
    return { main: mainPath, prices: null };
  }
  const pricesPath = join(directory, "prices.journal");
  writeFileSync(pricesPath, generated.prices);
  return { main: mainPath, prices: pricesPath };
}

function versionOf(tool: NativeTool): string | null {
  try {
    return captureOutput({ file: tool, args: ["--version"] }).split("\n")[0] ?? "";
  } catch {
    return null;
  }
}

async function judgeJournal(
  tool: NativeTool,
  corpus: Corpus,
  paths: JournalPaths,
  transactions: number,
): Promise<JournalVerdict> {
  logProgress(`Checking that ${tool} reads the ${corpus.name} ${String(transactions)} journal`);
  const check =
    tool === "ledger"
      ? ledgerAcceptanceCommand(paths.main, paths.prices)
      : hledgerAcceptanceCommand(paths.main, paths.prices);
  const journal = `${corpus.name} journal of ${String(transactions)} transactions`;
  return journalVerdict(tool, await probeCommand(check, limits), journal);
}

type RunContext = {
  readonly corpus: Corpus;
  readonly paths: JournalPaths;
  readonly size: Size;
  readonly binPath: string;
  readonly runOnce: RunOnce;
  readonly verdicts: ReadonlyMap<NativeTool, JournalVerdict>;
  // A tool's case that went over a limit on a smaller journal is not run on a larger one.
  readonly stopped: Map<string, string>;
};

const endedEarly = new Set<Outcome["status"]>(["over-time", "over-memory", "killed"]);

async function measureTool(
  tool: NativeTool | "ledgerlib",
  benchCase: BenchCase,
  context: RunContext,
): Promise<Outcome | null> {
  const toArguments = benchCase[tool];
  if (toArguments === null) {
    return null;
  }
  const command: Command =
    tool === "ledgerlib"
      ? { file: process.execPath, args: [context.binPath, ...toArguments(context.paths)] }
      : { file: tool, args: toArguments(context.paths) };
  const key = `${tool} ${context.corpus.name} ${benchCase.name}`;
  const stoppedReason = context.stopped.get(key);
  if (stoppedReason !== undefined) {
    return { status: "not-run", reason: stoppedReason };
  }
  const verdict = tool === "ledgerlib" ? null : (context.verdicts.get(tool) ?? null);
  if (verdict?.status === "not-run") {
    return verdict;
  }
  logProgress(
    `${context.corpus.name} ${benchCase.name} @ ${String(context.size.transactions)}: ${tool}`,
  );
  const outcome = await measureNativeCase(context.runOnce, command, verdict, context.size.runs);
  if (endedEarly.has(outcome.status)) {
    context.stopped.set(key, `${tool} went over a limit or was killed on a smaller journal`);
  }
  return outcome;
}

async function runCase(benchCase: BenchCase, context: RunContext): Promise<CaseResult> {
  const ledgerlib = await measureTool("ledgerlib", benchCase, context);
  if (ledgerlib === null) {
    throw new Error(`The ${benchCase.name} case has no ledgerlib command.`);
  }
  const has = (tool: NativeTool): boolean => context.corpus.tools.includes(tool);
  return {
    corpus: context.corpus.name,
    caseName: benchCase.name,
    transactions: context.size.transactions,
    ledgerlib,
    ledger: has("ledger") ? await measureTool("ledger", benchCase, context) : null,
    hledger: has("hledger") ? await measureTool("hledger", benchCase, context) : null,
  };
}

function describeEnvironment(
  repoRoot: string,
  ledgerVersion: string,
  hledgerVersion: string | null,
  memoryTool: string | null,
): Environment {
  const git = (...args: string[]): string =>
    captureOutput({ file: "git", args: ["-C", repoRoot, ...args] });
  return {
    commit: git("rev-parse", "HEAD"),
    dirty: git("status", "--porcelain").length > 0,
    nodeVersion: process.version,
    ledgerVersion,
    hledgerVersion,
    cpuModel: cpus()[0]?.model ?? "",
    cpuCount: cpus().length,
    memoryBytes: totalmem(),
    platform: platform(),
    timestamp: new Date().toISOString(),
    seeds: Object.fromEntries(corpora.map((corpus) => [corpus.name, corpus.seed])),
    limits,
    peakMemory: memoryTool,
  };
}

function writeResults(
  outDirectory: string,
  environment: Environment,
  results: readonly CaseResult[],
  complete: boolean,
): string {
  const resultsDirectory = join(outDirectory, "results");
  mkdirSync(resultsDirectory, { recursive: true });
  const stamp = environment.timestamp.replaceAll(":", "-").replace(/\.\d+Z$/, "Z");
  const path = join(resultsDirectory, `${stamp}-${environment.commit.slice(0, 7)}.json`);
  const text = `${JSON.stringify(buildReportJson(environment, results, complete), null, 2)}\n`;
  writeFileSync(path, text);
  writeFileSync(join(resultsDirectory, "latest.json"), text);
  return path;
}

function peakMemoryToolName(system: NodeJS.Platform): string {
  return system === "darwin" ? "BSD time" : "GNU time";
}

async function main(): Promise<void> {
  const packageRoot = resolve(import.meta.dirname, "..");
  const repoRoot = resolve(packageRoot, "..", "..");
  const outDirectory = join(packageRoot, "out");
  const binPath = join(repoRoot, "packages", "cli", "dist", "bin.js");

  const ledgerVersion = versionOf("ledger");
  if (ledgerVersion === null) {
    throw new Error("The ledger binary was not found on PATH. Install ledger 3.4.1 with Homebrew.");
  }
  const hledgerVersion = versionOf("hledger");
  const memoryTool: PeakMemoryTool | null = existsSync(timeCommandPath)
    ? peakMemoryTool(platform())
    : null;
  const memoryToolName = memoryTool === null ? null : peakMemoryToolName(platform());
  const environment = describeEnvironment(repoRoot, ledgerVersion, hledgerVersion, memoryToolName);
  const runOnce: RunOnce = (command) => runChecked(command, limits, memoryTool);
  const results: CaseResult[] = [];
  const stopped = new Map<string, string>();
  const allSizes = [
    ...new Set(corpora.flatMap((corpus) => corpus.sizes.map((size) => size.transactions))),
  ].toSorted((left, right) => left - right);
  let resultsPath = "";
  for (const transactions of allSizes) {
    for (const corpus of corpora) {
      const size = corpus.sizes.find((each) => each.transactions === transactions);
      if (size === undefined) {
        continue;
      }
      const paths = writeJournals(outDirectory, corpus, transactions);
      const verdicts = new Map<NativeTool, JournalVerdict>();
      for (const tool of corpus.tools) {
        const found = tool === "ledger" || hledgerVersion !== null;
        if (found) {
          verdicts.set(tool, await judgeJournal(tool, corpus, paths, transactions));
        }
      }
      const context: RunContext = { corpus, paths, size, binPath, runOnce, verdicts, stopped };
      for (const benchCase of corpus.cases) {
        results.push(await runCase(benchCase, context));
      }
    }
    resultsPath = writeResults(
      outDirectory,
      environment,
      results,
      transactions === allSizes.at(-1),
    );
  }

  for (const corpus of corpora) {
    const tools = corpus.tools.filter((tool) => tool === "ledger" || hledgerVersion !== null);
    process.stdout.write(
      `${corpus.name}\n${renderCorpusTable(results, corpus.name, tools, limits)}\n\n`,
    );
  }
  process.stdout.write(
    "Each cell is the best of 3 runs, a single run at 1000000 transactions, with that run's peak memory.\n",
  );
  if (memoryTool === null) {
    process.stdout.write(
      `Peak memory unavailable: it is read with ${timeCommandPath} on Linux and macOS, which was not found here.\n`,
    );
  }
  if (hledgerVersion === null) {
    process.stdout.write("hledger: not found on PATH, so not measured\n");
  }
  process.stdout.write(`Results: ${resultsPath}\n`);
}

await main();
