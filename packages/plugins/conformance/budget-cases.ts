import { join } from "node:path";
import { runCommand } from "../../core/conformance/ledger-runner.js";

/** The budget fixtures, which the plugin's and the command-line tool's comparisons with ledger share. */
export const budgetFixtures = join(import.meta.dirname, "fixtures/budget");

/** The day after each fixture's last transaction, which ledger's budget reads as `--now` in place of today. */
const lastDays: Readonly<Record<string, string>> = {
  "plan.journal": "2024-03-15",
  "anchored.journal": "2024-03-30",
  "parent.journal": "2024-01-05",
  "halves.journal": "2024-04-05",
  "bounded.journal": "2024-05-05",
  "nested.journal": "2024-03-01",
  "nested-dining-first.journal": "2024-03-01",
  "spans.journal": "2024-04-25",
  "unplanned.journal": "2024-02-05",
  "nested-fruit.journal": "2024-02-20",
  "parent-first.journal": "2024-02-05",
};

/**
 * Each case's words, given to `ledgerlib budget` and to `ledger budget`. Without a period ledger runs to today, so it
 * is given `--now` at the fixture's last transaction, which is where ledgerlib's report ends unless it is given one.
 */
export const cases: readonly { readonly fixture: string; readonly words: readonly string[] }[] = [
  ...[
    "plan.journal",
    "anchored.journal",
    "parent.journal",
    "halves.journal",
    "bounded.journal",
  ].flatMap((fixture) => [
    { fixture, words: [] },
    { fixture, words: ["--flat"] },
    { fixture, words: ["--depth", "1"] },
    { fixture, words: ["--add-budget"] },
    { fixture, words: ["--unbudgeted"] },
  ]),
  ...[
    ["plan.journal", "2024-01"],
    ["plan.journal", "2024-02"],
    ["plan.journal", "2024-03"],
    ["anchored.journal", "2024-01"],
    ["halves.journal", "2024-01"],
    ["halves.journal", "2024-02"],
    ["halves.journal", "2024-03"],
    ["halves.journal", "2024-04"],
    ["bounded.journal", "2024-02"],
    ["bounded.journal", "2024-05"],
  ].map(([fixture = "", period = ""]) => ({ fixture, words: ["-p", period] })),
  { fixture: "plan.journal", words: ["-p", "2024"] },
  { fixture: "plan.journal", words: ["-b", "2024-02-15", "-e", "2024-03-15"] },
  { fixture: "plan.journal", words: ["-e", "2024-02-01", "--now", "2024-01-31"] },
  { fixture: "plan.journal", words: ["--now", "2024-05-10"] },
  { fixture: "plan.journal", words: ["Food"] },
  { fixture: "plan.journal", words: ["Expenses"] },
  { fixture: "plan.journal", words: ["--add-budget", "Expenses"] },
  // A journal with no periodic transaction, and patterns that select none of a journal's.
  ...[
    [],
    ["-p", "2024"],
    ["--monthly"],
    ["--add-budget"],
    ["--unbudgeted"],
    ["--add-budget", "--flat"],
    ["--unbudgeted", "--depth", "1"],
    ["--add-budget", "Expenses"],
    ["--unbudgeted", "-b", "2024-02-01"],
    ["--add-budget", "-e", "2024-02-01"],
    ["--add-budget", "-p", "2025"],
  ].map((words) => ({ fixture: "unplanned.journal", words })),
  { fixture: "plan.journal", words: ["--add-budget", "Fun"] },
  { fixture: "plan.journal", words: ["--unbudgeted", "Fun"] },
  // An account below a budgeted one stays budgeted whatever the patterns select, so its posting shows only beside its
  // budget's posting, and never as unbudgeted.
  ...[
    ["Fruit"],
    ["--add-budget", "Fruit"],
    ["--unbudgeted", "Fruit"],
    ["Fruit", "Fun"],
    ["--add-budget", "Fruit", "Fun"],
    ["--unbudgeted", "Fruit", "Fun"],
    ["Travel", "Fruit"],
    ["--add-budget", "Travel", "Fruit"],
    ["--unbudgeted", "Travel", "Fruit"],
    ["--add-budget", "--flat", "Fruit"],
    ["--add-budget", "--depth", "1", "Fruit"],
    ["--unbudgeted", "--flat", "Fruit"],
    ["--unbudgeted", "Food$"],
  ].map((words) => ({ fixture: "plan.journal", words })),
  ...[
    [],
    ["--add-budget"],
    ["Food"],
    ["--add-budget", "Food"],
    ["--unbudgeted", "Food"],
    ["--unbudgeted", "Fruit"],
    ["Food", "Rent"],
    ["--add-budget", "Food", "Rent"],
    ["--unbudgeted", "Food", "Rent"],
    ["Bread"],
    ["--add-budget", "Bread"],
    ["--unbudgeted", "Bread"],
    ["--add-budget", "Bread", "Fun"],
  ].map((words) => ({ fixture: "nested-fruit.journal", words })),
  { fixture: "anchored.journal", words: ["-p", "2024-02", "Rent", "Books"] },
  { fixture: "bounded.journal", words: ["-p", "2024-05", "Fruit"] },
  { fixture: "bounded.journal", words: ["-p", "2024-05", "Food"] },
  { fixture: "nested-dining-first.journal", words: ["-p", "2024-03", "Expenses"] },
  { fixture: "spans.journal", words: ["-p", "2024-02"] },
  ...[
    ["spans.journal", "2024-01"],
    ["dining.journal", "2024-04"],
    ["dining-first.journal", "2024-02"],
    ["dining-first.journal", "2024-04"],
    ["dining-first.journal", "2024-06"],
    ["parent-line.journal", "2024-04"],
    ["deeper-first.journal", "2024-09"],
    ["straddle.journal", "from 2024-01-01 to 2024-04-01"],
    ["straddle.journal", "2024-02"],
    ["straddle.journal", "2024-05"],
    ["mid-month.journal", "2024-01"],
  ].map(([fixture = "", period = ""]) => ({ fixture, words: ["-p", period, "Expenses"] })),
];

