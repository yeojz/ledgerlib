import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/*
 * One revision's half of the cross-revision run:
 * runs that revision's built command-line tool and orchestrator over every input of a corpus and writes
 * the hash of each output. It is started once per revision and shard by cross-revision.ts, and
 * imports only what that revision built, so two drivers never share a module. Outputs are
 * hashed in the canonical form the saved outputs use, from the checkout that runs the comparison.
 */

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * Which budget cases an input runs: every one on a journal with a periodic transaction, on a fixture without one only
 * those that show the accounts no budget names, and on a bench journal read with its prices only `budget --json`, so
 * the report is read over two journals. With none given, no budget case runs, since every one would compare an empty
 * report with an empty one.
 */
export type BudgetCases = "all" | "unbudgeted" | "json";

/** One input of the corpus: a journal alone, or a journal and its prices journal as a set. */
export type CorpusInput = {
  readonly id: string;
  readonly main: string;
  readonly market?: string;
  /** Whether the command-line tool's own process is also started for this input. */
  readonly bin: boolean;
  /** A config file the command-line tool reads with --config for each report, in the base's form in the base's corpus and the head's in the head's. */
  readonly config?: string;
  /** An account and a commodity the main journal uses but does not declare, for declarations that reach first-use placement. */
  readonly undeclared?: { readonly account?: string; readonly commodity?: string };
  readonly budgets?: BudgetCases;
};

export type Corpus = { readonly inputs: readonly CorpusInput[] };

export type Surface = "cli" | "bin" | "orchestrator";

/**
 * What one shard writes: the hash of each output, and how many runs of each surface and
 * command were made and succeeded, keyed as `<surface>\t<label>`.
 */
export type ShardResult = {
  readonly hashes: Readonly<Record<string, string>>;
  readonly runs: Readonly<Record<string, number>>;
  readonly succeeded: Readonly<Record<string, number>>;
};

/** Turns plain data into the JSON text that is hashed, with every key sorted. */
export type CanonicalText = (value: unknown) => string;

/** The moment every valuation and the instruments report are made at. */
export const fixedNow = "2026-12-31";

/**
 * A date after the bench's first placement and before its first maturity, for the corpus's
 * journals of 100 to 300 transactions: each places on day 1 and matures from day 6, so at this
 * date every open placement accrues, and the instruments rows carry accrued, value and maturity
 * value. A longer journal, such as one of 1,000 transactions, need not hold that.
 */
export const beforeMaturity = "2010-01-06";

type Output = { readonly code: number; readonly stdout: string; readonly stderr: string };

type CliIo = Record<string, unknown> & {
  readonly cwd: () => string;
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
  readonly now: () => Date;
  readonly newUuid: () => string;
};

type CliModule = {
  readonly runCli: (argv: readonly string[], io: CliIo) => Promise<number>;
};

type FsNodeModule = {
  readonly createNodeConfigIo: () => Record<string, unknown>;
  readonly createNodeFolderIo: () => Record<string, unknown>;
};

type OrchestratorCall = (request: Record<string, unknown>) => Promise<unknown>;

type OrchestratorModule = {
  readonly builtinConfig: unknown;
  readonly createMemoryStore: (sources: Readonly<Record<string, string>>) => {
    readonly read: (path: string) => Promise<{ readonly text: string }>;
  };
  readonly createOrchestrator: (
    dependencies: Record<string, unknown>,
  ) => Record<string, OrchestratorCall>;
};

function sequenceOfUuids(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
  };
}

/** The moment `fixedNow` names, at the start of its day in local time, as the tool reads it. */
function fixedDate(): Date {
  return new Date(2026, 11, 31);
}

/** The labels of the budget cases, on the command line and in the orchestrator, that show the accounts no budget names. */
const unbudgetedCases: ReadonlySet<string> = new Set([
  "budget --add-budget",
  "budget --unbudgeted",
  "budget unbudgeted",
  "budget only unbudgeted",
]);

/** The budget cases an input runs, out of every one, by its `budgets`. */
function budgetCasesOf<T extends readonly [string, ...unknown[]]>(
  budgets: BudgetCases | undefined,
  cases: readonly T[],
): readonly T[] {
  if (budgets === "all") {
    return cases;
  }
  if (budgets === "unbudgeted") {
    return cases.filter(([label]) => unbudgetedCases.has(label));
  }
  if (budgets === "json") {
    return cases.filter(([label]) => label === "budget --json");
  }
  return [];
}

