import { readFileSync, writeFileSync } from "node:fs";
import { writeHeapSnapshot } from "node:v8";
import { performance } from "node:perf_hooks";
import { Session } from "node:inspector/promises";
import { builtinPlugins } from "@ledgerlib/orchestrator";
import { createHost, parse } from "@ledgerlib/core";
import type { JournalTables, RunResult } from "@ledgerlib/core";
import { postingQuery, registerKey } from "@ledgerlib/plugins";
import { createAccountMatcher } from "@ledgerlib/plugins/internal";
import type { RegisterPosting } from "@ledgerlib/plugins";
import type { MemoryMode, MemoryStage } from "./memory-options.js";

type Config = {
  readonly stage: MemoryStage;
  readonly mode: MemoryMode;
  readonly mainPath: string;
  readonly pricesPath: string;
  readonly pattern: string | undefined;
  readonly profilePath: string;
  readonly snapshotPath: string;
};
type ProfileNode = {
  readonly callFrame: {
    readonly functionName: string;
    readonly url: string;
    readonly lineNumber: number;
  };
  readonly selfSize: number;
  readonly children: readonly ProfileNode[];
};
type SampleProfile = { readonly head: ProfileNode };
type Observer = (durationMs: number) => void;
type Parsed = ReturnType<typeof parse>;
type RetainedRoots = {
  mainText: string | undefined;
  pricesText: string | undefined;
  /** What parse() returns, kept whole: its tables and diagnostics. */
  mainParsed: Parsed | undefined;
  pricesParsed: Parsed | undefined;
  host: ReturnType<typeof createHost> | undefined;
  runResult: RunResult | undefined;
  rows: readonly RegisterPosting[] | undefined;
  reportText: string | undefined;
};

const retainedRoots: RetainedRoots = {
  mainText: undefined,
  pricesText: undefined,
  mainParsed: undefined,
  pricesParsed: undefined,
  host: undefined,
  runResult: undefined,
  rows: undefined,
  reportText: undefined,
};

const builtinPluginList = [...builtinPlugins.values()];

function readConfig(args: readonly string[]): Config {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (key === undefined || value === undefined) {
      throw new Error("Malformed child arguments.");
    }
    values.set(key, value);
  }
  const stage = values.get("--stage") as MemoryStage | undefined;
  const mode = values.get("--mode") as MemoryMode | undefined;
  const mainPath = values.get("--main");
  const pricesPath = values.get("--prices");
  const profilePath = values.get("--profile");
  const snapshotPath = values.get("--snapshot");
  if (!stage || !mode || !mainPath || !pricesPath || !profilePath || !snapshotPath) {
    throw new Error("Missing child argument.");
  }
  return {
    stage,
    mode,
    mainPath,
    pricesPath,
    pattern: values.get("--pattern"),
    profilePath,
    snapshotPath,
  };
}

function observe<T>(observer: Observer | undefined, operation: () => T): T {
  if (observer === undefined) {
    return operation();
  }
  const started = performance.now();
  try {
    return operation();
  } finally {
    observer(performance.now() - started);
  }
}

async function observeAsync<T>(
  observer: Observer | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  if (observer === undefined) {
    return operation();
  }
  const started = performance.now();
  try {
    return await operation();
  } finally {
    observer(performance.now() - started);
  }
}

async function profileOperation<T>(
  mode: MemoryMode,
  operation: () => Promise<T> | T,
): Promise<{ readonly value: T; readonly profile: SampleProfile | null }> {
  if (mode !== "profile") {
    return { value: await operation(), profile: null };
  }
  const session = new Session();
  session.connect();
  try {
    await session.post("HeapProfiler.startSampling", {
      samplingInterval: 32768,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    });
    const value = await operation();
    const stopped = await session.post("HeapProfiler.stopSampling");
    return { value, profile: stopped.profile as SampleProfile };
  } finally {
    session.disconnect();
  }
}

