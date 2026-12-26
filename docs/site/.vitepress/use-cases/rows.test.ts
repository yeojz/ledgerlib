import { describe, expect, it } from "vitest";
import {
  layoutIssues,
  outputLayout,
  unlitReads,
  reportRows,
  rowLines,
  type ReportRow,
  type SelectedTransaction,
} from "./rows.ts";

const usd = { commodity: "USD", quantity: "1" };
const eur = { commodity: "EUR", quantity: "1" };
const range = (from: number, to: number) => ({ file: "a.journal", from, to });

const selected: readonly SelectedTransaction[] = [
  {
    date: "2024-01-05",
    payee: "Grocer",
    accounts: ["Expenses:Food", "Assets:Bank"],
    range: range(5, 7),
  },
  {
    date: "2024-01-07",
    payee: "Market",
    accounts: ["Expenses:Food", "Expenses:Fun", "Assets:Bank"],
    range: range(9, 12),
  },
  {
    date: "2024-02-03",
    payee: "Grocer",
    accounts: ["Expenses:Food", "Assets:Bank"],
    range: range(14, 16),
  },
];
const runLines = [range(5, 7), range(9, 12), range(14, 16)];

describe("outputLayout", () => {
  it("gives each row its span of shown lines, and marks the rule and the total as decoration", () => {
    const rows: readonly ReportRow[] = [
      { kind: "account", account: "Assets:Bank", amounts: [eur, usd] },
      { kind: "account", account: "Expenses", amounts: [usd] },
      { kind: "grand-total", amounts: [] },
    ];
    expect(outputLayout(["a", "b", "c", "----", "0"], rows)).toEqual({
      spans: [{ from: 1, to: 2 }, { from: 3, to: 3 }, null],
      decoration: [4, 5],
    });
  });

  it("gives each printed transaction its block, and marks the blank lines between them", () => {
    const rows: readonly ReportRow[] = [
      { kind: "printed-transaction" },
      { kind: "printed-transaction" },
    ];
    expect(
      outputLayout(
        ["2024-01-05 * A", "    X  1 USD", "    Y", "", "2024-01-06 * B", "    X"],
        rows,
      ),
    ).toEqual({
      spans: [
        { from: 1, to: 3 },
        { from: 5, to: 6 },
      ],
      decoration: [4],
    });
  });

  it("lays out a report of printed transactions only as blocks", () => {
    const mixed: readonly ReportRow[] = [
      { kind: "account", amounts: [usd] },
      { kind: "printed-transaction" },
    ];
    expect(() => outputLayout(["a", "", "b"], mixed)).toThrow(/lay out/);
  });

  it("refuses output that does not lay out as its rows", () => {
    expect(() => outputLayout(["a", "b"], [{ kind: "account", amounts: [usd] }])).toThrow(
      /lay out/,
    );
    expect(() =>
      outputLayout(
        ["2024-01-05 * A"],
        [{ kind: "printed-transaction" }, { kind: "printed-transaction" }],
      ),
    ).toThrow(/lay out/);
  });
});