/** The command-line arguments run for an input, each with the label its output is filed under. */
export function cliCommands(input: CorpusInput): readonly (readonly [string, readonly string[]])[] {
  const files =
    input.market === undefined
      ? [input.main]
      : ["-j", `main=${input.main}`, "-j", `market=${input.market}`];
  const now = ["--now", fixedNow];
  const reports: (readonly [string, readonly string[]])[] = [
    ["balance", ["balance", ...files]],
    ["balance -V", ["balance", "-V", ...now, ...files]],
    ["balance -X USD", ["balance", "-X", "USD", ...now, ...files]],
    ["balance -B", ["balance", "-B", ...files]],
    ["balance --depth 2", ["balance", "--depth", "2", ...files]],
    ["balance -S -total", ["balance", "-S", "-total", ...files]],
    ["balance --json", ["balance", "--json", ...files]],
    ["register", ["register", ...files]],
    ["register -M", ["register", "-M", ...files]],
    ["register -V Assets", ["register", "-V", ...now, ...files, "Assets"]],
    ["register --period", ["register", "-p", "from 2024-01-01 to 2024-07-01", ...files]],
    ["register --begin --end", ["register", "-b", "2024-03", "-e", "2025", ...files]],
    ["register -S payee,-amount", ["register", "-S", "payee,-amount", ...files]],
    ["register Expenses and @payee", ["register", ...files, "Expenses", "and", "@a"]],
    ["register --json -V", ["register", "--json", "-V", ...now, ...files]],
    // Budget reads the clock only through --now, so the cases without it never read today.
    ...budgetCasesOf(input.budgets, [
      ["budget", ["budget", ...files]],
      ["budget --period", ["budget", "-p", "from 2024-01-01 to 2024-07-01", ...files]],
      ["budget -M --period", ["budget", "-M", "-p", "from 2024-01-01 to 2024-07-01", ...files]],
      ["budget --add-budget", ["budget", "--add-budget", ...files]],
      ["budget --unbudgeted", ["budget", "--unbudgeted", ...files]],
      ["budget --flat", ["budget", "--flat", ...files]],
      ["budget --depth 1", ["budget", "--depth", "1", ...files]],
      ["budget --json", ["budget", "--json", ...files]],
      ["budget --now", ["budget", ...now, ...files]],
    ] as const),
    ["lots", ["lots", ...files]],
    ["lots --json", ["lots", "--json", ...files]],
    ["instruments", ["instruments", ...now, ...files]],
    ["instruments --json", ["instruments", "--json", ...now, ...files]],
    [
      "instruments --json before maturity",
      ["instruments", "--json", "--now", beforeMaturity, ...files],
    ],
    ["print", ["print", ...files]],
    ["print Expenses", ["print", ...files, "Expenses"]],
    ["print @payee", ["print", ...files, "@a"]],
    ["print --begin --end", ["print", "-b", "2024-03", "-e", "2025", ...files]],
    ["print --period", ["print", "-p", "from 2024-01-01 to 2024-07-01", ...files]],
    ["print --raw", ["print", "--raw", ...files]],
    ["print --json", ["print", "--json", ...files]],
  ];
  // format and uuid do not read the config, so they refuse --config.
  const configured: (readonly [string, readonly string[]])[] =
    input.config === undefined
      ? reports
      : reports.map(([label, argv]) => [label, [...argv, "--config", input.config ?? ""]]);
  // format and uuid read one journal only.
  return input.market === undefined
    ? [
        ["format", ["format", input.main]],
        ["format --check", ["format", "--check", input.main]],
        ["uuid", ["uuid", input.main]],
        ...configured,
      ]
    : configured;
}

/** The print cases that also start the tool's own process, beside every other command's. */
const ownProcessPrints: ReadonlySet<string> = new Set(["print", "print --json"]);

/**
 * The command-line arguments also run in the tool's own process for an input, which proves its output byte for byte.
 * Each run starts a process, so print runs there only plain and as JSON, and budget only where every budget case runs.
 */
export function ownProcessCommands(
  input: CorpusInput,
): readonly (readonly [string, readonly string[]])[] {
  if (!input.bin) {
    return [];
  }
  return cliCommands(input).filter(([label]) => {
    if (label.startsWith("print")) {
      return ownProcessPrints.has(label);
    }
    return !label.startsWith("budget") || input.budgets === "all";
  });
}

