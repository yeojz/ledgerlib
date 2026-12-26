import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
import { accountsPlugin, commoditiesPlugin, tagsPlugin } from "../src/index.js";
import { tagsOfComment } from "../src/internal.js";

const probedKeys = ["trip", "food", "a", "b", "c", "trip:value"] as const;

const probeFormat = `${probedKeys.map((key) => `%(has_tag("${key}")) [%(tag("${key}"))]`).join(" ")}\n`;

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

type ProbeResult = Readonly<Record<(typeof probedKeys)[number], { has: boolean; value: string }>>;

const comments = [
  "trip: market",
  "trip:",
  "trip::",
  'trip:: "market"',
  "trip:: 'market'",
  'trip:: "big \\"market\\""',
  'trip:: "  market  "',
  ":trip:",
  ":trip:food:",
  ":trip::food:",
  "::trip:",
  "note :trip: more",
  "note trip: market",
  "Trip: market",
  "trip: market :food:",
  ":a: :b:",
  "x :a: y :b:",
  ":a:b: :c:",
  ":trip:, :food:",
  "trip:value: more",
  "a:b: c",
  "x\u00a0:a:",
  "x\u2003:a:",
  "\t:a: :b:",
] as const;

function journalWith(comment: string): string {
  return `2024-01-01 Example Grocer\n    ; ${comment}\n    Expenses:Food  10\n    Assets:Bank:Checking\n`;
}

function withTemporaryJournal<T>(source: string, use: (path: string) => T): T {
  const directory = mkdtempSync(join(tmpdir(), "ledgerlib-tags-"));
  try {
    const path = join(directory, "journal.journal");
    writeFileSync(path, source);
    return use(path);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

function ledgerProbe(source: string): ProbeResult {
  return withTemporaryJournal(source, (path) => {
    const [row] = runCommand("ledger", ["-f", path, "reg", "--format", probeFormat]).split("\n");
    const matches = [...(row ?? "").matchAll(/(true|false) \[([^\]]*)\]/g)];
    if (matches.length !== probedKeys.length) {
      throw new Error(`ledger gave an unreadable row: ${row ?? ""}`);
    }
    return Object.fromEntries(
      probedKeys.map((key, index) => [
        key,
        { has: matches[index]?.[1] === "true", value: matches[index]?.[2] ?? "" },
      ]),
    ) as ProbeResult;
  });
}

function tagsOfSource(source: string): ReturnType<typeof tagsOfComment> {
  const [transaction] = parse(source).tables.transactions;
  if (transaction === undefined) {
    throw new Error("the probe journal has no transaction");
  }
  return transaction.comments.flatMap(tagsOfComment);
}

function ledgerlibProbe(source: string): ProbeResult {
  const tags = tagsOfSource(source);
  return Object.fromEntries(
    probedKeys.map((key) => {
      const found = tags.find((tag) => tag.key.toLowerCase() === key);
      const isRead = found?.form === "value" || found?.form === "typed";
      return [key, { has: found !== undefined, value: isRead ? found.value : "" }];
    }),
  ) as ProbeResult;
}

describe.skipIf(detection.status === "absent")("tags against ledger", () => {
  it.each(comments)("reads the comment %j as ledger does", (comment) => {
    const source = journalWith(comment);
    const expected = ledgerProbe(source);
    // For a flag ledger prints no value, which tagsOfComment reports as "".
    expect(ledgerlibProbe(source)).toEqual(expected);
  });

  it("finds the expression tag ledger finds and keeps the expression as written", () => {
    const source = journalWith('trip:: "a" + "b"');
    const ledger = ledgerProbe(source);
    expect(ledger.trip).toEqual({ has: true, value: "ab" });
    // ledger evaluates the expression and prints its result; ledgerlib keeps the text, quotes included.
    const [tag] = tagsOfSource(source);
    expect(tag).toMatchObject({ key: "trip", form: "expression", value: '"a" + "b"' });
  });
});

const tagFixtures = join(import.meta.dirname, "fixtures/tags");

// Each fixture declares its accounts and commodity, so ledger's --strict and --pedantic speak only of tags.
const undeclaredTagCases = [
  ["declared.journal", []],
  ["undeclared-transaction-tag.journal", ["Trip"]],
  ["undeclared-posting-tag.journal", ["Receipt"]],
  ["declared-after-use.journal", ["Trip"]],
  ["declared-in-another-case.journal", ["Trip"]],
  ["declared-between-uses.journal", ["Trip"]],
  ["every-tag-form.journal", ["Fuel", "Paid", "Receipt", "Snacks"]],
  ["repeated-in-another-case.journal", []],
  ["colon-group-in-another-case.journal", []],
  ["other-case-first.journal", ["trip"]],
  ["other-case-on-posting.journal", ["trip"]],
  ["non-ascii-in-another-case.journal", ["\u00e4"]],
] as const;

const tagsHost = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, tagsPlugin],
  rules: { "tags/undeclared-tag": "error" },
});