function summarizeProfile(
  profile: SampleProfile,
): readonly { readonly stack: string; readonly bytes: number }[] {
  const sizes = new Map<string, number>();
  const visit = (node: ProfileNode, frames: readonly string[]): void => {
    const frame = node.callFrame;
    const label = [frame.functionName || "(anonymous)", frame.url, frame.lineNumber + 1]
      .filter((part) => part !== "")
      .join("@");
    const stack = [...frames, label];
    if (node.selfSize > 0) {
      const key = stack.toReversed().join(" <- ");
      sizes.set(key, (sizes.get(key) ?? 0) + node.selfSize);
    }
    for (const child of node.children) {
      visit(child, stack);
    }
  };
  visit(profile.head, []);
  return [...sizes.entries()]
    .map(([stack, bytes]) => ({ stack, bytes }))
    .toSorted((left, right) => right.bytes - left.bytes)
    .slice(0, 20);
}

function requireNoErrors(
  diagnostics: readonly {
    readonly severity: string;
    readonly code: string;
    readonly message: string;
  }[],
  source: string,
): void {
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new Error(
      source + ": " + errors.map(({ code, message }) => code + ": " + message).join("; "),
    );
  }
}

function clearRetainedRoots(): void {
  retainedRoots.mainText = undefined;
  retainedRoots.pricesText = undefined;
  retainedRoots.mainParsed = undefined;
  retainedRoots.pricesParsed = undefined;
  retainedRoots.host = undefined;
  retainedRoots.runResult = undefined;
  retainedRoots.rows = undefined;
  retainedRoots.reportText = undefined;
}

function memoryCheckpoint() {
  const memory = process.memoryUsage();
  const maxRss = process.resourceUsage().maxRSS;
  return {
    heapUsed: memory.heapUsed,
    rss: memory.rss,
    external: memory.external,
    arrayBuffers: memory.arrayBuffers,
    maxRSSBytes: maxRss * 1024,
  };
}