describe("rowLines", () => {
  it("lights a balance row's transactions that post to its account or one under it", () => {
    expect(rowLines({ kind: "account", account: "Expenses" }, 0, selected, [])).toEqual({
      lines: [range(5, 7), range(9, 12), range(14, 16)],
    });
    expect(rowLines({ kind: "account", account: "Expenses:Fun" }, 0, selected, [])).toEqual({
      lines: [range(9, 12)],
    });
    expect(rowLines({ kind: "account", account: "Expenses:Fu" }, 0, selected, [])).toEqual({
      fallback: "no posting to Expenses:Fu counts toward this row",
    });
  });

  it("lights a register row's one transaction of its date, payee and account, or falls back", () => {
    const row = { kind: "posting", date: "2024-01-07", payee: "Market", account: "Expenses:Fun" };
    expect(rowLines(row, 0, selected, [])).toEqual({ lines: [range(9, 12)] });
    const twice = [...selected, { ...selected[1]!, range: range(20, 23) }];
    expect(rowLines(row, 0, twice, [])).toEqual({
      fallback: "2 selected transactions match 2024-01-07 Market Expenses:Fun",
    });
    expect(rowLines({ ...row, date: "2024-01-05", payee: "Grocer" }, 0, selected, [])).toEqual({
      fallback: "0 selected transactions match 2024-01-05 Grocer Expenses:Fun",
    });
    expect(rowLines({ ...row, date: "2024-01-08" }, 0, selected, [])).toEqual({
      fallback: "0 selected transactions match 2024-01-08 Market Expenses:Fun",
    });
  });

  it("lights a period row's transactions in its period that post to its account", () => {
    const row = {
      kind: "period",
      begin: "2024-01-01",
      end: "2024-02-01",
      account: "Expenses:Food",
    };
    expect(rowLines(row, 0, selected, [])).toEqual({ lines: [range(5, 7), range(9, 12)] });
    expect(rowLines({ ...row, begin: "2024-02-01", end: "2024-03-01" }, 0, selected, [])).toEqual({
      lines: [range(14, 16)],
    });
    expect(rowLines({ ...row, begin: "2024-01-06", end: "2024-02-03" }, 0, selected, [])).toEqual({
      lines: [range(9, 12)],
    });
  });

  it("lights a period row's transactions of its own account only, not one under it", () => {
    const snacks = [
      ...selected,
      {
        date: "2024-01-09",
        payee: "Kiosk",
        accounts: ["Expenses:Food:Snacks", "Assets:Bank"],
        range: range(18, 20),
      },
    ];
    const row = {
      kind: "period",
      begin: "2024-01-01",
      end: "2024-02-01",
      account: "Expenses:Food",
    };
    expect(rowLines(row, 0, snacks, [])).toEqual({ lines: [range(5, 7), range(9, 12)] });
    expect(rowLines({ ...row, account: "Expenses:Food:Snacks" }, 0, snacks, [])).toEqual({
      lines: [range(18, 20)],
    });
  });

  it("lights a budget row's transactions only through a posting to a budgeted account", () => {
    const periodic = [
      { accounts: ["Expenses:Food", "Expenses:Rent", "Assets:Bank"], range: range(1, 4) },
    ];
    const fun = [
      ...selected,
      {
        date: "2024-01-20",
        payee: "Cinema",
        accounts: ["Expenses:Fun", "Assets:Bank"],
        range: range(18, 20),
      },
    ];
    const row = {
      kind: "budget-account",
      begin: "2024-01-01",
      end: "2024-02-01",
      account: "Expenses",
    };
    expect(rowLines(row, 0, fun, periodic)).toEqual({
      lines: [range(1, 4), range(5, 7), range(9, 12)],
    });
    const bank = { ...row, account: "Assets:Bank" };
    expect(rowLines(bank, 0, fun, periodic)).toEqual({
      lines: [range(1, 4), range(5, 7), range(9, 12), range(18, 20)],
    });
  });

  it("lights a budget row's transactions in its period and the periodic entries that budget its account", () => {
    const periodic = [
      { accounts: ["Expenses:Food", "Assets:Bank"], range: range(1, 3) },
      { accounts: ["Expenses:Rent", "Assets:Bank"], range: range(24, 26) },
    ];
    const row = {
      kind: "budget-account",
      begin: "2024-01-01",
      end: "2024-02-01",
      account: "Expenses:Food",
    };
    expect(rowLines(row, 0, selected, periodic)).toEqual({
      lines: [range(1, 3), range(5, 7), range(9, 12)],
    });
    const rent = { ...row, account: "Expenses:Rent" };
    expect(rowLines(rent, 0, selected, periodic)).toEqual({ lines: [range(24, 26)] });
    const later = [{ accounts: ["Expenses:Food"], range: range(30, 31) }];
    expect(rowLines(row, 0, selected, later)).toEqual({
      lines: [range(5, 7), range(9, 12), range(30, 31)],
    });
    const earlier = selected.toReversed();
    expect(rowLines(row, 0, earlier, later)).toEqual({
      lines: [range(5, 7), range(9, 12), range(30, 31)],
    });
  });

  it("lights a printed transaction's own entry, the one in its place", () => {
    const row = { kind: "printed-transaction", date: "2024-01-07", payee: "Market" };
    expect(rowLines(row, 1, selected, [])).toEqual({ lines: [range(9, 12)] });
    expect(rowLines(row, 0, selected, [])).toEqual({
      fallback: "the transaction in its place is 2024-01-05 Grocer",
    });
    expect(rowLines({ ...row, payee: "Grocer" }, 1, selected, [])).toEqual({
      fallback: "the transaction in its place is 2024-01-07 Market",
    });
    expect(rowLines({ ...row, date: "2024-01-05" }, 1, selected, [])).toEqual({
      fallback: "the transaction in its place is 2024-01-07 Market",
    });
    expect(rowLines(row, 3, selected, [])).toEqual({
      fallback: "the transaction in its place is missing",
    });
  });

  it("refuses a row of a kind it does not know", () => {
    expect(() => rowLines({ kind: "lot" }, 0, selected, [])).toThrow(/lot/);
  });
});

