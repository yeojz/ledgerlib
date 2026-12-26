import type { Limits, Outcome } from "./measure.js";

export type NativeTool = "ledger" | "hledger";

export type CaseResult = {
  readonly corpus: string;
  readonly caseName: string;
  readonly transactions: number;
  readonly ledgerlib: Outcome;
  readonly ledger: Outcome | null;
  readonly hledger: Outcome | null;
};

export type Environment = {
  readonly commit: string;
  readonly dirty: boolean;
  readonly nodeVersion: string;
  readonly ledgerVersion: string;
  readonly hledgerVersion: string | null;
  readonly cpuModel: string;
  readonly cpuCount: number;
  readonly memoryBytes: number;
  readonly platform: string;
  readonly timestamp: string;
  readonly seeds: Readonly<Record<string, number>>;
  readonly limits: Limits;
  readonly peakMemory: string | null;
};

export type ReportJson = Environment & {
  readonly complete: boolean;
  readonly results: readonly CaseResult[];
};

const notMeasured = "-";

function limitWords(limits: Limits): { readonly time: string; readonly memory: string } {
  return {
    time: `over ${String(limits.timeMs / 60_000)} min`,
    memory: `over ${String(Math.round((limits.memoryKb * 1024) / 1e9))} GB`,
  };
}

function formatSeconds(milliseconds: number): string {
  return (milliseconds / 1000).toFixed(3);
}

function formatMebibytes(kibibytes: number | null): string {
  return kibibytes === null ? notMeasured : (kibibytes / 1024).toFixed(1);
}

// A time and its peak memory, or the word for why there is none.
function outcomeCells(outcome: Outcome | null, limits: Limits): readonly [string, string] {
  if (outcome === null) {
    return [notMeasured, notMeasured];
  }
  const words = limitWords(limits);
  switch (outcome.status) {
    case "measured":
      return [formatSeconds(outcome.bestMs), formatMebibytes(outcome.bestPeakKb)];
    case "over-time":
      return [words.time, notMeasured];
    case "over-memory":
      return [words.memory, notMeasured];
    case "killed":
      return ["killed", notMeasured];
    case "not-run":
      return ["not run", notMeasured];
    case "not-comparable":
      return ["n/c", notMeasured];
  }
}

function ratioCell(ledgerlib: Outcome, other: Outcome | null): string {
  if (ledgerlib.status !== "measured" || other?.status !== "measured") {
    return notMeasured;
  }
  return (ledgerlib.bestMs / other.bestMs).toFixed(2);
}

function renderRows(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const renderLine = (cells: readonly string[]): string =>
    cells
      .map((cell, column) =>
        column === 0 ? cell.padEnd(widths[column] ?? 0) : cell.padStart(widths[column] ?? 0),
      )
      .join("  ")
      .trimEnd();
  const rule = widths.map((width) => "-".repeat(width)).join("  ");
  return [renderLine(header), rule, ...rows.map(renderLine)].join("\n");
}

function notes(results: readonly CaseResult[], tools: readonly NativeTool[]): string[] {
  const signals = new Set<string>();
  const notRun = new Set<string>();
  const refusals = new Set<string>();
  for (const result of results) {
    const outcomes: readonly (readonly [string, Outcome | null])[] = [
      ["ledgerlib", result.ledgerlib],
      ...tools.map((tool) => [tool, result[tool]] as const),
    ];
    for (const [tool, outcome] of outcomes) {
      if (outcome?.status === "killed") {
        signals.add(outcome.signal);
      } else if (outcome?.status === "not-run") {
        notRun.add(outcome.reason);
      } else if (outcome?.status === "not-comparable") {
        refusals.add(`n/c: ${tool} refused the ${result.corpus} journal: ${outcome.reason}`);
      }
    }
  }
  return [
    ...(signals.size > 0
      ? [`killed: ${[...signals].join(" or ")} ended the run before it finished`]
      : []),
    ...[...notRun].map((reason) => `not run: ${reason}`),
    ...refusals,
  ];
}

/** One corpus's cases, with ledgerlib and the tools it is compared with: each one's best time and that run's peak memory. */
export function renderCorpusTable(
  allResults: readonly CaseResult[],
  corpus: string,
  tools: readonly NativeTool[],
  limits: Limits,
): string {
  const results = allResults.filter((result) => result.corpus === corpus);
  const header = [
    "case",
    "transactions",
    "ledgerlib s",
    "MiB",
    ...tools.flatMap((tool) => [`${tool} s`, "MiB", "ratio"]),
  ];
  const rows = results.map((result) => [
    result.caseName,
    String(result.transactions),
    ...outcomeCells(result.ledgerlib, limits),
    ...tools.flatMap((tool) => [
      ...outcomeCells(result[tool], limits),
      ratioCell(result.ledgerlib, result[tool]),
    ]),
  ]);
  const table = renderRows(header, rows);
  const lines = notes(results, tools);
  return lines.length === 0 ? table : `${table}\n\n${lines.join("\n")}`;
}

export function buildReportJson(
  environment: Environment,
  results: readonly CaseResult[],
  complete: boolean,
): ReportJson {
  return { ...environment, complete, results };
}
