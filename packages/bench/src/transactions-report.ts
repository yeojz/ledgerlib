import { pathToFileURL } from "node:url";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { generateJournals } from "./generate-journals.js";
import { median } from "./measure.js";

/*
 * Times the orchestrator's `transactions` report against `validate` on the bench's generated journal, so
 * the report's own share shows whether it grows faster than the journal does:
 *
 *   node packages/bench/dist/transactions-report.js [sizes] [runs]
 *
 * Sizes default to 1,000, 10,000 and 100,000 transactions, and runs to 3 for each command and
 * size. Each call is made on a fresh orchestrator, so the run result cache answers nothing, and both
 * commands read the journal and its prices journal through the memory store.
 */

const seed = 20240601;
const fixedUuid = "00000000-0000-4000-8000-000000000000";
const fixedMoment = new Date("2040-01-01T00:00:00Z");

export type TransactionsTiming = {
  readonly transactions: number;
  readonly rows: number;
  readonly runs: number;
  readonly validateMs: number;
  readonly transactionsMs: number;
};

type Command = "validate" | "transactions";

export async function measureTransactionsReport(
  transactions: number,
  runs: number,
): Promise<TransactionsTiming> {
  if (!Number.isInteger(runs) || runs < 1) {
    throw new RangeError("Measuring needs at least one run.");
  }
  const { main, prices } = generateJournals(transactions, seed);
  const journals = { "main.journal": main, "prices.journal": prices };
  const request = {
    journals: [
      { name: "main", address: "main.journal" },
      { name: "market", address: "prices.journal" },
    ],
  } as const;
  const samples: Record<Command, number[]> = { validate: [], transactions: [] };
  let rows = 0;
  for (let run = 0; run < runs; run += 1) {
    for (const command of ["validate", "transactions"] as const) {
      const orchestrator = createOrchestrator({
        newUuid: () => fixedUuid,
        store: createMemoryStore(journals),
        config: builtinConfig,
        now: () => fixedMoment,
      });
      const started = performance.now();
      const response = await orchestrator[command](request);
      samples[command].push(performance.now() - started);
      if (!response.ok) {
        throw new Error(
          `${command} failed: ${JSON.stringify(response.diagnostics.filter(({ on }) => on === "request"))}`,
        );
      }
      if (command === "transactions") {
        rows = response.rows?.length ?? 0;
      }
    }
  }
  return {
    transactions,
    rows,
    runs,
    validateMs: median(samples.validate),
    transactionsMs: median(samples.transactions),
  };
}

const headers = [
  "Transactions",
  "Rows",
  "Runs",
  "validate ms",
  "transactions ms",
  "report share ms",
] as const;

export function renderTransactionsTimings(timings: readonly TransactionsTiming[]): string {
  const lines = [
    headers.join("  "),
    ...timings.map((timing) =>
      [
        timing.transactions,
        timing.rows,
        timing.runs,
        Math.round(timing.validateMs),
        Math.round(timing.transactionsMs),
        Math.round(timing.transactionsMs - timing.validateMs),
      ]
        .map((value, at) => String(value).padStart(headers[at]?.length ?? 0))
        .join("  "),
    ),
  ];
  return lines.map((line) => `${line}\n`).join("");
}

async function measureFromArguments(argv: readonly string[]): Promise<void> {
  const sizes = (argv[0] ?? "1000,10000,100000").split(",").map(Number);
  const runs = Number(argv[1] ?? 3);
  const timings: TransactionsTiming[] = [];
  for (const size of sizes) {
    timings.push(await measureTransactionsReport(size, runs));
  }
  process.stdout.write(renderTransactionsTimings(timings));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await measureFromArguments(process.argv.slice(2));
}