async function runMemoryChildWithConfig(config: Config) {
  let durationMs = 0;
  const targetObserver: Observer = (elapsed) => {
    durationMs += elapsed;
  };
  const [mainText, pricesText] =
    config.stage === "baseline"
      ? observe(targetObserver, () => [
          readFileSync(config.mainPath, "utf8"),
          readFileSync(config.pricesPath, "utf8"),
        ])
      : [readFileSync(config.mainPath, "utf8"), readFileSync(config.pricesPath, "utf8")];
  retainedRoots.mainText = mainText;
  retainedRoots.pricesText = pricesText;

  if (config.mode === "retained" && typeof globalThis.gc !== "function") {
    throw new Error("Retained mode requires Node --expose-gc.");
  }

  // Read after the memory checkpoint, so counting its transactions does not change a figure.
  let mainTables: JournalTables | undefined;
  let host: ReturnType<typeof createHost> | undefined;
  let runResult: RunResult | undefined;
  let rows: readonly RegisterPosting[] | undefined;
  let reportText: string | undefined;
  let profile: SampleProfile | null = null;

  const collectBeforeTarget = (): void => {
    if (config.mode === "retained") {
      globalThis.gc?.();
    }
  };
  const runHost = async (main: JournalTables, market: JournalTables): Promise<RunResult> => {
    host = createHost({ plugins: builtinPluginList });
    retainedRoots.host = host;
    return host.run({
      focus: "main",
      journals: new Map<string, JournalTables>([
        ["main", main],
        ["market", market],
      ]),
    });
  };

  if (config.stage === "parse") {
    collectBeforeTarget();
    const sampled = await profileOperation(config.mode, () => {
      const mainParsed = observe(targetObserver, () => parse(mainText));
      const pricesParsed = observe(targetObserver, () => parse(pricesText));
      return { mainParsed, pricesParsed };
    });
    profile = sampled.profile;
    const { mainParsed, pricesParsed } = sampled.value;
    requireNoErrors([...mainParsed.diagnostics, ...pricesParsed.diagnostics], "Input parse failed");
    mainTables = mainParsed.tables;
    retainedRoots.mainParsed = mainParsed;
    retainedRoots.pricesParsed = pricesParsed;
  } else if (config.stage === "host" || config.stage === "rows" || config.stage === "register") {
    const mainParsed = parse(mainText);
    const pricesParsed = parse(pricesText);
    requireNoErrors([...mainParsed.diagnostics, ...pricesParsed.diagnostics], "Input parse failed");
    mainTables = mainParsed.tables;
    retainedRoots.mainParsed = mainParsed;
    retainedRoots.pricesParsed = pricesParsed;
    if (config.stage === "host") {
      collectBeforeTarget();
      const sampled = await profileOperation(config.mode, () =>
        observeAsync(targetObserver, () => runHost(mainParsed.tables, pricesParsed.tables)),
      );
      runResult = sampled.value;
      retainedRoots.runResult = runResult;
      profile = sampled.profile;
      requireNoErrors(runResult.diagnostics, "Host run failed");
    } else {
      host = createHost({ plugins: builtinPluginList });
      retainedRoots.host = host;
      runResult = await host.run({
        focus: "main",
        journals: new Map<string, JournalTables>([
          ["main", mainParsed.tables],
          ["market", pricesParsed.tables],
        ]),
      });
      retainedRoots.runResult = runResult;
      requireNoErrors(runResult.diagnostics, "Host run failed");
      collectBeforeTarget();
      if (config.stage === "rows") {
        const matches = createAccountMatcher(config.pattern === undefined ? [] : [config.pattern]);
        const sampled = await profileOperation(config.mode, () =>
          observe(targetObserver, () => {
            if (runResult === undefined) {
              throw new Error("Host result was not created.");
            }
            rows = runResult.use(registerKey).postings(postingQuery({ accounts: matches }));
            retainedRoots.rows = rows;
            return rows;
          }),
        );
        rows = sampled.value;
        profile = sampled.profile;
      } else {
        const reportArgs = config.pattern === undefined ? [] : [config.pattern];
        const sampled = await profileOperation(config.mode, () =>
          observe(targetObserver, () => {
            if (runResult === undefined) {
              throw new Error("Host result was not created.");
            }
            reportText = runResult.report("register", reportArgs).text;
            retainedRoots.reportText = reportText;
            return reportText;
          }),
        );
        reportText = sampled.value;
        profile = sampled.profile;
      }
    }
  } else if (config.mode === "retained") {
    globalThis.gc?.();
  }

  if (config.mode === "retained") {
    globalThis.gc?.();
  }
  const memory = memoryCheckpoint();
  const snapshotPath = config.mode === "snapshot" ? writeHeapSnapshot(config.snapshotPath) : null;
  const topAllocationStacks = profile === null ? null : summarizeProfile(profile);
  if (profile !== null) {
    writeFileSync(config.profilePath, JSON.stringify(profile));
  }

  const transactions =
    mainTables?.transactions.length ?? mainText.match(/^\d{4}-\d{2}-\d{2} /gm)?.length ?? 0;
  const stageResult = {
    stage: config.stage,
    mode: config.mode,
    durationMs,
    memory,
    metadata: {
      inputBytes: Buffer.byteLength(mainText) + Buffer.byteLength(pricesText),
      transactions,
      rows: rows?.length ?? null,
      outputCharacters: reportText?.length ?? null,
      outputBytes: reportText === undefined ? null : Buffer.byteLength(reportText),
    },
    roots: {
      mainText: retainedRoots.mainText !== undefined,
      pricesText: retainedRoots.pricesText !== undefined,
      mainParsed: retainedRoots.mainParsed !== undefined,
      pricesParsed: retainedRoots.pricesParsed !== undefined,
      host: retainedRoots.host !== undefined,
      runResult: retainedRoots.runResult !== undefined,
      rows: retainedRoots.rows !== undefined,
      reportText: retainedRoots.reportText !== undefined,
    },
    profilePath: profile === null ? null : config.profilePath,
    snapshotPath,
    profileMetadata:
      profile === null
        ? null
        : {
            samplingIntervalBytes: 32768,
            includeObjectsCollectedByMajorGC: true,
            includeObjectsCollectedByMinorGC: true,
          },
    topAllocationStacks,
  };
  return stageResult;
}

export async function runMemoryChild(
  args: readonly string[],
): ReturnType<typeof runMemoryChildWithConfig> {
  try {
    return await runMemoryChildWithConfig(readConfig(args));
  } finally {
    clearRetainedRoots();
  }
}

if (process.argv[1] === import.meta.filename) {
  runMemoryChild(process.argv.slice(2))
    .then((result) => process.stdout.write(JSON.stringify(result) + "\n"))
    .catch((error: unknown) => {
      process.stderr.write(
        (error instanceof Error ? (error.stack ?? error.message) : String(error)) + "\n",
      );
      process.exitCode = 1;
    });
}
