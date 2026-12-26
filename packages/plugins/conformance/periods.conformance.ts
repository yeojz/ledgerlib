import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesPlugin,
  pricesPlugin,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
} from "../src/index.js";
import { createAccountMatcher } from "../src/internal.js";

const fixtures = join(import.meta.dirname, "fixtures/periods");

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "periods");

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    uuidPlugin,
    balancePlugin,
    registerPlugin,
  ],
});

type Case = {
  readonly journal: string;
  readonly report: "balance" | "register";
  readonly flags: readonly string[];
  readonly patterns: readonly string[];
};

const ledgerCommand: Readonly<Record<Case["report"], string>> = {
  balance: "bal",
  register: "reg",
};

const each = (
  journal: string,
  report: Case["report"],
  runs: readonly (readonly [readonly string[], readonly string[]])[],
): readonly Case[] => runs.map(([flags, patterns]) => ({ journal, report, flags, patterns }));

const cases: readonly Case[] = [
  ...each("spending.journal", "balance", [
    [["-b", "2024-01-01"], []],
    [["-e", "2024-02"], []],
    [["-b", "2024-01-20", "-e", "2024-04-01"], []],
    [["-p", "2024"], []],
    [["-p", "2024-02"], []],
    [["-p", "from 2024-01-10 to 2024-03-31"], []],
    [["-p", "since 2024/02/01"], []],
    [["-p", "until 2024-02-03"], []],
    [["-p", "in 2024-01-20"], []],
    [["-p", "2024", "-b", "2024-02-01"], []],
    [["-p", "2024-02", "-e", "2024-05-01"], []],
    [["--depth", "1"], []],
    [["--depth", "2"], []],
    [["--depth", "3"], []],
    [["--depth", "1"], ["Groceries"]],
    [[], ["Food"]],
    [[], ["@Grocer"]],
    [[], ["@grocer", "@cafe"]],
    [[], ["@^example c"]],
    [[], ["Food", "and", "@Grocer"]],
    [[], ["@Rail", "and", "Checking"]],
    [[], ["Dining", "and", "@Grocer"]],
    [[], ["@grocer", "and", "Food"]],
    [[], ["(", "Food", "Transport", ")", "and", "(", "@Grocer", "@Rail", ")"]],
    [[], ["(", "Food", "Transport", ")", "and", "@Grocer"]],
    [[], ["Food", "and", "(", "@Grocer", "@Cafe", ")"]],
    [[], ["(", "@Rail", "@Cafe", ")", "and", "(", "Transport", "Dining", ")"]],
    [[], ["(Food", "Transport)", "and", "(@Grocer", "@Rail)"]],
    [[], ["(Dining)", "and", "@Cafe"]],
    [[], ["Groceries|Transport"]],
    [[], ["(", "Food|Transport", ")", "and", "@Grocer"]],
    [[], ["@Grocer", "and", "(Groceries|Dining)"]],
    [[], ["(Food| Transport)", "and", "@Rail"]],
    [[], [" Dining"]],
    [[], [" @Grocer"]],
    [[], ["Transport", "and", "( @Rail)"]],
    [[], ["(", " Food", ")", "and", "@Grocer"]],
    [[], ["Food |Transport"]],
    [["-S", "total"], []],
    [["-S", "-total"], []],
    [["-S", "account"], []],
    [["-S", "-account"], []],
    [
      ["--depth", "2", "-S", "-total", "-p", "2024"],
      ["Expenses", "Assets"],
    ],
  ]),
  ...each("spending.journal", "register", [
    [["-b", "2024-02-03", "-e", "2024-03-31"], []],
    [["-p", "2024-01"], []],
    [["-M"], []],
    [["-M"], ["Food"]],
    [["-W"], []],
    [["-Y"], []],
    [["-D"], ["Expenses"]],
    [["--quarterly"], []],
    [["-p", "monthly"], ["Expenses"]],
    [["-p", "monthly in 2024"], []],
    [["-p", "weekly from 2023-12-31 to 2024-02-04"], []],
    [["-p", "quarterly from 2024-01-01"], []],
    [["-M", "-b", "2024-02-01"], []],
    [["-M", "-e", "2024-04-01"], ["Checking"]],
    [["--depth", "1"], []],
    [["--depth", "2"], []],
    [["-M", "--depth", "1"], []],
    [["-M", "--depth", "2"], []],
    [["-S", "amount"], ["Expenses"]],
    [["-S", "-amount"], []],
    [["-S", "date"], []],
    [["-S", "-date"], ["Food"]],
    [["-S", "payee"], []],
    [["-S", "payee, -amount"], ["Expenses"]],
    [["-S", "account"], []],
    [["-M", "-S", "-amount"], []],
    [["-M", "-S", "account"], []],
    [["--depth", "2", "-S", "account"], []],
    [[], ["@Grocer"]],
    [[], ["Food", "and", "@Grocer"]],
    [[], ["@Grocer", "and", "Dining"]],
    [[], ["(", "Food", "Transport", ")", "and", "(", "@Grocer", "@Rail", ")"]],
    [[], ["(", "Food", "Transport", ")", "and", "@Grocer"]],
    [[], ["Food", "and", "(", "@Grocer", "@Cafe", ")"]],
    [[], ["(", "@Rail", "@Cafe", ")", "and", "(", "Transport", "Dining", ")"]],
    [[], ["(Food", "Transport)", "and", "(@Grocer", "@Rail)"]],
    [[], ["(Dining)", "and", "@Cafe"]],
    [[], ["Groceries|Transport"]],
    [[], ["(", "Food|Transport", ")", "and", "@Grocer"]],
    [[], ["@Grocer", "and", "(Groceries|Dining)"]],
    [[], ["(Food| Transport)", "and", "@Rail"]],
    [[], [" Dining"]],
    [[], [" @Grocer"]],
    [[], ["Transport", "and", "( @Rail)"]],
    [[], ["(", " Food", ")", "and", "@Grocer"]],
    [[], ["Food |Transport"]],
    [["-M"], ["(", "Food", "Transport", ")", "and", "@Grocer"]],
    [["-M"], ["@cafe"]],
  ]),
  ...each("currencies.journal", "balance", [
    [["-p", "2024-01"], []],
    [["--depth", "1"], []],
    [["-b", "2024-02-01"], ["Food"]],
  ]),
  ...each("currencies.journal", "register", [
    [["-M"], []],
    [["-Y"], []],
    [["--depth", "1"], []],
    [["-M", "--depth", "2"], []],
    [["-M"], ["Checking"]],
    [["-S", "amount"], []],
  ]),
  ...each("folded.journal", "register", [
    [["--depth", "1"], []],
    [["--depth", "2"], []],
    [["-M", "--depth", "2"], []],
    [["-M", "--depth", "1"], []],
    [["-M", "--depth", "5", "-S", "account"], []],
    [["--depth", "2"], ["Zoo"]],
  ]),
  ...each("declared.journal", "register", [
    [["--depth", "1"], []],
    [["--depth", "2"], []],
    [["-M", "--depth", "1"], []],
    [["-M", "--depth", "2"], []],
  ]),
  ...each("fixated.journal", "register", [
    [["-M", "-V", "--now", "2024-04-01"], ["Brokerage"]],
    [["--depth", "2", "-V", "--now", "2024-04-01"], ["Brokerage"]],
    [["-M", "--depth", "2", "-V", "--now", "2024-04-01"], ["Brokerage"]],
    [["-M"], ["Brokerage"]],
    [["--depth", "2"], ["Brokerage"]],
  ]),
  ...each("folded.journal", "balance", [
    [["--depth", "2"], []],
    [["--depth", "1", "-S", "-total"], []],
  ]),
];

