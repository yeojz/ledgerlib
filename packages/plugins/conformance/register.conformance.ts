import { singleAmountOf } from "../test-support/register-rows.js";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  accountsPlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesPlugin,
  pricesPlugin,
  postingQuery,
  registerKey,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
} from "../src/index.js";
import { createAccountMatcher } from "../src/internal.js";
import type { RegisterPosting } from "../src/index.js";
import { formatDate, unspecifiedPayee } from "../../core/conformance/compare.js";
import { detectLedger, runCommand } from "../../core/conformance/ledger-runner.js";
import { ledgerDecimalMarkOf, type LedgerDecimalMark } from "../../core/conformance/ledger-csv.js";
import { compareRegisters } from "./compare-registers.js";
import type { ComparableRegisterRow } from "./compare-registers.js";
import { readLedgerRegister, readLedgerRegisterText } from "./ledger-register.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import { readLedgerValuedRegisterText } from "./ledger-valuation.js";
import { ledgerValuationOf, ourValuationArgs, valuedCasesOf } from "./valued-cases.js";
import { loadValuedSet, valuedFixtures } from "./valued-fixtures.js";

const acceptedDirectory = join(import.meta.dirname, "../../core/fixtures/accepted");

/** The decimal mark ledger writes an accepted fixture's quantities with. */
function markOf(name: string): LedgerDecimalMark {
  return ledgerDecimalMarkOf(readFileSync(join(acceptedDirectory, name), "utf8"));
}
// Kept out of the accepted fixtures: ledger's csv and accounts list collapse its account names,
// so the core comparison would report every one of them.
const emptySegmentsPath = join(import.meta.dirname, "fixtures/empty-account-segments.journal");
const emptySegmentsFilters: readonly { readonly patterns: readonly string[] }[] = [
  { patterns: [] },
  { patterns: ["Savings"] },
  { patterns: ["^Petty"] },
  { patterns: ["Reserve:$"] },
];

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(acceptedDirectory).filter((name) => name.endsWith(".journal"));
// The first pattern list shows the whole register; ledger prints its revalued rows only when the register is filtered.
const valuedRegisterFilters: readonly (readonly string[])[] = [[], ["Assets"]];
const comparedValuedCases =
  detection.status === "absent"
    ? []
    : valuedCasesOf(
        runCommand,
        valuedFixtures.filter((fixture) => fixture.comparesRegister),
      );
const differingValuedCases = comparedValuedCases.filter(
  (valued) => valued.knownDifference !== undefined,
);
const valuedCases = comparedValuedCases
  .filter((valued) => valued.knownDifference === undefined)
  .flatMap((valued) =>
    valuedRegisterFilters.map((patterns) => ({
      ...valued,
      title: `${valued.title} with patterns ${JSON.stringify(patterns)}`,
      patterns,
    })),
  );

/**
 * Fixtures whose `ledgerlib register` text must equal `ledger reg -y %Y-%m-%d`
 * byte for byte. The semantic comparison covers every fixture; this list opts
 * in to the stricter check.
 */
const byteForByteFixtures: readonly string[] = [
  "01-dates-and-status.journal",
  "02-codes-and-payees.journal",
  "03-transaction-notes.journal",
  "04-posting-notes.journal",
  "05-metadata.journal",
  "06-elided-amounts.journal",
  "07-prefix-symbol-amounts.journal",
  "08-suffix-and-thousands.journal",
  "09-tabs.journal",
  "10-accounts-with-spaces.journal",
  "11-directives.journal",
  "12-comment-lines.journal",
  "13-blank-lines.journal",
  "14-no-final-newline.journal",
  "15-crlf.journal",
  "16-household-mixed.journal",
  "17-prefix-symbol-thousands.journal",
  "18-decimal-places.journal",
  "19-header-metadata.journal",
  "20-empty-payee.journal",
  "21-zero-amounts.journal",
  "22-balance-tree.journal",
  "22-quotes-and-backslashes.journal",
  "23-wide-characters.journal",
  "24-bare-amounts.journal",
  "26-comment-block.journal",
  "27-comment-block-argument.journal",
  "28-comment-block-hides-transaction.journal",
  "29-comment-block-crlf.journal",
  "30-test-block-hides-transaction.journal",
  "31-price-directives.journal",
  "32-price-directives-crlf.journal",
  "34-lot-annotations-and-costs-tabs.journal",
  "35-lot-annotations-and-costs-crlf.journal",
  "36-weights-at-cost.journal",
  "37-sale-with-basis-and-gain.journal",
  "38-sale-with-elided-gain.journal",
  "39-buy-with-lot-price-and-cost.journal",
  "40-commodity-format.journal",
  "41-ledgerlib-comment-lines.journal",
  "42-byte-order-mark-comment.journal",
  "43-periodic-transactions.journal",
  "44-periodic-transactions-crlf.journal",
  "45-decimal-comma.journal",
  "46-decimal-comma-three-decimals.journal",
  "47-full-stop-tag.journal",
  "48-decimal-comma-bare-amounts.journal",
];