describe("reportRows", () => {
  it("gives each row its output span and lines, a fallback the whole run's lines, and the decoration", () => {
    const rows: readonly ReportRow[] = [
      { kind: "account", account: "Expenses:Fun", amounts: [usd] },
      { kind: "account", account: "Income", amounts: [usd] },
      { kind: "grand-total", amounts: [usd] },
    ];
    expect(reportRows(["a", "b", "----", "c"], rows, selected, [], runLines)).toEqual({
      rows: [
        { output: { from: 1, to: 1 }, lines: [range(9, 12)] },
        {
          output: { from: 2, to: 2 },
          lines: runLines,
          fallback: "no posting to Income counts toward this row",
        },
      ],
      decoration: [3, 4],
    });
  });
});

describe("layoutIssues", () => {
  const run = {
    status: 0,
    stdout: ["a", "b", "----", "c", ""],
    stderr: [],
    lines: runLines,
    rows: [
      { output: { from: 1, to: 1 }, lines: [range(5, 7)] },
      { output: { from: 2, to: 2 }, lines: [range(9, 12)] },
    ],
    decoration: [3, 4],
  };

  it("finds nothing wrong when each shown line is one row's or decoration", () => {
    expect(layoutIssues(run)).toEqual([]);
  });

  it("names a shown line no row prints and that is not decoration, and one claimed twice", () => {
    expect(layoutIssues({ ...run, decoration: [3] })).toEqual([
      "line 4 is neither a row's nor decoration",
    ]);
    expect(layoutIssues({ ...run, decoration: [2, 3, 4] })).toEqual(["line 2 is claimed 2 times"]);
    expect(layoutIssues({ ...run, decoration: [3, 4, 5] })).toEqual([
      "line 5 is past the shown output",
    ]);
  });

  it("names a row that lights a line its run did not read", () => {
    const outside = { ...run, rows: [{ output: { from: 1, to: 2 }, lines: [range(30, 31)] }] };
    expect(layoutIssues(outside)).toEqual([
      "the row at line 1 lights a.journal lines 30 to 31, which the run did not read",
    ]);
  });

  it("names a row that lights the same lines of another journal", () => {
    const elsewhere = {
      ...run,
      rows: [{ output: { from: 1, to: 2 }, lines: [{ file: "b.journal", from: 5, to: 7 }] }],
    };
    expect(layoutIssues(elsewhere)).toEqual([
      "the row at line 1 lights b.journal lines 5 to 7, which the run did not read",
    ]);
  });

  it("refuses a run that printed but records no rows", () => {
    const { rows: _rows, decoration: _decoration, ...bare } = run;
    expect(layoutIssues(bare)).toEqual([
      "line 1 is neither a row's nor decoration",
      "line 2 is neither a row's nor decoration",
      "line 3 is neither a row's nor decoration",
      "line 4 is neither a row's nor decoration",
    ]);
  });

  it("requires a failing run to have no rows and no decoration", () => {
    const failing = { ...run, status: 1, stdout: [], stderr: ["x.journal:1:1: error: x", ""] };
    expect(layoutIssues({ ...failing, rows: [], decoration: [] })).toEqual([]);
    expect(layoutIssues(failing)).toEqual(["a failing run has no rows"]);
  });
});

describe("unlitReads", () => {
  const read = [range(5, 7), range(9, 12)];
  const run = (
    command: string,
    rows: readonly { readonly lines: readonly ReturnType<typeof range>[] }[],
  ) => ({
    command,
    status: 0,
    lines: read,
    rows: rows.map((row, index) => ({
      output: { from: index + 1, to: index + 1 },
      lines: row.lines,
    })),
  });

  it("names the lines a register by posting or a print run read that no row lights", () => {
    expect(
      unlitReads(
        run("ledgerlib register a.journal", [{ lines: [range(5, 7)] }, { lines: [range(9, 12)] }]),
      ),
    ).toEqual([]);
    expect(unlitReads(run("ledgerlib register a.journal", [{ lines: [range(5, 7)] }]))).toEqual([
      range(9, 12),
    ]);
    expect(unlitReads(run("ledgerlib print a.journal", [{ lines: [range(9, 12)] }]))).toEqual([
      range(5, 7),
    ]);
  });

  it("holds no balance, budget or register by period to it, since each may leave out a row that comes to zero", () => {
    for (const command of [
      "ledgerlib balance a.journal",
      "ledgerlib budget a.journal",
      "ledgerlib register -M a.journal",
      "ledgerlib register --weekly a.journal",
    ]) {
      expect(unlitReads(run(command, [{ lines: [range(5, 7)] }])), command).toEqual([]);
    }
    expect(unlitReads({ ...run("ledgerlib print a.journal", []), status: 1 })).toEqual([]);
  });
});