const describeCase = ({ journal, report, flags, patterns }: Case): string =>
  `${journal} ${ledgerCommand[report]} ${[...flags, ...patterns].join(" ")}`;

describe.skipIf(detection.status === "absent")("report filters and periods against ledger", () => {
  it.each(cases.map((testCase) => [describeCase(testCase), testCase] as const))(
    "prints what ledger prints for %s",
    async (_name, { journal, report, flags, patterns }) => {
      const path = join(fixtures, journal);
      const expected = runCommand("ledger", [
        "-f",
        path,
        "-y",
        "%Y-%m-%d",
        ledgerCommand[report],
        ...flags,
        ...patterns,
      ]);
      const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
      expect(run.report(report, [...flags, "--", ...patterns]).text).toBe(expected);
    },
  );
});

// Each form is refused because ledger's "and" binds only its two neighbours, so these read otherwise than both groups
// matching; the bracketed forms beside them are accepted and compared above.
const unequalConjunctions: readonly (readonly [readonly string[], readonly string[]])[] = [
  [
    ["Food", "Transport", "and", "@Grocer"],
    ["(", "Food", "Transport", ")", "and", "@Grocer"],
  ],
  [
    ["Food", "and", "@Grocer", "@Rail"],
    ["Food", "and", "(", "@Grocer", "@Rail", ")"],
  ],
  [
    ["@Grocer", "@Rail", "and", "Food"],
    ["(", "@Grocer", "@Rail", ")", "and", "Food"],
  ],
];