/**
 * Fixtures that mix fixated and cost-priced lots of one commodity. Ledger prints
 * a fixated lot apart from the rest of its commodity, `10 ACME {=USD 22.00}` beside
 * `25 ACME`; ledgerlib merges them on purpose and values each posting at its
 * own fixation. The rows and totals still agree, so only the printed text is
 * excluded, and it must still differ or the entry is stale.
 */
const mergedFixatedLotFixtures: readonly string[] = ["33-lot-annotations-and-costs.journal"];

const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    uuidPlugin,
    registerPlugin,
  ],
});

function comparable(row: RegisterPosting): ComparableRegisterRow {
  return {
    date: formatDate(row.transaction.date),
    payee: row.transaction.payee === "" ? unspecifiedPayee : row.transaction.payee,
    account: row.account,
    amount: singleAmountOf(row),
    totals: row.total,
  };
}

type OurReport = Awaited<ReturnType<typeof ours>>;

function ours(name: string) {
  return oursAt(join(acceptedDirectory, name));
}

async function oursAt(path: string) {
  const parsed = parse(readFileSync(path, "utf8"));
  const { tables, diagnostics } = parsed;
  const result = await host.run(journalSetOf(parsed));
  return {
    tables,
    diagnostics: [...diagnostics, ...result.diagnostics],
    rows: (patterns: readonly string[]) =>
      result
        .use(registerKey)
        .postings(postingQuery({ accounts: createAccountMatcher(patterns) }))
        .map(comparable),
    text: (patterns: readonly string[]) => result.report("register", patterns).text,
  };
}

const plainAccountName = /^[\p{L}\p{N} :_-]+$/u;

type FilterChoice = {
  readonly pattern: string;
  /** Whether the pattern shows fewer rows than the whole register. */
  readonly strict: boolean;
};

/**
 * The first posting account whose pattern shows fewer rows than the whole
 * register; the first account when every account shows all of them. Only names
 * made of letters, digits, spaces, colons, underscores and hyphens are used, so
 * ledger and we read the same text as the same pattern.
 */
function chooseFilter(report: OurReport): FilterChoice {
  const patterns = report.tables.transactions
    .flatMap((transaction) => transaction.postings)
    .map((posting) => posting.account)
    .filter((account) => plainAccountName.test(account));
  const whole = report.rows([]).length;
  const strict = patterns.find((pattern) => report.rows([pattern]).length < whole);
  if (strict !== undefined) {
    return { pattern: strict, strict: true };
  }
  const first = patterns[0];
  if (first === undefined) {
    throw new Error("the journal has no plain account name to build a pattern from");
  }
  return { pattern: first, strict: false };
}

function amount(commodity: string, quantity: bigint, scale = 0) {
  return { commodity, quantity, scale };
}

describe("accepted fixtures", () => {
  it("are found", () => {
    expect(fixtureNames.length).toBeGreaterThan(0);
  });

  it("include a fixture whose filter shows fewer rows than the whole register", async () => {
    const reports = await Promise.all(fixtureNames.map((name) => ours(name)));
    expect(reports.some((report) => chooseFilter(report).strict)).toBe(true);
  });

  it("are all opted in to the byte-for-byte check or listed as merging fixated lots", () => {
    expect(
      fixtureNames.filter(
        (name) => !byteForByteFixtures.includes(name) && !mergedFixatedLotFixtures.includes(name),
      ),
    ).toEqual([]);
  });

  it("keep the two lists apart", () => {
    expect(byteForByteFixtures.filter((name) => mergedFixatedLotFixtures.includes(name))).toEqual(
      [],
    );
  });

  it("include every fixture listed as merging fixated lots", () => {
    expect(mergedFixatedLotFixtures.filter((name) => !fixtureNames.includes(name))).toEqual([]);
  });

  it("include every fixture opted in to the byte-for-byte check", () => {
    expect(byteForByteFixtures.filter((name) => !fixtureNames.includes(name))).toEqual([]);
  });
});

