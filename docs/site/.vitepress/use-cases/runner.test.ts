import { describe, expect, it } from "vitest";
import {
  checkClock,
  checkRowsReadable,
  diagnosticRanges,
  entryRange,
  periodicEntries,
  periodicRanges,
  selectionArgv,
  sortedRanges,
} from "./runner.ts";

const journal = [
  "account Assets:Bank:Checking",
  "",
  "~ monthly",
  "    Expenses:Food    $400.00",
  "    Assets:Bank:Checking",
  "",
  "2024-01-05 * Grocery store",
  "    ; note: weekly",
  "    Expenses:Food    $50.00",
  "    Assets:Bank:Checking",
  "2024-01-06 * Landlord",
  "    Expenses:Rent    $1,000.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

describe("checkRowsReadable", () => {
  it("refuses a budget with --add-budget or --unbudgeted, whose rows the explorer cannot yet read", () => {
    for (const flag of ["--add-budget", "--unbudgeted"]) {
      expect(() => checkRowsReadable(["budget", flag, "a.journal"]), flag).toThrow(
        new RegExp(`${flag}.*leave it out`),
      );
    }
  });

  it("lets a budget by itself or by period, and another command with those words as patterns, run", () => {
    expect(() => checkRowsReadable(["budget", "-p", "2024-01", "a.journal"])).not.toThrow();
    expect(() => checkRowsReadable(["budget", "-M", "a.journal"])).not.toThrow();
    expect(() => checkRowsReadable(["budget", "a.journal", "--", "--unbudgeted"])).not.toThrow();
    expect(() => checkRowsReadable(["balance", "--flat", "a.journal"])).not.toThrow();
  });
});

describe("checkClock", () => {
  it("refuses a valued report or an instruments report without --now, rather than adding one", () => {
    for (const argv of [
      ["balance", "-V", "a.journal"],
      ["register", "--market", "a.journal"],
      ["balance", "-X", "USD", "a.journal"],
      ["balance", "--exchange", "USD", "a.journal"],
      ["instruments", "a.journal"],
    ]) {
      expect(() => checkClock(argv)).toThrow(/--now/);
    }
    expect(() => checkClock(["balance", "-V", "--now", "2024-03-01", "a.journal"])).not.toThrow();
    expect(() => checkClock(["budget", "-M", "a.journal"])).not.toThrow();
  });
});

describe("selectionArgv", () => {
  it("keeps the journals, patterns, payees and dates a report selects by, for print", () => {
    expect(
      selectionArgv([
        "budget",
        "-M",
        "--add-budget",
        "-p",
        "from 2024-01 to 2024-04",
        "--depth",
        "2",
        "b.journal",
        "^Expenses",
        "and",
        "@Grocer",
      ]),
    ).toEqual([
      "print",
      "--json",
      "-p",
      "from 2024-01 to 2024-04",
      "b.journal",
      "^Expenses",
      "and",
      "@Grocer",
    ]);
    expect(
      selectionArgv(["balance", "-V", "--now", "2024-03-01", "-b", "2024-01", "a.journal"]),
    ).toEqual(["print", "--json", "-b", "2024-01", "a.journal"]);
  });

  it("refuses a word it does not know, so a new flag is mapped before it is used", () => {
    expect(() => selectionArgv(["balance", "--colour", "a.journal"])).toThrow(/--colour/);
  });
});

describe("entryRange", () => {
  it("runs from an entry's first line to its last indented line", () => {
    expect(entryRange(journal, "a.journal", 7)).toEqual({ file: "a.journal", from: 7, to: 10 });
    expect(entryRange(journal, "a.journal", 11)).toEqual({ file: "a.journal", from: 11, to: 13 });
    expect(entryRange(journal, "a.journal", 9)).toEqual({ file: "a.journal", from: 7, to: 10 });
  });
});

describe("periodicRanges", () => {
  it("finds every periodic transaction", () => {
    expect(periodicRanges(journal, "a.journal")).toEqual([{ file: "a.journal", from: 3, to: 5 }]);
  });
});

describe("diagnosticRanges", () => {
  it("finds the entry each diagnostic names", () => {
    const stderr =
      "a.journal:9:5: error: The account is used but never declared. [accounts/undeclared-account]\n" +
      "a.journal:12:5: warning: Something else [x/y]\n";
    expect(diagnosticRanges(stderr, { "a.journal": journal })).toEqual([
      { file: "a.journal", from: 7, to: 10 },
      { file: "a.journal", from: 11, to: 13 },
    ]);
  });
});

describe("checkClock after --", () => {
  it("reads flags only before --, where the words after it are patterns", () => {
    expect(() => checkClock(["balance", "-V", "accounts.journal", "--", "--now"])).toThrow(/--now/);
    expect(() => checkClock(["balance", "accounts.journal", "--", "-V"])).not.toThrow();
  });
});

const oneLine = (file: string, from: number) => ({ file, from, to: from });

describe("sortedRanges", () => {
  it("keeps each range once, by file in code-unit order and then by first line", () => {
    const range = oneLine;
    expect(
      sortedRanges([
        range("a.journal", 9),
        range("B.journal", 4),
        range("a.journal", 2),
        range("a.journal", 9),
      ]),
    ).toEqual([range("B.journal", 4), range("a.journal", 2), range("a.journal", 9)]);
  });
});

describe("periodicEntries", () => {
  it("reads each periodic entry's span and the accounts of its postings", () => {
    const text = [
      "~ monthly",
      "    ; a note",
      "    Expenses:Food    300.00 USD",
      "    Expenses:Eating out\t50.00 USD",
      "    Assets:Bank",
      "",
      "2024-01-05 * Grocer",
      "    Expenses:Food  1 USD",
      "    Assets:Bank",
      "",
    ].join("\n");
    expect(periodicEntries(text, "a.journal")).toEqual([
      {
        accounts: ["Expenses:Food", "Expenses:Eating out", "Assets:Bank"],
        range: { file: "a.journal", from: 1, to: 5 },
      },
    ]);
  });
});
