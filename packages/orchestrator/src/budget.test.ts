import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { BudgetRequest, JournalInput } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

/*
 * The budget report through the orchestrator: the request's fields become the report's words,
 * the answer carries its text and its rows, and the orchestrator's clock is never read for it.
 */

const source = [
  "~ monthly",
  "    Expenses:Food          USD 400.00",
  "    Assets:Bank:Checking",
  "",
  "2024-01-05 Grocer",
  "    Expenses:Food          USD 150.00",
  "    Assets:Bank:Checking",
  "",
  "2024-02-20 Cinema",
  "    Expenses:Fun           USD 30.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const journals: readonly [JournalInput] = [{ name: "main", source }];

function orchestratorWithClock(now: () => Date = () => new Date("2030-06-15T00:00:00Z")) {
  return createOrchestrator({ store: createMemoryStore({}), config: builtinConfig, now });
}

const usd = (quantity: string) => [{ commodity: "USD", quantity }];

const ask = (request: Omit<BudgetRequest, "journals">) =>
  orchestratorWithClock().budget({ journals, ...request });

describe("budget", () => {
  it("answers the report's text and rows, over the journal's own months", async () => {
    const answer = await ask({ patterns: ["Food"] });
    expect(answer).toMatchObject({ ok: true, command: "budget", diagnostics: [] });
    expect(answer.output).toBe("  USD 150.00   USD 800.00  USD -650.00   19%  Expenses:Food\n");
    expect(answer.rows).toEqual([
      {
        kind: "budget-account",
        account: "Expenses:Food",
        depth: 0,
        begin: "2024-01-01",
        end: "2024-03-01",
        actual: [{ commodity: "USD", quantity: "150.00" }],
        budget: [{ commodity: "USD", quantity: "800.00" }],
        difference: [{ commodity: "USD", quantity: "-650.00" }],
        percent: 19,
      },
      {
        kind: "budget-total",
        begin: "2024-01-01",
        end: "2024-03-01",
        actual: [{ commodity: "USD", quantity: "150.00" }],
        budget: [{ commodity: "USD", quantity: "800.00" }],
        difference: [{ commodity: "USD", quantity: "-650.00" }],
        percent: 19,
      },
    ]);
  });

  it("never reads the clock, so the report stops at the last transaction without now", async () => {
    let read = false;
    const orchestrator = orchestratorWithClock(() => {
      read = true;
      return new Date("2030-06-15T00:00:00Z");
    });
    await orchestrator.budget({ journals });
    expect(read).toBe(false);
  });

  it("extends the report to now when it is given", async () => {
    const { rows } = await ask({ now: "2024-04-10", patterns: ["Food"] });
    expect(rows?.at(-1)).toMatchObject({ end: "2024-05-01", budget: [{ quantity: "1600.00" }] });
  });

  it("reads the period, the interval, the depth and flat as the report's words", async () => {
    const monthly = await ask({ interval: "monthly", period: "from 2024-01 to 2024-03" });
    expect(monthly.rows?.filter((row) => row.kind === "budget-total")).toHaveLength(2);
    const deep = await ask({ begin: "2024-01", end: "2024-02", depth: 1 });
    expect(deep.rows?.map((row) => row.account)).toEqual(["Assets", "Expenses", undefined]);
    const flat = await ask({ flat: true });
    expect(flat.rows?.map((row) => row.account)).toEqual([
      "Assets:Bank:Checking",
      "Expenses:Food",
      undefined,
    ]);
  });

  it.each([
    ["hide", ["Expenses:Food"]],
    ["add", ["Expenses", "Expenses:Food", "Expenses:Fun"]],
    ["only", ["Expenses:Fun"]],
  ] as const)("shows unbudgeted accounts as %j asks", async (unbudgeted, accounts) => {
    const { rows } = await ask({ unbudgeted, patterns: ["Expenses"] });
    expect(rows?.filter((row) => row.kind === "budget-account").map((row) => row.account)).toEqual(
      accounts,
    );
  });

  it.each(["add", "only"] as const)(
    "shows every account against a budget of 0 when the journal has no budget and unbudgeted is %j",
    async (unbudgeted) => {
      const unplanned = source.slice(source.indexOf("2024-01-05"));
      const answer = await orchestratorWithClock().budget({
        journals: [{ name: "main", source: unplanned }],
        unbudgeted,
        patterns: ["Expenses"],
      });
      expect(answer).toMatchObject({ ok: true, diagnostics: [] });
      expect(
        answer.rows?.map((row) => [row.kind, row.account, row.actual, row.budget, row.percent]),
      ).toEqual([
        ["budget-account", "Expenses", usd("180.00"), [], null],
        ["budget-account", "Expenses:Food", usd("150.00"), [], null],
        ["budget-account", "Expenses:Fun", usd("30.00"), [], null],
        ["budget-total", undefined, usd("180.00"), [], null],
      ]);
    },
  );

  it.each(["add", "only"] as const)(
    "never counts an account below a budgeted one as unbudgeted, whatever the patterns, when unbudgeted is %j",
    async (unbudgeted) => {
      const nested = source.replace(
        "Expenses:Food          USD 150.00",
        "Expenses:Food:Fruit    USD 150.00",
      );
      const answer = await orchestratorWithClock().budget({
        journals: [{ name: "main", source: nested }],
        unbudgeted,
        patterns: ["Fruit", "Fun"],
      });
      expect(answer).toMatchObject({
        ok: true,
        output: "   USD 30.00            0    USD 30.00        Expenses:Fun\n",
      });
      expect(answer.rows?.map((row) => row.account)).toEqual(["Expenses:Fun", undefined]);
    },
  );

  it("answers no rows for a journal with no budget when unbudgeted is hide", async () => {
    const unplanned = source.slice(source.indexOf("2024-01-05"));
    const answer = await orchestratorWithClock().budget({
      journals: [{ name: "main", source: unplanned }],
    });
    expect(answer).toMatchObject({ ok: true, output: "", rows: [] });
  });

  it("answers a report past its row cap as request/answer-too-long, before building it", async () => {
    const answer = await ask({ interval: "daily", period: "from 1400-01-01 to 9999-01-01" });
    expect(answer.ok).toBe(false);
    expect(requestIssuesOf(answer.diagnostics)).toHaveLength(1);
    expect(requestIssuesOf(answer.diagnostics)[0]).toMatchObject({
      code: "request/answer-too-long",
      subject: "budget",
    });
    expect(requestIssuesOf(answer.diagnostics)[0]?.message).toContain(
      "Ask for fewer rows, with account patterns, a shorter period or a longer interval.",
    );
    expect(requestIssuesOf(answer.diagnostics)[0]?.message).not.toContain("payee");
  });

  it("answers a daily budget over ten accounts and a thousand years before running out of memory", async () => {
    const items = Array.from({ length: 10 }, (_, index) => `    Expenses:Item${index}  USD 1`);
    const wide = [
      "~ daily",
      ...items,
      "    Assets:Bank:Checking",
      "",
      "2000-01-01 Shop",
      "    Expenses:Item0  USD 5",
      "    Assets:Bank:Checking",
      "",
      "3000-01-01 Shop",
      "    Expenses:Item0  USD 5",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const started = Date.now();
    const answer = await orchestratorWithClock().budget({
      journals: [{ name: "main", source: wide }],
      interval: "daily",
    });
    expect(requestIssuesOf(answer.diagnostics).map((issue) => issue.code)).toEqual([
      "request/answer-too-long",
    ]);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it.each([
    [{ market: false }],
    [{ basis: false }],
    [{ exchange: "" }],
    [{ sort: "" }],
    [{ payees: [] }],
    [{ flat: false, depth: 1 }],
  ])("reads %j as a field left at its default", async (fields) => {
    const plain = await ask({ patterns: ["Food"], depth: 1 });
    const answer = await ask({ patterns: ["Food"], depth: 1, ...fields } as Omit<
      BudgetRequest,
      "journals"
    >);
    expect(answer).toMatchObject({ ok: true, diagnostics: [] });
    expect(answer.output).toBe(plain.output);
  });

  const circular: Record<string, unknown> = {};
  circular["self"] = circular;

  it.each([[1n], [Symbol("hide")], [circular], [true], [null], [["hide"]]])(
    "refuses an unbudgeted of %s, which is not text, as request/invalid",
    async (unbudgeted) => {
      const answer = await orchestratorWithClock().budget({
        journals,
        unbudgeted,
      } as unknown as BudgetRequest);
      expect(answer.ok).toBe(false);
      expect(requestIssuesOf(answer.diagnostics)).toEqual([
        expect.objectContaining({
          code: "request/invalid",
          subject: "budget",
          message: "The unbudgeted must be hide, add or only.",
        }),
      ]);
    },
  );

  it.each([
    [{ unbudgeted: "all" }, 'The unbudgeted must be hide, add or only, not "all".'],
    [{ flat: true, depth: 1 }, "takes flat or depth, not both"],
    [{ interval: "hourly" }, '"hourly" is not an interval'],
    [{ sort: "total" }, "does not sort its accounts, so it takes no sort"],
    [{ sort: "-amount" }, "does not sort its accounts, so it takes no sort"],
    [{ payees: ["Grocer"] }, "takes no payees"],
    [{ payees: [""] }, "takes no payees"],
    [{ market: true, now: "2024-03-01" }, "takes no market"],
    [{ exchange: "EUR" }, "takes no exchange"],
    [{ basis: true }, "takes no basis"],
  ])("refuses %j as request/invalid", async (fields, message) => {
    const answer = await orchestratorWithClock().budget({ journals, ...fields } as BudgetRequest);
    expect(answer.ok).toBe(false);
    expect(requestIssuesOf(answer.diagnostics)).toHaveLength(1);
    expect(requestIssuesOf(answer.diagnostics)[0]).toMatchObject({
      code: "request/invalid",
      subject: "budget",
    });
    expect(requestIssuesOf(answer.diagnostics)[0]?.message).toContain(message);
    // A program sends fields, so a refusal names them and no command-line option.
    expect(requestIssuesOf(answer.diagnostics)[0]?.message).not.toMatch(/"-|--/u);
  });

  // The balance and register name the option in this refusal too, which a later change fixes for all three.
  it("refuses a now that is not a date as request/invalid", async () => {
    const answer = await ask({ now: "2024-02-30" });
    expect(answer.ok).toBe(false);
    expect(requestIssuesOf(answer.diagnostics)).toHaveLength(1);
    expect(requestIssuesOf(answer.diagnostics)[0]).toMatchObject({
      code: "request/invalid",
      subject: "budget",
    });
    expect(requestIssuesOf(answer.diagnostics)[0]?.message).toContain('"--now"');
  });
});