/** The command-line arguments that read no journal, run once per revision with their labels. */
export const listingCommands: readonly (readonly [string, readonly string[]])[] = [
  ["plugins", ["plugins"]],
  ["--help", ["--help"]],
];

/** The variable naming a directory to write each output's canonical text to, under its hash. */
export const dumpVariable = "LEDGERLIB_CROSS_REVISION_DUMP";

/**
 * Writes an output's canonical text to `<directory>/<hash>.json` when a directory is named, so
 * the outputs behind two differing hashes can be read. Outputs
 * are content-addressed, so each distinct one is written once whatever the revision.
 */
export function dumpOutput(directory: string | undefined, hash: string, text: string): void {
  if (directory === undefined) {
    return;
  }
  const path = join(directory, `${hash}.json`);
  if (!existsSync(path)) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, text);
  }
}

export function hashOf(output: unknown, canonicalText: CanonicalText): string {
  return createHash("sha256").update(canonicalText(output)).digest("hex");
}

const randomUuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gu;

/** The tool's own process picks random uuids, so each is replaced by its place in the output. */
export function withoutRandomUuids(text: string): string {
  const seen = new Map<string, number>();
  return text.replaceAll(randomUuid, (uuid) => {
    if (uuid.startsWith("00000000-")) {
      return uuid;
    }
    const at = seen.get(uuid) ?? seen.size;
    seen.set(uuid, at);
    return `<uuid ${String(at)}>`;
  });
}

async function runInProcess(
  cli: CliModule,
  fsNode: FsNodeModule,
  corpusDirectory: string,
  argv: readonly string[],
): Promise<Output> {
  let stdout = "";
  let stderr = "";
  let code: number;
  try {
    code = await cli.runCli(argv, {
      ...fsNode.createNodeConfigIo(),
      ...fsNode.createNodeFolderIo(),
      cwd: () => corpusDirectory,
      writeStdout: (text) => {
        stdout += text;
      },
      writeStderr: (text) => {
        stderr += text;
      },
      now: fixedDate,
      newUuid: sequenceOfUuids(),
      readFileBytes: (path: string) => readFileSync(path),
    });
  } catch (error) {
    code = -1;
    stderr += `threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
  }
  return { code, stdout, stderr };
}

function runBin(bin: string, corpusDirectory: string, argv: readonly string[]): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...argv], {
      cwd: corpusDirectory,
      env: { ...process.env, TZ: "UTC" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      stdout += text;
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code: code ?? -1,
        stdout: withoutRandomUuids(stdout),
        stderr: withoutRandomUuids(stderr),
      });
    });
  });
}

const appended = {
  date: "2026-06-01",
  payee: "Appended",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "20", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const replacement = { ...appended, payee: "Replaced" };

/** Whether an orchestrator answer succeeded: a response that is ok, or a listing with no issues. */
export function orchestratorSucceeded(output: unknown): boolean {
  if (typeof output !== "object" || output === null || !("answer" in output)) {
    return false;
  }
  const { answer } = output as { readonly answer: unknown };
  if (typeof answer !== "object" || answer === null) {
    return false;
  }
  const { ok, issues } = answer as { readonly ok?: unknown; readonly issues?: unknown };
  return ok === undefined ? Array.isArray(issues) && issues.length === 0 : ok === true;
}

/** Declarations of names the journal already uses, so the write path places them above the first use. */
function usedDeclarations(
  input: CorpusInput,
): readonly (readonly [string, string, Record<string, unknown>])[] {
  const { account, commodity } = input.undeclared ?? {};
  return [
    ...(account === undefined
      ? []
      : [["declareAccount used", "declareAccount", { account }] as const]),
    ...(commodity === undefined
      ? []
      : [["declareCommodity used", "declareCommodity", { commodity }] as const]),
  ];
}

/** A stored journal of a request: revisions before the store-neutral contract read its `path`, later ones its `address`. */
function stored(name: string, address: string): Record<string, unknown> {
  return { name, path: address, address };
}

async function orchestratorOutputs(
  orchestrator: OrchestratorModule,
  input: CorpusInput,
  read: (path: string) => string,
): Promise<readonly (readonly [string, unknown])[]> {
  const sources: Record<string, string> = { [input.main]: read(input.main) };
  const journals: Record<string, unknown>[] = [stored("main", input.main)];
  if (input.market !== undefined) {
    sources[input.market] = read(input.market);
    journals.push(stored("market", input.market));
  }
  const store = orchestrator.createMemoryStore(sources);
  const client = orchestrator.createOrchestrator({
    store,
    // Revisions before the config renames read `configuration`, later ones `config`.
    config: orchestrator.builtinConfig,
    configuration: orchestrator.builtinConfig,
    now: fixedDate,
    newUuid: sequenceOfUuids(),
  });
  const call = async (method: string, request: Record<string, unknown>): Promise<unknown> => {
    // A method a revision lacks fails the run, rather than hashing the same absence on both.
    // Revisions before the store-neutral contract named the address listing `journals`.
    const reach =
      client[method] ?? (method === "journalAddresses" ? client["journals"] : undefined);
    if (typeof reach !== "function") {
      throw new TypeError(`the orchestrator has no method ${method}`);
    }
    try {
      const answer = await reach({ journals, ...request });
      const text = await store.read(input.main).then(
        (found) => found.text,
        () => "no journal",
      );
      return { answer, text };
    } catch (error) {
      return `threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
    }
  };
  const outputs: (readonly [string, unknown])[] = [];
  for (const [label, method, request] of orchestratorCalls(input)) {
    outputs.push([label, await call(method, request)]);
  }
  return outputs;
}