describe.skipIf(detection.status === "absent")("several patterns around and in ledger", () => {
  it.each(
    unequalConjunctions.map(([words, grouped]) => [words.join(" "), words, grouped] as const),
  )("reads %s otherwise than its patterns grouped on each side", (_name, words, grouped) => {
    const path = join(fixtures, "spending.journal");
    const registerOf = (patterns: readonly string[]) =>
      runCommand("ledger", ["-f", path, "reg", ...patterns]);
    expect(registerOf(words)).not.toBe(registerOf(grouped));
  });

  it.each(unequalConjunctions.map(([words]) => [words.join(" "), words] as const))(
    "is refused in ledgerlib for %s",
    async (_name, words) => {
      const path = join(fixtures, "spending.journal");
      const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
      expect(() => run.report("register", ["--", ...words])).toThrow('Ledger reads "and"');
    },
  );
});

// Ledger reads a closing bracket with no opening one as the end of the query, dropping every word after it.
const unbalancedBrackets: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["Food)", "and", "@Grocer"], ["Food"]],
  [["Food", ")", "and", "@Grocer"], ["Food"]],
];

describe.skipIf(detection.status === "absent")("unbalanced brackets in ledger", () => {
  it.each(unbalancedBrackets.map(([words, kept]) => [words.join(" "), words, kept] as const))(
    "reads %s as the words before the bracket",
    (_name, words, kept) => {
      const path = join(fixtures, "spending.journal");
      const registerOf = (patterns: readonly string[]) =>
        runCommand("ledger", ["-f", path, "reg", ...patterns]);
      expect(registerOf(words)).toBe(registerOf(kept));
    },
  );

  it.each(unbalancedBrackets.map(([words]) => [words.join(" "), words] as const))(
    "is refused in ledgerlib for %s",
    async (_name, words) => {
      const path = join(fixtures, "spending.journal");
      const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
      expect(() => run.report("register", ["--", ...words])).toThrow(
        "Put one pair of brackets around the patterns on one side",
      );
    },
  );
});

// Ledger reads "|" as or between query terms, so each refused form reads otherwise than the alternation it looks like.
const queryOrs: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["@Grocer|Rail"], ["@Grocer", "@Rail"]],
  [
    ["(", "Food", "Transport", ")", "and", "(", "@Grocer|Rail", "@Cafe", ")"],
    ["(", "Food", "Transport", ")", "and", "(", "@Grocer", "@Rail", "@Cafe", ")"],
  ],
  [
    ["Food|Transport", "and", "@Grocer"],
    ["(", "Food|Transport", ")", "and", "@Grocer"],
  ],
  [
    ["@Grocer", "and", "Food|Transport"],
    ["@Grocer", "and", "(", "Food|Transport", ")"],
  ],
  [["Food|@Rail"], ["Food"]],
];

describe.skipIf(detection.status === "absent")("a | that ledger reads as query or", () => {
  it.each(queryOrs.map(([words, alternation]) => [words.join(" "), words, alternation] as const))(
    "reads %s otherwise than an alternation",
    (_name, words, alternation) => {
      const path = join(fixtures, "spending.journal");
      const registerOf = (patterns: readonly string[]) =>
        runCommand("ledger", ["-f", path, "reg", ...patterns]);
      expect(registerOf(words)).not.toBe(registerOf(alternation));
    },
  );

  it.each(
    [
      ...queryOrs.slice(0, -1).map(([words]) => [words, 'Ledger reads "|"'] as const),
      [["@Grocer|@Rail"], 'Ledger reads "|"'] as const,
      [["Food|@Rail"], "is read as a query word or symbol"] as const,
    ].map(([words, message]) => [words.join(" "), words, message] as const),
  )("is refused in ledgerlib for %s", async (_name, words, message) => {
    const path = join(fixtures, "spending.journal");
    const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
    expect(() => run.report("register", ["--", ...words])).toThrow(message);
  });
});

