import { definePlugin } from "@ledgerlib/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { JournalInput } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

const transactions = Array.from({ length: 12 }, (_, index) => {
  const day = String(index + 1).padStart(2, "0");
  const account = index % 3 === 0 ? "Expenses:Transport" : "Expenses:Food";
  return `2024-03-${day} Example Payee ${String(index)}\n    ${account}  USD ${String(index + 1)}.00\n    Assets:Bank:Checking\n`;
}).join("\n");

/** The most rows a page may hold, as the request type and the pages say. */
const maxPageRows = 10_000;

const household: readonly [JournalInput] = [{ name: "household", address: "household.journal" }];

function orchestrator() {
  return createOrchestrator({
    store: createMemoryStore({ "household.journal": transactions }),
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
  });
}

describe("a page of the transactions listing", () => {
  it("gives the page's rows and text, and the row count of the whole listing", async () => {
    const reader = orchestrator();
    const whole = await reader.transactions({ journals: household });
    const page = await reader.transactions({ journals: household, offset: 4, limit: 3 });
    expect(page).toMatchObject({ ok: true, command: "transactions", rowCount: 12 });
    expect(page.rows).toEqual(whole.rows?.slice(4, 7));
    expect(page.output).toBe(whole.output?.split("\n").slice(4, 7).join("\n") + "\n");
  });

  it("gives no row count when no page is asked for, as before", async () => {
    expect(await orchestrator().transactions({ journals: household })).not.toHaveProperty(
      "rowCount",
    );
  });

  it("gives the last rows for a negative offset", async () => {
    const reader = orchestrator();
    const whole = await reader.transactions({ journals: household });
    const page = await reader.transactions({ journals: household, offset: -2 });
    expect(page.rows).toEqual(whole.rows?.slice(10));
  });

  it("answers a limit of 0 with the row count alone", async () => {
    const page = await orchestrator().transactions({ journals: household, limit: 0 });
    expect(page).toMatchObject({ ok: true, output: "", rows: [], rowCount: 12 });
  });
});

describe("a page of print", () => {
  it("pages the transactions the patterns select, and counts them", async () => {
    const reader = orchestrator();
    const whole = await reader.print({ journals: household, patterns: ["Food"] });
    const first = await reader.print({ journals: household, patterns: ["Food"], limit: 5 });
    const rest = await reader.print({ journals: household, patterns: ["Food"], offset: 5 });
    expect(first.rowCount).toBe(8);
    expect(rest.rowCount).toBe(8);
    expect([...(first.rows ?? []), ...(rest.rows ?? [])]).toEqual(whole.rows);
    expect(`${first.output ?? ""}${rest.output ?? ""}`).toBe(whole.output);
  });
});

describe("a page the orchestrator refuses", () => {
  it("takes a limit of exactly the cap", async () => {
    const page = await orchestrator().transactions({ journals: household, limit: maxPageRows });
    expect(page).toMatchObject({ ok: true, rowCount: 12 });
    expect(page.rows).toHaveLength(12);
  });

  it("answers a limit past the cap as request/answer-too-long", async () => {
    const page = await orchestrator().transactions({ journals: household, limit: maxPageRows + 1 });
    expect(page).toMatchObject({
      ok: false,
      diagnostics: [{ code: "request/answer-too-long", subject: "transactions" }],
    });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain("Ask for a smaller limit");
  });

  it("answers an offset that is not a whole number as request/invalid", async () => {
    const page = await orchestrator().print({ journals: household, offset: 1.5 });
    expect(page).toMatchObject({ ok: false, diagnostics: [{ code: "request/invalid" }] });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain(
      "The offset must be a whole number",
    );
  });

  it("answers a negative limit as request/invalid", async () => {
    const page = await orchestrator().transactions({ journals: household, limit: -1 });
    expect(page).toMatchObject({ ok: false, diagnostics: [{ code: "request/invalid" }] });
  });

  it("answers an offset sent as text as request/invalid, before reading a journal", async () => {
    const sent: unknown = { journals: household, offset: "4" };
    const page = await orchestrator().transactions(sent as { journals: typeof household });
    expect(page).toMatchObject({ ok: false, diagnostics: [{ code: "request/invalid" }] });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toBe("The offset must be a number.");
  });

  it.each(["validate", "balance", "budget", "instruments"] as const)(
    "refuses a page on %s, which gives its rows whole",
    async (command) => {
      const sent: unknown = { journals: household, offset: 0, limit: 10 };
      const answer = await orchestrator()[command](sent as { journals: typeof household });
      expect(answer).toMatchObject({ ok: false, diagnostics: [{ code: "request/invalid" }] });
      expect(requestIssuesOf(answer.diagnostics)[0]?.message).toContain("takes no offset or limit");
    },
  );
});

// An engine without Intl, such as QuickJS, ignores the locale and prints the digits alone.
function withoutLocales(): void {
  vi.spyOn(Number.prototype, "toLocaleString").mockImplementation(function (this: number) {
    return String(this.valueOf());
  });
}