/**
 * Cases where ledger's budget differs, each listed under Differences from ledger: ledgerlib budgets every interval of
 * the period asked for, where ledger budgets only from where the transactions it reads fall, so it prints nothing for
 * a period without a transaction and leaves out some weeks of a month, depending on where its transactions fall.
 */
export const differingCases: readonly {
  readonly fixture: string;
  readonly words: readonly string[];
  readonly why: string;
}[] = [
  ...[
    ["plan.journal", "2024-04"],
    ["plan.journal", "2024-05"],
    ["anchored.journal", "2024-02"],
    ["anchored.journal", "2024-04"],
    ["halves.journal", "2024-05"],
    ["bounded.journal", "2024-01"],
    ["bounded.journal", "2024-03"],
  ].map(([fixture = "", period = ""]) => ({
    fixture,
    words: ["-p", period],
    why: "a period without a transaction",
  })),
  {
    fixture: "anchored.journal",
    words: ["-p", "2024-03"],
    why: "some weeks of a month, left out by where its transaction falls",
  },
  ...[
    ["dining.journal", "2024-03"],
    ["dining.journal", "2024-05"],
    ["dining-first.journal", "2024-03"],
    ["dining-first.journal", "2024-05"],
  ].map(([fixture = "", period = ""]) => ({
    fixture,
    words: ["-p", period, "Expenses"],
    why: "a period without a transaction",
  })),
  {
    fixture: "straddle.journal",
    words: ["-p", "from 2024-04-01 to 2024-07-01", "Expenses"],
    why: "a period whose first transaction falls in its second month",
  },
  ...[
    ["-p", "from 2024-01-01 to 2024-05-01"],
    ["-p", "from 2024-02-01 to 2024-05-01"],
    ["-p", "from 2024-03-01 to 2024-05-01", "Expenses"],
  ].map((words) => ({
    fixture: "spans.journal",
    words,
    why: "ledger's cut after the first posting past a budget's end",
  })),
  ...[
    ["dining.journal", "2024-02"],
    ["dining.journal", "2024-06"],
    ["straddle.journal", "2024-01"],
    ["straddle.journal", "from 2024-07-01 to 2024-10-01"],
  ].map(([fixture = "", period = ""]) => ({
    fixture,
    words: ["-p", period, "Expenses"],
    why: "a child budgeted outside the period, where ledger takes its parent's entry, first in file order",
  })),
  {
    fixture: "nested.journal",
    words: ["-p", "2024-03", "Expenses"],
    why: "a posting with two budgeted ancestors, where ledger takes the first in file order",
  },
  {
    fixture: "deeper-first.journal",
    words: ["-p", "2024-09"],
    why: "a sub-account of a named account whose budget runs nowhere in the period, which ledger counts against the running ancestor",
  },
  {
    fixture: "parent-line.journal",
    words: ["-p", "2024-09", "Expenses"],
    why: "a parent ledger met outside the period, which it prints on a line of its own",
  },
  ...[
    ["plan.journal", "Food$"],
    ["plan.journal", "--add-budget", "Food$"],
    ["nested-fruit.journal", "Food$"],
    ["nested-fruit.journal", "--add-budget", "Food$"],
  ].map(([fixture = "", ...words]) => ({
    fixture,
    words,
    why: "a pattern whose first posting falls after the journal's first transaction, where ledger's period begins",
  })),
  ...[
    ["Expenses$", "Apple"],
    ["--add-budget", "Expenses$", "Apple"],
  ].map((words) => ({
    fixture: "parent-first.journal",
    words,
    why: "a posting below two named accounts, which ledger counts against the first in file order, whose budget the patterns select, where ledgerlib's nearest is not selected",
  })),
  {
    fixture: "parent-first.journal",
    words: ["Expenses"],
    why: "a posting below two named accounts, which ledger counts against the first in file order",
  },
  ...[["Fruit"], ["--add-budget", "Fruit"]].map((words) => ({
    fixture: "nested-fruit.journal",
    words,
    why: "a posting below two named accounts, which ledger counts against the first in file order and leaves out when the patterns do not select it",
  })),
  {
    fixture: "inactive.journal",
    words: ["-p", "2024-02", "Expenses"],
    why: "budgets that run in none of the period, where ledger takes the first in file order",
  },
];