// Ledger splits a word at each of these symbols wherever it falls, so each form reads as the words beside it.
const midWordSymbols: readonly (readonly [readonly string[], readonly string[]])[] = [
  [["Food@Rail"], ["Food", "@Rail"]],
  [["Food!Rail"], ["Food", "!Rail"]],
  [["Food%x"], ["Food", "%x"]],
  [["Food#1"], ["Food", "#1"]],
  [["@Cafe@Rail"], ["@Cafe", "@Rail"]],
  [
    ["(", "Food@Rail", ")", "and", "@Cafe"],
    ["(", "Food", "@Rail", ")", "and", "@Cafe"],
  ],
  [["Food=x", "Transport"], ["Food"]],
];

const midWordErrors: readonly string[] = ["Food/x", "Fo[@]od", "Food\\@Rail", "Food@"];

describe.skipIf(detection.status === "absent")("a query symbol in the middle of a word", () => {
  const path = join(fixtures, "spending.journal");
  const registerOf = (patterns: readonly string[]) =>
    runCommand("ledger", ["-f", path, "reg", ...patterns]);

  it.each(midWordSymbols.map(([words, split]) => [words.join(" "), words, split] as const))(
    "is read by ledger as the words around it for %s",
    (_name, words, split) => {
      expect(registerOf(words)).toBe(registerOf(split));
    },
  );

  it("drops every word after an equals sign in ledger", () => {
    expect(registerOf(["Food=x", "Transport"])).not.toBe(registerOf(["Food", "Transport"]));
  });

  it.each(midWordErrors)("is an error in ledger for %s", (word) => {
    expect(runProcess("ledger", ["-f", path, "reg", word]).status).not.toBe(0);
  });

  it.each(
    [...midWordSymbols.map(([words]) => words), ...midWordErrors.map((word) => [word])].map(
      (words) => [words.join(" "), words] as const,
    ),
  )("is refused in ledgerlib for %s", async (_name, words) => {
    const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
    expect(() => run.report("register", ["--", ...words])).toThrow(
      "as starting another query term",
    );
  });
});

// ":@:" is ledgerlib's own account display, so an account pattern keeps it and a payee pattern does not.
describe.skipIf(detection.status === "absent")("the resolved marker in a pattern", () => {
  const path = join(fixtures, "spending.journal");
  const expressionOf = (word: string) => runCommand("ledger", ["-f", path, "query", word]);

  it("is read by ledger as starting another query term in an account pattern", () => {
    expect(expressionOf("Savings:@:Gift")).toContain(
      "((account =~ /Savings:/) | (payee =~ /:Gift/))",
    );
  });

  it("is read by ledger as starting another query term in a payee pattern", () => {
    expect(expressionOf("@Shop:@:x")).toContain("((payee =~ /Shop:/) | (payee =~ /:x/))");
  });

  it("is read by ledgerlib as one account pattern", () => {
    const matches = createAccountMatcher(["Savings:@:Gift"]);
    expect(matches("Assets:Savings:@:Gift")).toBe(true);
    expect(matches("Assets:Savings:Gift")).toBe(false);
  });

  it("is refused by ledgerlib in a payee pattern", async () => {
    const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
    expect(() => run.report("register", ["--", "@Shop:@:x"])).toThrow(
      "as starting another query term",
    );
  });
});

describe.skipIf(detection.status === "absent")("a word that is only whitespace", () => {
  const path = join(fixtures, "spending.journal");
  const balanceOf = (patterns: readonly string[]) =>
    runCommand("ledger", ["-f", path, "bal", ...patterns]);

  it("is ignored by ledger", () => {
    expect(balanceOf([" "])).toBe(balanceOf([]));
    expect(balanceOf(["Dining", " "])).toBe(balanceOf(["Dining"]));
  });

  it.each([[" "], ["Dining", " "]])("is refused in ledgerlib for %j", async (...words) => {
    const run = await host.run(journalSetOf(parse(readFileSync(path, "utf8"))));
    expect(() => run.report("balance", ["--", ...words])).toThrow("An account pattern is empty");
  });
});