describe("a page refused on a host whose numbers have no locale", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("groups the cap and the limit asked for in thousands all the same", async () => {
    withoutLocales();
    const page = await orchestrator().transactions({ journals: household, limit: 1_234_567 });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toBe(
      "A page holds at most 10,000 rows, and this asks for 1,234,567. Ask for a smaller limit, and for the rows after it with a later offset.",
    );
  });

  it("puts no comma before a limit whose digits come in whole threes", async () => {
    withoutLocales();
    const page = await orchestrator().transactions({ journals: household, limit: 100_000 });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain("this asks for 100,000.");
  });

  it("groups the cap in thousands when it refuses a limit that is not a whole number", async () => {
    withoutLocales();
    const page = await orchestrator().transactions({ journals: household, limit: -1 });
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toBe(
      "The limit must be a whole number from 0 to 10,000, not -1.",
    );
  });
});

describe("a page checked before any journal is read", () => {
  const unbalanced =
    "2024-03-01 Example Grocer\n    Expenses:Food  USD 20.00\n    Assets:Bank:Checking  USD -10.00\n";

  function counting() {
    const store = createMemoryStore({ "household.journal": unbalanced });
    let reads = 0;
    const reader = createOrchestrator({
      store: {
        ...store,
        read: (address) => {
          reads += 1;
          return store.read(address);
        },
      },
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
    });
    return { reader, reads: () => reads };
  }

  it("refuses a limit past the cap on a journal with errors as too long, reading nothing", async () => {
    const { reader, reads } = counting();
    const page = await reader.transactions({ journals: household, limit: maxPageRows + 1 });
    expect(requestIssuesOf(page.diagnostics).map(({ code }) => code)).toEqual([
      "request/answer-too-long",
    ]);
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain("Ask for a smaller limit");
    expect(reads()).toBe(0);
  });

  it.each([
    [{ offset: 1.5 }, "The offset must be a whole number"],
    [{ offset: 2 ** 53 }, "The offset must be a whole number"],
    [{ limit: -1 }, "The limit must be a whole number from 0"],
    [{ limit: 0.5 }, "The limit must be a whole number from 0"],
  ])(
    "refuses %o on a journal with errors as request/invalid, reading nothing",
    async (sent, message) => {
      const { reader, reads } = counting();
      const page = await reader.print({ journals: household, ...sent });
      expect(requestIssuesOf(page.diagnostics).map(({ code }) => code)).toEqual([
        "request/invalid",
      ]);
      expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain(message);
      expect(reads()).toBe(0);
    },
  );

  it("refuses a page on a command that gives its rows whole, reading nothing", async () => {
    const { reader, reads } = counting();
    const sent: unknown = { journals: household, limit: 5 };
    const answer = await reader.balance(sent as { journals: typeof household });
    expect(requestIssuesOf(answer.diagnostics).map(({ code }) => code)).toEqual([
      "request/invalid",
    ]);
    expect(reads()).toBe(0);
  });

  it("still answers a good page of a journal with errors with journal/has-errors", async () => {
    const { reader, reads } = counting();
    const page = await reader.transactions({ journals: household, limit: 5 });
    expect(requestIssuesOf(page.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
    expect(reads()).toBe(1);
  });
});

describe("a report that does not page", () => {
  it("is refused when a page is asked for, rather than its whole answer claimed as a page", async () => {
    const whole = definePlugin({
      name: "whole-transactions",
      reports: { transactions: () => ({ text: "every row\n", rows: [{ kind: "line" }] }) },
    });
    const reader = createOrchestrator({
      store: createMemoryStore({ "household.journal": transactions }),
      config: {
        source: { kind: "built-in" },
        config: {
          plugins: [...builtinConfig.config.plugins.filter(({ name }) => name !== "uuid"), whole],
        },
      },
      now: () => new Date(2025, 0, 2),
    });
    const page = await reader.transactions({ journals: household, limit: 1 });
    expect(page).toMatchObject({
      ok: false,
      diagnostics: [{ code: "request/invalid", subject: "transactions" }],
    });
    expect(page).not.toHaveProperty("rowCount");
    expect(page).not.toHaveProperty("rows");
    expect(requestIssuesOf(page.diagnostics)[0]?.message).toContain(
      "does not give its rows a page at a time",
    );
    const unpaged = await reader.transactions({ journals: household });
    expect(unpaged).toMatchObject({ ok: true, output: "every row\n" });
  });
});

/** An invented journal of lots bought and sold in two accounts, with a sale whose gain is unknown. */
const holdings = [
  "account Assets:Broker:Fifo",
  "    ; booking: fifo",
  "account Assets:Broker:Lifo",
  "    ; booking: lifo",
  "",
  "2024-01-01 Opening",
  "    Assets:Cash  USD 10,000.00",
  "    Equity:Opening",
  "",
  ...Array.from({ length: 9 }, (_, index) =>
    [
      `2024-02-${String(index + 1).padStart(2, "0")} Example Broker ${String(index)}`,
      `    Assets:Broker:${index % 2 === 0 ? "Fifo" : "Lifo"}  2 ACME {USD ${String(10 + index)}.00}`,
      `    Assets:Cash  USD -${String(2 * (10 + index))}.00`,
      "",
    ].join("\n"),
  ),
  "2024-03-01 Example Sale",
  "    Assets:Broker:Fifo  -3 ACME @ USD 30.00",
  "    Assets:Cash",
  "",
  "2024-03-02 Example Sale",
  "    Assets:Broker:Lifo  -1 ACME",
  "    Equity:Opening  1 ACME",
  "",
].join("\n");

function lotsReader() {
  return createOrchestrator({
    store: createMemoryStore({ "household.journal": holdings }),
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
  });
}

describe("a page of the lots report", () => {
  it("gives the page's rows and text, and the row count, and joins into the whole report", async () => {
    const reader = lotsReader();
    const whole = await reader.lots({ journals: household });
    expect(whole).toMatchObject({ ok: true });
    expect(whole).not.toHaveProperty("rowCount");
    const rows = whole.rows ?? [];
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.at(-1)).toMatchObject({ kind: "realised-gain" });
    const joined: unknown[] = [];
    let text = "";
    for (let offset = 0; offset < rows.length; offset += 4) {
      const page = await reader.lots({ journals: household, offset, limit: 4 });
      expect(page).toMatchObject({ ok: true, rowCount: rows.length });
      joined.push(...(page.rows ?? []));
      text += page.output ?? "";
    }
    expect(joined).toEqual(rows);
    expect(text).toBe(whole.output);
  });

  it("pages the lots of the accounts its patterns match", async () => {
    const reader = lotsReader();
    const whole = await reader.lots({ journals: household, patterns: ["Fifo"] });
    const page = await reader.lots({ journals: household, patterns: ["Fifo"], offset: -2 });
    expect(page.rows).toEqual(whole.rows?.slice(-2));
    expect(page.rowCount).toBe(whole.rows?.length);
  });

  it("refuses a limit past the cap before reading a journal", async () => {
    const page = await lotsReader().lots({ journals: household, limit: maxPageRows + 1 });
    expect(requestIssuesOf(page.diagnostics).map(({ code }) => code)).toEqual([
      "request/answer-too-long",
    ]);
  });
});

describe("a page of the register", () => {
  it("gives the page's rows and text, and the row count, and joins into the whole register", async () => {
    const reader = orchestrator();
    const whole = await reader.register({ journals: household });
    const rows = whole.rows ?? [];
    expect(rows.length).toBeGreaterThan(10);
    const joined: unknown[] = [];
    let text = "";
    for (let offset = 0; offset < rows.length; offset += 4) {
      const page = await reader.register({ journals: household, offset, limit: 4 });
      expect(page).toMatchObject({ ok: true, rowCount: rows.length });
      joined.push(...(page.rows ?? []));
      text += page.output ?? "";
    }
    expect(joined).toEqual(rows);
    expect(text).toBe(whole.output);
  });

  it("gives the latest rows for a negative offset", async () => {
    const reader = orchestrator();
    const whole = await reader.register({ journals: household, patterns: ["Food"] });
    const page = await reader.register({ journals: household, patterns: ["Food"], offset: -3 });
    expect(page.rows).toEqual(whole.rows?.slice(-3));
  });

  it("refuses a limit past the cap before reading a journal", async () => {
    const page = await orchestrator().register({ journals: household, limit: maxPageRows + 1 });
    expect(requestIssuesOf(page.diagnostics).map(({ code }) => code)).toEqual([
      "request/answer-too-long",
    ]);
  });
});

describe("a valued register page, valued at the moment of its own request", () => {
  const priced = [
    "P 2024-02-01 ACME USD 2.00",
    "P 2024-04-01 ACME USD 3.00",
    "",
    ...Array.from({ length: 8 }, (_, index) =>
      [
        `2024-01-${String(index + 1).padStart(2, "0")} Example Broker ${String(index)}`,
        "    Assets:Brokerage  2 ACME @ USD 1.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    ),
  ].join("\n");

  it("answers each page as its whole register is answered at the clock's moment, when the request names none", async () => {
    // The orchestrator supplies the moment of a valuation without one as a report word, so it names the register's index too;
    // a register values each row at its own date, so the pages also agree across moments.
    let moment = new Date(2024, 2, 1, 12, 0, 0);
    const reader = createOrchestrator({
      store: createMemoryStore({ "household.journal": priced }),
      config: builtinConfig,
      now: () => moment,
    });
    const request = { journals: household, market: true } as const;
    const firstWhole = await reader.register(request);
    const firstPage = await reader.register({ ...request, offset: 2, limit: 3 });
    moment = new Date(2024, 4, 1, 12, 0, 0);
    const laterPage = await reader.register({ ...request, offset: 2, limit: 3 });
    const laterWhole = await reader.register(request);
    expect(firstPage.rows).toEqual(firstWhole.rows?.slice(2, 5));
    expect(laterPage.rows).toEqual(laterWhole.rows?.slice(2, 5));
  });
});