async function ledgerlibUndeclaredTags(source: string): Promise<readonly string[]> {
  const result = await tagsHost.run(journalSetOf(parse(source)));
  return result.diagnostics
    .filter((found) => found.code === "tags/undeclared-tag")
    .map((found) => /^The tag "([^"]+)"/.exec(found.message)?.[1] ?? found.message)
    .toSorted();
}

// ledger warns once per transaction or posting; the distinct names are what ledgerlib reports once each.
function ledgerUndeclaredTags(stderr: string): readonly string[] {
  const names = [...stderr.matchAll(/Unknown metadata tag '([^']+)'/g)].map(
    (match) => match[1] ?? match[0],
  );
  return [...new Set(names)].toSorted();
}

describe.skipIf(detection.status === "absent")("undeclared tags against ledger", () => {
  it.each(undeclaredTagCases)(
    "reports the tags ledger --strict warns about in %s",
    async (name, expected) => {
      const path = join(tagFixtures, name);
      const strict = runProcess("ledger", ["--strict", "-f", path, "bal"]);
      expect(strict.status).toBe(0);
      expect(ledgerUndeclaredTags(strict.stderr)).toEqual(expected);
      expect(await ledgerlibUndeclaredTags(readFileSync(path, "utf8"))).toEqual(expected);
    },
  );

  it.each(undeclaredTagCases)(
    "refuses %s under --pedantic only when a tag is undeclared",
    (name, expected) => {
      const pedantic = runProcess("ledger", ["--pedantic", "-f", join(tagFixtures, name), "bal"]);
      expect(pedantic.status === 0).toBe(expected.length === 0);
    },
  );
});

const valuationTagCases = [
  "valuation-tag-on-posting.journal",
  "valuation-tag-on-transaction.journal",
];

describe.skipIf(detection.status === "absent")("value tags against ledger", () => {
  it.each(valuationTagCases)(
    "ledger values %s by its tag and ledgerlib refuses the tag",
    async (name) => {
      const path = join(tagFixtures, name);
      expect(runCommand("ledger", ["-f", path, "bal", "-V", "--now", "2026-02-01", "Assets"])).toBe(
        "            3000 USD  Assets:Broker\n",
      );
      const result = await tagsHost.run(journalSetOf(parse(readFileSync(path, "utf8"))));
      expect(
        result.diagnostics
          .filter((found) => found.code === "tags/valuation-tag")
          .map((found) => found.severity),
      ).toEqual(["error"]);
    },
  );
});

describe.skipIf(detection.status === "absent")("an empty quoted value tag against ledger", () => {
  it("ledger values by prices, as without the tag, and ledgerlib accepts it", async () => {
    const path = join(tagFixtures, "valuation-tag-empty-quoted.journal");
    for (const valuation of [["-V"], ["-X", "USD"]]) {
      expect(
        runCommand("ledger", ["-f", path, "bal", ...valuation, "--now", "2026-02-01", "Assets"]),
      ).toBe("              USD200  Assets:Brokerage\n");
    }
    const result = await tagsHost.run(journalSetOf(parse(readFileSync(path, "utf8"))));
    expect(result.diagnostics.filter((found) => found.code === "tags/valuation-tag")).toEqual([]);
  });
});

const assertionCases = [
  ["tag Trip", "assert", 'value == "beach"', 1, "Metadata assertion failed"],
  ["tag Trip", "check", 'value == "beach"', 0, "Metadata check failed"],
  ["tag Trip", "assert", 'value == "market"', 0, ""],
  ["account Expenses:Food", "assert", 'commodity == "EUR"', 1, "Transaction assertion failed"],
  ["account Expenses:Food", "check", 'commodity == "EUR"', 0, "Transaction check failed"],
  ["account Expenses:Food", "assert", 'commodity == "USD"', 0, ""],
  ["account Expenses:Food", "check", 'commodity == "USD"', 0, ""],
] as const;

// ledgerlib cannot tell a true line from a false one, so it takes ledger's severity for a false line.
const unrunSeverity = { assert: "error", check: "warning" } as const;

function journalWithAssertion(declaration: string, keyword: string, expression: string): string {
  return `${declaration}\n    ${keyword} ${expression}\n\n2024-01-01 Example Grocer\n    ; Trip: market\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
}

describe.skipIf(detection.status === "absent")("check and assert lines against ledger", () => {
  it.each(assertionCases)(
    "ledger runs %s with %s %s, exiting %i, while ledgerlib reports that it does not",
    async (declaration, keyword, expression, status, message) => {
      const source = journalWithAssertion(declaration, keyword, expression);
      const run = withTemporaryJournal(source, (path) => runProcess("ledger", ["-f", path, "bal"]));
      expect(run.status).toBe(status);
      if (message === "") {
        expect(run.stderr).toBe("");
      } else {
        expect(run.stderr).toContain(message);
      }
      const result = await tagsHost.run(journalSetOf(parse(source)));
      expect(
        result.diagnostics
          .filter((found) => found.code.endsWith(`/unrun-${keyword}`))
          .map((found) => found.severity),
      ).toEqual([unrunSeverity[keyword]]);
    },
  );
});