/** Every orchestrator method a caller reaches for an input, with its label and request: reads first, then each write on one store in turn. */
export function orchestratorCalls(
  input: CorpusInput,
): readonly (readonly [string, string, Record<string, unknown>])[] {
  return [
    ["validate", "validate", {}],
    ["transactions", "transactions", {}],
    ["balance", "balance", {}],
    ["balance market", "balance", { market: true, now: fixedNow }],
    ["balance exchange", "balance", { exchange: "USD", now: fixedNow, depth: 2 }],
    ["balance sorted", "balance", { sort: "-total" }],
    ["register", "register", { interval: "monthly" }],
    ["register basis", "register", { basis: true, patterns: ["Assets"] }],
    ["register period", "register", { period: "from 2024-01-01 to 2024-07-01" }],
    ["register begin and end", "register", { begin: "2024-03", end: "2025", sort: "payee" }],
    ["register payees", "register", { patterns: ["Expenses"], payees: ["a"] }],
    ...budgetCasesOf(input.budgets, [
      ["budget", "budget", {}],
      [
        "budget period",
        "budget",
        { period: "from 2024-01-01 to 2024-07-01", interval: "monthly", depth: 1 },
      ],
      ["budget unbudgeted", "budget", { unbudgeted: "add", now: fixedNow, flat: true }],
      ["budget only unbudgeted", "budget", { unbudgeted: "only", patterns: ["Expenses"] }],
    ] as const),
    ["print", "print", {}],
    ["print period", "print", { period: "from 2024-01-01 to 2024-07-01", raw: true }],
    [
      "print begin and end",
      "print",
      { begin: "2024-03", end: "2025", patterns: ["Expenses"], payees: ["a"] },
    ],
    ["journals", "journalAddresses", {}],
    ["lots", "lots", {}],
    ["instruments", "instruments", { now: fixedNow }],
    ["instruments before maturity", "instruments", { now: beforeMaturity }],
    ["assignUuids", "assignUuids", {}],
    ["appendTransaction", "appendTransaction", { transaction: appended }],
    [
      "replaceTransaction",
      "replaceTransaction",
      { uuid: "00000000-0000-4000-8000-000000000001", transaction: replacement },
    ],
    ["declareAccount", "declareAccount", { account: "Assets:Example:Savings" }],
    ["declareCommodity", "declareCommodity", { commodity: "XMPL" }],
    ...usedDeclarations(input),
    ["transactions after writes", "transactions", {}],
  ];
}

/** The orchestrator's listings, which read no journal, so they are asked once per revision. */
async function orchestratorListings(
  orchestrator: OrchestratorModule,
): Promise<readonly (readonly [string, unknown])[]> {
  const client = orchestrator.createOrchestrator({
    store: orchestrator.createMemoryStore({}),
    // Revisions before the config renames read `configuration`, later ones `config`.
    config: orchestrator.builtinConfig,
    configuration: orchestrator.builtinConfig,
    now: fixedDate,
    newUuid: sequenceOfUuids(),
  });
  const outputs: (readonly [string, unknown])[] = [];
  for (const method of ["rules", "plugins"]) {
    const reach = client[method];
    if (typeof reach !== "function") {
      throw new TypeError(`the orchestrator has no method ${method}`);
    }
    outputs.push([method, { answer: await reach({}) }]);
  }
  return outputs;
}

