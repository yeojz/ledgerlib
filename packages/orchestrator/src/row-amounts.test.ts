import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { Response, JournalInput } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

// Group marks and symbols on both sides of the number, in every report's commodity styles.
const journal = [
  "account Assets:Bank:Checking",
  "account Assets:Brokerage",
  "    ; booking: fifo",
  "account Assets:Deposits:Term",
  "    ; instrument: deposit",
  "    ; maturity: 2026-07-15",
  "    ; rate: 3.50%",
  "    ; day-count: act/365",
  "    ; compounding: simple",
  "    ; payout: maturity",
  "account Equity:Opening",
  "account Expenses:Food",
  "",
  "commodity SGD",
  "",
  "2026-01-01 Opening balance",
  "    Assets:Bank:Checking          SGD 20,000.00",
  "    Assets:Bank:Checking          $12,500.00",
  "    Equity:Opening",
  "",
  "2026-01-15 Place term deposit",
  "    Assets:Deposits:Term          SGD 10,000.00",
  "    Assets:Bank:Checking",
  "",
  "2026-02-01 Buy shares",
  "    Assets:Brokerage  1,000 ACME @ $10.00",
  "    Assets:Bank:Checking  $-10,000.00",
  "",
  "2026-02-03 Groceries",
  "    Expenses:Food  1,234.50 EUR",
  "    Equity:Opening",
  "",
].join("\n");

const journals: readonly [JournalInput] = [{ name: "home", source: journal }];
const plainDecimal = /^-?\d+(\.\d+)?$/;

type AmountLike = { readonly commodity: string; readonly quantity: unknown };

// A lot or disposal row also has a commodity and a quantity, its quantity an amount of its own, which is walked into.
function isAmountLike(value: object): value is AmountLike {
  return (
    "commodity" in value &&
    "quantity" in value &&
    (typeof value.quantity !== "object" || value.quantity === null)
  );
}

// Every object in the rows that carries a commodity and a quantity, however deep a report nests it.
function amountsIn(value: unknown, into: AmountLike[] = []): AmountLike[] {
  if (Array.isArray(value)) {
    for (const item of value as readonly unknown[]) {
      amountsIn(item, into);
    }
  } else if (typeof value === "object" && value !== null) {
    if (isAmountLike(value)) {
      into.push(value);
    }
    for (const item of Object.values(value)) {
      amountsIn(item, into);
    }
  }
  return into;
}

const orchestrator = createOrchestrator({
  store: createMemoryStore({}),
  config: builtinConfig,
  now: () => new Date(2026, 3, 15),
});

// Every read report gives rows, so each proves its quantities.
const reports: readonly (readonly [string, boolean, () => Promise<Response>])[] = [
  ["balance", true, () => orchestrator.balance({ journals })],
  ["register", true, () => orchestrator.register({ journals })],
  ["register by month", true, () => orchestrator.register({ journals, interval: "monthly" })],
  ["lots", true, () => orchestrator.lots({ journals })],
  ["instruments", true, () => orchestrator.instruments({ journals, now: "2026-04-15" })],
];

describe("report rows carry no display grouping", () => {
  it.each(reports)(
    "%s writes every quantity as a plain decimal",
    async (_name, givesRows, answer) => {
      const response = await answer();
      expect(requestIssuesOf(response.diagnostics)).toEqual([]);
      expect(response.ok).toBe(true);
      // The text groups what the rows must not, so the rows are tested against grouped styles.
      expect(response.output).toMatch(/\d,\d{3}/);
      const amounts = amountsIn(response.rows);
      for (const { quantity } of amounts) {
        expect(quantity).toMatch(plainDecimal);
      }
      if (givesRows) {
        expect(amounts.some(({ quantity }) => /\d{4}/.test(String(quantity)))).toBe(true);
      } else {
        expect(response.rows ?? []).toEqual([]);
      }
    },
  );
});