describe("compareRegisters", () => {
  const salary: ComparableRegisterRow = {
    date: "2024-02-01",
    payee: "Salary",
    account: "Assets:Cash",
    amount: amount("USD", 100n),
    totals: [amount("USD", 100n)],
  };
  const lunch: ComparableRegisterRow = {
    date: "2024-02-02",
    payee: "Lunch",
    account: "Expenses:Food",
    amount: amount("USD", -20n),
    totals: [amount("USD", 80n)],
  };

  it("accepts identical rows", () => {
    expect(compareRegisters([salary, lunch], [salary, lunch])).toEqual([]);
  });

  it("accepts two empty registers", () => {
    expect(compareRegisters([], [])).toEqual([]);
  });

  it("reports a date that differs", () => {
    expect(compareRegisters([{ ...salary, date: "2024-02-03" }], [salary])).toEqual([
      'row 1 (2024-02-03 "Assets:Cash"): date 2024-02-03, ledger 2024-02-01',
    ]);
  });

  it("reports a payee that differs", () => {
    expect(compareRegisters([{ ...salary, payee: "Pay" }], [salary])).toEqual([
      'row 1 (2024-02-01 "Assets:Cash"): payee "Pay", ledger "Salary"',
    ]);
  });

  it("reports an account that differs", () => {
    expect(compareRegisters([{ ...salary, account: "Assets:Bank" }], [salary])).toEqual([
      'row 1 (2024-02-01 "Assets:Bank"): account "Assets:Bank", ledger "Assets:Cash"',
    ]);
  });

  it("reports a commodity that differs", () => {
    expect(compareRegisters([{ ...salary, amount: amount("EUR", 100n) }], [salary])).toEqual([
      'row 1 (2024-02-01 "Assets:Cash"): commodity "EUR", ledger "USD"',
    ]);
  });

  it("reports an amount that differs", () => {
    expect(compareRegisters([{ ...salary, amount: amount("USD", 90n) }], [salary])).toEqual([
      'row 1 (2024-02-01 "Assets:Cash"): amount 90e-0, ledger 100e-0',
    ]);
  });

  it("treats equal amounts at different scales as equal", () => {
    expect(compareRegisters([{ ...salary, amount: amount("USD", 10000n, 2) }], [salary])).toEqual(
      [],
    );
  });

  it("reports a total that differs", () => {
    expect(compareRegisters([{ ...lunch, totals: [amount("USD", 70n)] }], [lunch])).toEqual([
      'row 1 (2024-02-02 "Expenses:Food"): "USD" total 70e-0, ledger 80e-0',
    ]);
  });

  it("reports a commodity missing from our total", () => {
    const withEuro = { ...lunch, totals: [amount("USD", 80n), amount("EUR", 5n)] };
    expect(compareRegisters([lunch], [withEuro])).toEqual([
      'row 1 (2024-02-02 "Expenses:Food"): no "EUR" total, ledger 5e-0',
    ]);
  });

  it("reports a commodity in our total that ledger does not have", () => {
    const withEuro = { ...lunch, totals: [amount("USD", 80n), amount("EUR", 5n)] };
    expect(compareRegisters([withEuro], [lunch])).toEqual([
      'row 1 (2024-02-02 "Expenses:Food"): extra "EUR" total 5e-0, ledger has none',
    ]);
  });

  it("ignores the order of commodities in a total", () => {
    const first = { ...lunch, totals: [amount("EUR", 5n), amount("USD", 80n)] };
    const second = { ...lunch, totals: [amount("USD", 80n), amount("EUR", 5n)] };
    expect(compareRegisters([first], [second])).toEqual([]);
  });

  it("reports rows in a different order", () => {
    expect(compareRegisters([lunch, salary], [salary, lunch])).toEqual([
      'row 1 (2024-02-02 "Expenses:Food"): date 2024-02-02, ledger 2024-02-01',
      'row 1 (2024-02-02 "Expenses:Food"): payee "Lunch", ledger "Salary"',
      'row 1 (2024-02-02 "Expenses:Food"): account "Expenses:Food", ledger "Assets:Cash"',
      'row 1 (2024-02-02 "Expenses:Food"): amount -20e-0, ledger 100e-0',
      'row 1 (2024-02-02 "Expenses:Food"): "USD" total 80e-0, ledger 100e-0',
      'row 2 (2024-02-01 "Assets:Cash"): date 2024-02-01, ledger 2024-02-02',
      'row 2 (2024-02-01 "Assets:Cash"): payee "Salary", ledger "Lunch"',
      'row 2 (2024-02-01 "Assets:Cash"): account "Assets:Cash", ledger "Expenses:Food"',
      'row 2 (2024-02-01 "Assets:Cash"): amount 100e-0, ledger -20e-0',
      'row 2 (2024-02-01 "Assets:Cash"): "USD" total 100e-0, ledger 80e-0',
    ]);
  });

  it("reports an extra row of ours in the middle at the row where the rows diverge", () => {
    expect(compareRegisters([salary, lunch, salary], [salary, salary])).toEqual([
      'we show 3 rows, ledger shows 2; they first differ at row 2 (2024-02-02 "Expenses:Food")',
    ]);
  });

  it("reports a row ledger shows that we do not", () => {
    expect(compareRegisters([salary], [salary, lunch])).toEqual([
      'we show 1 rows, ledger shows 2; they first differ at row 2 (2024-02-02 "Expenses:Food")',
    ]);
  });

  it("reports a difference in each row", () => {
    expect(
      compareRegisters(
        [
          { ...salary, payee: "Pay" },
          { ...lunch, account: "Expenses:Meals" },
        ],
        [salary, lunch],
      ),
    ).toEqual([
      'row 1 (2024-02-01 "Assets:Cash"): payee "Pay", ledger "Salary"',
      'row 2 (2024-02-02 "Expenses:Meals"): account "Expenses:Meals", ledger "Expenses:Food"',
    ]);
  });
});