const isPeriodWord = (word: string): boolean => ["-p", "-b", "-e", "--now"].includes(word);

function ledgerWords(fixture: string, words: readonly string[]): readonly string[] {
  return words.some(isPeriodWord) ? words : [...words, "--now", lastDays[fixture] ?? ""];
}

/**
 * Ledger's budget text as ledgerlib prints it: ledger prints a percent of 0 where the budget column reads 0, where
 * ledgerlib, with no budget to divide by, leaves the percent blank and the line's end trimmed. An amount is written with
 * its commodity before or after it.
 */
function withoutZeroBudgetPercents(text: string): string {
  const amount = String.raw`(?:[A-Z]+ -?[\d.]+|-?[\d.]+ [A-Z]+|0)`;
  const zeroBudget = new RegExp(String.raw`^(\s*${amount} +0 +${amount}) +0((?: {2}.*)?)$`, "u");
  return text
    .split("\n")
    .map((line) => {
      const found = zeroBudget.exec(line);
      return found === null ? line : `${found[1] ?? ""}      ${found[2] ?? ""}`.trimEnd();
    })
    .join("\n");
}

/** Ledger's budget text for a fixture and words, as ledgerlib prints it. */
export function ledgerText(fixture: string, words: readonly string[]): string {
  return withoutZeroBudgetPercents(
    runCommand("ledger", [
      "-f",
      join(budgetFixtures, fixture),
      "budget",
      ...ledgerWords(fixture, words),
    ]),
  );
}