/** A revision's orchestrator module, with the memory store from the store's module. */
export function orchestratorModuleOf(
  module: Readonly<Record<string, unknown>>,
  store: Readonly<Record<string, unknown>>,
): OrchestratorModule {
  return {
    ...module,
    createMemoryStore: store["createMemoryStore"],
  } as unknown as OrchestratorModule;
}

/** Runs one shard of the corpus against one revision's built packages and writes its hashes. */
export async function runShard(args: readonly string[]): Promise<void> {
  const [revisionRoot, corpusDirectory, shardText, shardsText, outPath] = args;
  if (
    revisionRoot === undefined ||
    corpusDirectory === undefined ||
    outPath === undefined ||
    shardText === undefined ||
    shardsText === undefined
  ) {
    throw new Error("usage: cross-revision-driver <revision> <corpus> <shard> <shards> <out>");
  }
  const load = async <T>(path: string): Promise<T> =>
    (await import(pathToFileURL(join(revisionRoot, path)).href)) as T;
  const cli = await load<CliModule>("packages/cli/dist/main.js");
  const fsNode = await load<FsNodeModule>("packages/fs-node/dist/internal.js");
  const orchestrator = orchestratorModuleOf(
    await load<Readonly<Record<string, unknown>>>("packages/orchestrator/dist/index.js"),
    await load<Readonly<Record<string, unknown>>>("packages/store/dist/index.js"),
  );
  const bin = join(revisionRoot, "packages/cli/dist/bin.js");
  const corpus = JSON.parse(readFileSync(join(corpusDirectory, "corpus.json"), "utf8")) as Corpus;
  const shard = Number(shardText);
  const shards = Number(shardsText);
  const read = (path: string): string => readFileSync(join(corpusDirectory, path), "utf8");
  const { canonicalText } = (await import(
    pathToFileURL(join(repositoryRoot, "packages/core/test-support/canonical.ts")).href
  )) as { readonly canonicalText: CanonicalText };
  const dumpDirectory = process.env[dumpVariable];
  const hashes: Record<string, string> = {};
  const runs: Record<string, number> = {};
  const succeeded: Record<string, number> = {};
  // A command that never succeeds, such as a tool that cannot find its files, would hash the
  // same failure on both revisions and hide every difference, so successes are counted.
  const file = (
    id: string,
    surface: Surface,
    label: string,
    output: unknown,
    ok: boolean,
  ): void => {
    const command = `${surface}\t${label}`;
    const hash = hashOf(output, canonicalText);
    hashes[`${id}\t${command}`] = hash;
    dumpOutput(dumpDirectory, hash, canonicalText(output));
    runs[command] = (runs[command] ?? 0) + 1;
    succeeded[command] = (succeeded[command] ?? 0) + (ok ? 1 : 0);
  };
  for (const [index, input] of corpus.inputs.entries()) {
    if (index % shards !== shard) {
      continue;
    }
    for (const [label, argv] of cliCommands(input)) {
      const inProcess = await runInProcess(cli, fsNode, corpusDirectory, argv);
      file(input.id, "cli", label, inProcess, inProcess.code === 0);
    }
    for (const [label, argv] of ownProcessCommands(input)) {
      const own = await runBin(bin, corpusDirectory, argv);
      file(input.id, "bin", label, own, own.code === 0);
    }
    for (const [label, output] of await orchestratorOutputs(orchestrator, input, read)) {
      file(input.id, "orchestrator", label, output, orchestratorSucceeded(output));
    }
  }
  if (shard === 0) {
    for (const [label, argv] of listingCommands) {
      const inProcess = await runInProcess(cli, fsNode, corpusDirectory, argv);
      file("listings", "cli", label, inProcess, inProcess.code === 0);
      const own = await runBin(bin, corpusDirectory, argv);
      file("listings", "bin", label, own, own.code === 0);
    }
    for (const [label, output] of await orchestratorListings(orchestrator)) {
      file("listings", "orchestrator", label, output, orchestratorSucceeded(output));
    }
  }
  const result: ShardResult = { hashes, runs, succeeded };
  writeFileSync(outPath, `${JSON.stringify(result)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await runShard(process.argv.slice(2));
}