describe.skipIf(detection.status === "absent")("register report against ledger", () => {
  it.each(fixtureNames)("shows the same rows and running totals as ledger for %s", async (name) => {
    const report = await ours(name);
    expect(report.diagnostics).toEqual([]);
    expect(
      compareRegisters(
        report.rows([]),
        readLedgerRegister(runCommand, join(acceptedDirectory, name), [], markOf(name)),
      ),
    ).toEqual([]);
  });

  it.each(fixtureNames)(
    "shows the same filtered rows and running totals as ledger for %s",
    async (name) => {
      const report = await ours(name);
      const { pattern } = chooseFilter(report);
      expect(
        compareRegisters(
          report.rows([pattern]),
          readLedgerRegister(runCommand, join(acceptedDirectory, name), [pattern], markOf(name)),
        ),
      ).toEqual([]);
    },
  );

  it.each(byteForByteFixtures)("prints the same text as ledger for %s", async (name) => {
    expect((await ours(name)).text([])).toBe(
      readLedgerRegisterText(runCommand, join(acceptedDirectory, name), []),
    );
  });

  it.each(mergedFixatedLotFixtures)(
    "still prints fixated lots apart from the rest of their commodity in ledger, unlike us, for %s",
    async (name) => {
      expect((await ours(name)).text([])).not.toBe(
        readLedgerRegisterText(runCommand, join(acceptedDirectory, name), []),
      );
    },
  );

  it.each(emptySegmentsFilters)(
    "shows the same rows as ledger for empty account segments with patterns $patterns",
    async ({ patterns }) => {
      const report = await oursAt(emptySegmentsPath);
      expect(report.diagnostics).toEqual([]);
      expect(
        compareRegisters(
          report.rows(patterns),
          readLedgerRegister(runCommand, emptySegmentsPath, patterns),
        ),
      ).toEqual([]);
    },
  );

  it.each(emptySegmentsFilters)(
    "prints the same text as ledger for empty account segments with patterns $patterns",
    async ({ patterns }) => {
      expect((await oursAt(emptySegmentsPath)).text(patterns)).toBe(
        readLedgerRegisterText(runCommand, emptySegmentsPath, patterns),
      );
    },
  );

  it.each(valuedCases)("prints the same valued text as ledger for $title", async (valued) => {
    const { set, parseDiagnostics } = loadValuedSet(valued.fixture);
    const result = await host.run(set);
    expect([...parseDiagnostics, ...result.diagnostics]).toEqual([]);
    expect(result.report("register", [...ourValuationArgs(valued), ...valued.patterns]).text).toBe(
      readLedgerValuedRegisterText(runCommand, ledgerValuationOf(valued), valued.patterns),
    );
  });

  it.each(differingValuedCases)(
    "still prints different valued text from ledger for $title, because $knownDifference",
    async (valued) => {
      const { set, parseDiagnostics } = loadValuedSet(valued.fixture);
      const result = await host.run(set);
      expect([...parseDiagnostics, ...result.diagnostics]).toEqual([]);
      expect(result.report("register", ourValuationArgs(valued)).text).not.toBe(
        readLedgerValuedRegisterText(runCommand, ledgerValuationOf(valued), []),
      );
    },
  );
});
