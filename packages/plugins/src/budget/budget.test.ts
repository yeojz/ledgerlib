import { createHost, HostConfigError, parse } from "@ledgerlib/core";
import type { Config } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountsPlugin } from "../accounts/accounts.js";
import { balancingPlugin } from "../balancing/balancing.js";
import { commoditiesPlugin } from "../commodities/commodities.js";
import { budgetPlugin } from "./budget.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { unresolvedJournalReferencesPlugin } from "../../test-support/journal-references.js";

// The plugins the budget plugin requires. Their own diagnostics, such as balancing's on an elided posting beside a lot
// price, are left out below: these tests are about the budget plugin's rules, as they were before it required them.
const required = [
  commoditiesPlugin,
  balancingPlugin,
  accountsPlugin,
  unresolvedJournalReferencesPlugin,
];

async function diagnosticsOf(source: string, rules: Config["rules"] = {}) {
  const result = await createHost({ plugins: [...required, budgetPlugin], rules }).run(
    journalSetOf(parse(source)),
  );
  return result.diagnostics
    .filter((found) => found.code.startsWith("budget/"))
    .map((found) => ({
      code: found.code,
      severity: found.severity,
      text: source.slice(found.span.start, found.span.end),
      message: found.message,
    }));
}

/** A periodic transaction with `header` and a balanced pair of postings. */
const periodic = (header: string, posting = "  Expenses:Food  100 SGD"): string =>
  `${header}\n${posting}\n  Assets:Cash\n`;

const codesOf = async (source: string): Promise<readonly string[]> =>
  (await diagnosticsOf(source)).map((found) => found.code);

describe("budgetPlugin periods", () => {
  it.each([
    "~ monthly",
    "~monthly",
    "~ Monthly",
    "~ daily",
    "~ weekly",
    "~ quarterly",
    "~ yearly",
    "~ monthly from 2024-03",
    "~ monthly from 2024-03-15",
    "~ monthly since 2024",
    "~ monthly to 2024-07",
    "~ monthly until 2024/07/01",
    "~ monthly from 2024-01-01 to 2024-07-01",
    "~ monthly in 2024",
    "~ Monthly In 2024",
  ])("reads %j without a diagnostic", async (header) => {
    expect(await codesOf(periodic(header))).toEqual([]);
  });

  it.each([
    ["~ foo", '"foo"'],
    ["~ monthly ; a note", '";"'],
    ["~ monthly  Example payee", '"Example"'],
    ["~ monthly from 2024-01-01;x", '"2024-01-01;x"'],
    ["~ monthly from", '"from"'],
  ])("refuses %j as an unread period, naming %s", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.severity).toBe("error");
    expect(found?.text).toBe(header.slice(header.search(/[^~ ]/u)));
    expect(found?.message).toContain(word);
  });

  it.each([
    ["~ biweekly", '"biweekly"'],
    ["~ bimonthly", '"bimonthly"'],
    ["~ every 2 weeks", '"every"'],
    ["~ every month", '"every"'],
    ["~ monthly from oct", '"oct"'],
    ["~ monthly from October", '"October"'],
    ["~ monthly from this month", '"this"'],
    ["~ monthly until next year", '"next"'],
    ["~ monthly from last week", '"last"'],
    ["~ monthly from today", '"today"'],
    ["~ monthly from 10/1", '"10/1"'],
  ])(
    "refuses %j as a period ledger reads and ledgerlib does not, naming %s",
    async (header, word) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/unsupported-period");
      expect(found?.severity).toBe("error");
      expect(found?.message).toContain(word);
    },
  );

  // Each checked on ledger 3.4.1: it reads these, so ledgerlib names them as forms it does not read.
  it.each([
    ["~ monthly from 2024/1/1", '"2024/1/1"'],
    ["~ monthly from 2024-1-1", '"2024-1-1"'],
    ["~ monthly from 2024.01.01", '"2024.01.01"'],
    ["~ monthly from 2024.01", '"2024.01"'],
    ["~ monthly from 2024-1", '"2024-1"'],
    ["~ weekly from monday", '"monday"'],
    ["~ weekly from Tuesday", '"Tuesday"'],
    ["~ weekly from mon", '"mon"'],
    ["~ in 2024 monthly", '"monthly"'],
    ["~ from 2024 monthly", '"monthly"'],
    ["~ monthly from 2024-03-01 until 2024-02-01", '"until 2024-02-01"'],
    ["~ every 2 weeks from 2024-01-01", '"every"'],
    ["~ every week", '"every"'],
    ["~ every 1 months", '"every"'],
    ["~ every 3 days", '"every"'],
    ["~ every day", '"every"'],
    ["~ monthly from 2024-01/01", '"2024-01/01"'],
    ["~ monthly from 2024/01-01", '"2024/01-01"'],
    ["~ monthly from 2024.01-01", '"2024.01-01"'],
    ["~ monthly from 2024-01-1", '"2024-01-1"'],
    ["~ monthly from 2024/01/1", '"2024/01/1"'],
    ["~ monthly weekly", '"weekly"'],
    ["~ monthly from 2024-01-01 monthly", '"monthly"'],
    ["~ monthly in 2024 to 2025", '"in"'],
    ["~ monthly from 2024 in 2025", '"in"'],
    ["~ monthly from 3 days ago", '"ago"'],
    ["~ monthly from 1 day ago", '"ago"'],
    ["~ monthly until 1 week hence", '"hence"'],
  ])(
    "refuses %j, which ledger reads and budgets, as unsupported, naming %s",
    async (header, word) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/unsupported-period");
      expect(found?.message).toContain(word);
    },
  );

  // Each checked on ledger 3.4.1: `bal` and `budget` refuse these too, so ledgerlib never says it reads them.
  it.each([
    ["~ every monday", '"every"'],
    ["~ every mon", '"every"'],
    ["~ every 2 week", '"every"'],
    ["~ every 1 month", '"every"'],
    ["~ every 0 month", '"every"'],
    ["~ every weeks", '"every"'],
    ["~ every 2 foo", '"every"'],
    ["~ monthly every", '"every"'],
    ["~ monthly from 2024-13-01", '"2024-13-01"'],
    ["~ monthly from 2024-02-30", '"2024-02-30"'],
    ["~ monthly from 2024-2-30", '"2024-2-30"'],
    ["~ monthly from 2024.13.1", '"2024.13.1"'],
    ["~ monthly from 24-01-01", '"24-01-01"'],
    ["~ monthly from 1/1/2024", '"1/1/2024"'],
    ["~ monthly from 13/1", '"13/1"'],
    ["~ monthly from 2/30", '"2/30"'],
    ["~ monthly from 2024-01-01 to", '"to"'],
    ["~ weekly from sept", '"sept"'],
    ["~ fortnightly", '"fortnightly"'],
    ["~ annually", '"annually"'],
    ["~ semimonthly", '"semimonthly"'],
    ["~ monthly ending 2024", '"ending"'],
    ["~ monthly\u00a0", '"monthly\u00a0"'],
    ["~ monthly\u00a0from 2024", '"monthly\u00a0from"'],
    // Text after a form ledgerlib does not read is still text ledger refuses.
    ["~ biweekly ; groceries", '";"'],
    ["~ every 2 weeks ; groceries", '";"'],
    ["~ every week # note", '"#"'],
    ["~ monthly from oct ; note", '";"'],
    ["~ monthly from 2024/1/1 ; note", '";"'],
    ["~ biweekly foo", '"foo"'],
    ["~ every 2 weeks foo", '"foo"'],
    ["~ every week foo", '"foo"'],
    ["~ monthly from monday bar", '"bar"'],
    ["~ monthly from 10/1 xyz", '"xyz"'],
    ["~ monthly from today foo", '"foo"'],
    ["~ monthly from 3 days ago foo", '"foo"'],
    ["~ monthly from last oct foo", '"foo"'],
    ["~ every 3 days ago", '"ago"'],
    ["~ monthly from 2024 ago", '"ago"'],
    ["~ monthly from days ago", '"days"'],
    ["~ monthly 3 days", '"days"'],
    ["~ biweekly from 2024-13-01", '"2024-13-01"'],
    ["~ every 2 weeks from 2024-02-30", '"2024-02-30"'],
    ["~ biweekly between 2024 and 2025", '"between"'],
    ["~ biweekly oct2024", '"oct2024"'],
    ["~ biweekly 2024x", '"2024x"'],
    ["~ monthly from last monday", '"monday"'],
    ["~ monthly until next fri", '"fri"'],
    ["~ monthly last week to 2025", '"to"'],
    ["~ monthly last week from 2024", '"from"'],
    ["~ monthly this week to 2027", '"to"'],
    ["~ monthly next quarter until 2027", '"until"'],
    ["~ monthly from from 2024", '"from"'],
    ["~ monthly in 2024 in 2025", '"in"'],
    ["~ monthly to 2024 to 2025", '"to"'],
    ["~ biweekly foo in 1300", '"foo"'],
    ["~ every 65536 days", '"65536"'],
    ["~ monthly from 65536 days ago", '"65536"'],
    ["~ monthly from 2024-001-01", '"2024-001-01"'],
    ["~ monthly from 10/001", '"10/001"'],
    ["~ monthly from 02/029", '"02/029"'],
    ["~ monthly from 10/1/1", '"10/1/1"'],
    ["~ monthly from every", '"every"'],
    ["~ monthly from day", '"day"'],
    ["~ monthly from weeks", '"weeks"'],
    ["~ every foo weeks", '"every"'],
    ["~ monthly from 2024 foo,", '"foo,"'],
    ["~ monthly, from 2024", '"monthly,"'],
  ])("refuses %j, which ledger refuses too, as unread, naming %s", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(`at ${word}: ledger refuses it.`);
    expect(found?.message).not.toContain("which ledger reads");
  });

  // ledger 3.4.1 reads a form feed or vertical tab after the period as blank; the lexer keeps it
  // in the period, so the span must still start at the period's first character.
  it.each(["\f", "\v"])("spans the period exactly when %j follows it", async (character) => {
    const source = periodic(`~ biweekly${character}`);
    const [found] = await diagnosticsOf(source);
    expect(found?.code).toBe("budget/unsupported-period");
    expect(found?.text).toBe(`biweekly${character}`);
  });

  // Each checked on ledger 3.4.1: `bal` refuses a year of 0 or of 65536 and above, and a date
  // whose year is outside 1400 to 9999.
  it.each([
    ["~ monthly in 0", '"0"'],
    ["~ monthly in 00", '"00"'],
    ["~ monthly in 0000", '"0000"'],
    ["~ monthly from 0", '"0"'],
    ["~ monthly 0", '"0"'],
    ["~ monthly in 65536", '"65536"'],
    ["~ monthly in 99999", '"99999"'],
    ["~ monthly in 123456", '"123456"'],
    ["~ monthly from 20240101", '"20240101"'],
    ["~ monthly from 1300-01-01", '"1300-01-01"'],
    ["~ monthly from 1300-01", '"1300-01"'],
    ["~ monthly from 0999-01-01", '"0999-01-01"'],
    ["~ monthly from 999-01-01", '"999-01-01"'],
    ["~ monthly from 0024-01-01", '"0024-01-01"'],
    ["~ monthly from 10000-01-01", '"10000-01-01"'],
    ["~ monthly from 10000-01", '"10000-01"'],
    ["~ monthly from 1399/12/31", '"1399/12/31"'],
  ])("refuses %j, which ledger refuses, as unread, naming %s", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(`at ${word}: ledger refuses it.`);
  });

  // Each checked on ledger 3.4.1: `bal` reads these, but its budget report fails or never ends.
  it.each([
    ["~ every 0 months", '"every 0 months"'],
    ["~ every 0 days", '"every 0 days"'],
    ["~ every 00 months", '"every 00 months"'],
    ["~ every 000 weeks", '"every 000 weeks"'],
    ["~ monthly in 32", '"32"'],
    ["~ monthly in 1300", '"1300"'],
    ["~ monthly in 1399", '"1399"'],
    ["~ monthly to 1300", '"1300"'],
    ["~ monthly in 10000", '"10000"'],
    ["~ monthly in 65535", '"65535"'],
    ["~ biweekly in 1300", '"1300"'],
    // A year-long interval from 9998 after 1 January: its second year ends in 10000.
    ["~ yearly from 9998-06-15", '"9998-06-15"'],
    ["~ yearly from 9998-01-02", '"9998-01-02"'],
    ["~ yearly from 9998-12-31", '"9998-12-31"'],
    ["~ yearly from 9998-06", '"9998-06"'],
    ["~ yearly in 9998-06", '"9998-06"'],
    ["~ yearly since 9998-02-01", '"9998-02-01"'],
    ["~ yearly from 9998-06-15 to 9999-01-01", '"9998-06-15"'],
    ["~ yearly from 9998-06-15 until 9999", '"9998-06-15"'],
    ["~ yearly from 9998/6/15", '"9998/6/15"'],
    ["~ every year from 9998-06-15", '"9998-06-15"'],
    ["~ monthly yearly from 9998-06-15", '"9998-06-15"'],
    // A week-long interval that begins less than one interval after 1400-01-01.
    ["~ weekly from 1400-01-01", '"1400-01-01"'],
    ["~ weekly from 1400-01-07", '"1400-01-07"'],
    ["~ weekly in 1400", '"1400"'],
    ["~ weekly in 1400-01", '"1400-01"'],
    ["~ weekly since 1400", '"1400"'],
    ["~ weekly from 1400-01-01 to 1400-06-01", '"1400-01-01"'],
    ["~ every week from 1400-01-01", '"1400-01-01"'],
    ["~ biweekly from 1400-01-01", '"1400-01-01"'],
    ["~ biweekly from 1400-01-14", '"1400-01-14"'],
    ["~ every 2 weeks from 1400-01-01", '"1400-01-01"'],
    ["~ 1400-01-01 biweekly", '"1400-01-01"'],
    ["~ every 3 weeks from 1400-01-21", '"1400-01-21"'],
    ["~ every 4 weeks from 1400-01-28", '"1400-01-28"'],
    ["~ every 52 weeks from 1400-06-01", '"1400-06-01"'],
    ["~ weekly from jan 1400", '"jan 1400"'],
    ["~ weekly from january 1400", '"january 1400"'],
    ["~ weekly since jan 1400", '"jan 1400"'],
    ["~ every 2 weeks from jan 1400", '"jan 1400"'],
    ["~ biweekly from jan 1400", '"jan 1400"'],
    ["~ every 5 weeks from feb 1400", '"feb 1400"'],
    ["~ weekly in jan 1400", '"jan 1400"'],
    ["~ weekly jan 1400", '"jan 1400"'],
    ["~ yearly from jun 9998", '"jun 9998"'],
    ["~ yearly from june 9998", '"june 9998"'],
    ["~ yearly from dec 9998", '"dec 9998"'],
  ])(
    "refuses %j, whose budget ledger cannot report, as unread, naming %s",
    async (header, word) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/unread-period");
      expect(found?.message).toContain(
        `at ${word}: ledger reads it, but ledger's budget report fails on it.`,
      );
    },
  );

  // ledgerlib refuses these though ledger reads and budgets some of them: a number from 1 to 31,
  // which ledger reads as a day of the month, and a begin in 9999 with no end there. ledger's
  // budget fails on others, such as `in 9999` and `from 9999-12-31`.
  it.each([
    ["~ monthly in 1", '"1"'],
    ["~ monthly in 24", '"24"'],
    ["~ monthly in 31", '"31"'],
    ["~ monthly in 9999", '"9999"'],
    ["~ monthly in 9999-12", '"9999-12"'],
    ["~ monthly in 9999-11", '"9999-11"'],
    ["~ monthly from 9999-12-31", '"9999-12-31"'],
    ["~ monthly from 9999-11", '"9999-11"'],
    ["~ monthly from 9999", '"9999"'],
    ["~ monthly since 9999", '"9999"'],
    ["~ monthly since 9999-06", '"9999-06"'],
    ["~ monthly 9999", '"9999"'],
    ["~ yearly from 9999", '"9999"'],
    ["~ daily from 9999-12-31", '"9999-12-31"'],
    ["~ weekly from 9999-12-28", '"9999-12-28"'],
    ["~ monthly in jan 9999", '"9999"'],
    ["~ from 9999 monthly", '"9999"'],
    ["~ biweekly from 9999", '"9999"'],
    // ledger reads `from 24 foo`, which ledger's manual does not describe.
    ["~ monthly from 24 foo", '"24"'],
    ["~ monthly 1300 from 2024", '"1300"'],
    ["~ weekly 32 until 2024-06", '"32"'],
  ])(
    "refuses %j, a year or a begin ledgerlib does not read, as unread, naming %s",
    async (header, word) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/unread-period");
      expect(found?.message).toContain(
        `at ${word}: ledgerlib does not read a year outside 1400 to 9999, or a begin in 9999 without an end there; ledger's budget report fails on many such periods.`,
      );
    },
  );

  // Checked on ledger 3.4.1: two intervals from these begins pass 9999. ledger's budget fails on
  // `every 12 months from 9998-01-02` and `every 8 quarters from 9997-06-01`, and reads
  // `every 13 months from 9998-06-01`, `every 6 quarters from 9998-01-01` and
  // `every 53 weeks from 9998-01-01`.
  it.each([
    ["~ every 12 months from 9998-01-02", '"9998-01-02"'],
    ["~ every 8 quarters from 9997-06-01", '"9997-06-01"'],
    ["~ every 13 months from 9998-06-01", '"9998-06-01"'],
    ["~ every 6 quarters from 9998-01-01", '"9998-01-01"'],
    ["~ every 53 weeks from 9998-01-01", '"9998-01-01"'],
    // ledger's budget fails on these, and reads `every 2 years from 9997-01-01`.
    ["~ every 2 years from 9998", '"9998"'],
    ["~ every 2 years from 9996-01-02", '"9996-01-02"'],
    ["~ every 3 years from 9994-01-02", '"9994-01-02"'],
    ["~ every 2 years from 9997-01-01", '"9997-01-01"'],
    ["~ every 2 years from jan 9997", '"jan 9997"'],
    // A date alone or after `in` beside an end, which ledger budgets.
    ["~ yearly in 9998-06 to 9999-06", '"9998-06"'],
    ["~ every 13 months from jun 9998", '"jun 9998"'],
    // A begin ledgerlib does not date beside a date near 9999, which ledger here budgets.
    ["~ yearly in 9998-06-15 from 1 month ago", '"9998-06-15"'],
    ["~ every 2 years from monday 9997", '"9997"'],
  ])("refuses %j, whose second interval ends after 9999, as unread", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      `at ${word}: ledgerlib does not read a period whose second interval ends after 9999; ledger's budget report fails on many such periods.`,
    );
  });

  // Checked on ledger 3.4.1: it looks back from a week-long interval's begin, so its budget fails
  // on `weekly from 1400-01-12`, `biweekly from 1400-01-20` and `every 3 weeks from 1400-01-25`,
  // and reads `weekly from 1400-01-13`, `biweekly from 1400-01-27`, `every 4 weeks from
  // 1400-02-10` and `every 52 weeks from 1401-06-01`.
  it.each([
    ["~ weekly from 1400-01-08", '"1400-01-08"'],
    ["~ weekly from 1400-01-12", '"1400-01-12"'],
    ["~ weekly from 1400-01-13", '"1400-01-13"'],
    ["~ weekly from 1400-01-14", '"1400-01-14"'],
    ["~ biweekly from 1400-01-20", '"1400-01-20"'],
    ["~ every 2 weeks from 1400-01-27", '"1400-01-27"'],
    ["~ every 3 weeks from 1400-01-25", '"1400-01-25"'],
    ["~ every 4 weeks from 1400-02-10", '"1400-02-10"'],
    ["~ every 52 weeks from 1401-06-01", '"1401-06-01"'],
    // A date alone or after `in` beside an end, which ledger budgets.
    ["~ weekly in 1400 to 1401", '"1400"'],
    ["~ weekly in 1400 to 1400-06-01", '"1400"'],
    ["~ weekly in 1400 until 1402", '"1400"'],
    ["~ weekly 1400 to 1401", '"1400"'],
    // A begin ledgerlib does not date beside a year near 1400, which ledger here budgets.
    ["~ weekly from monday 1400", '"1400"'],
    ["~ every 52 weeks from monday 1401", '"1401"'],
  ])("refuses %j, which begins within two intervals of 1400, as unread", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      `at ${word}: ledgerlib does not read a period of weeks that begins within two intervals of 1400; ledger's budget report fails on many such periods.`,
    );
  });

  // Checked on ledger 3.4.1: its budget fails on `every 4000 years` and `every 60000 weeks` and
  // reads `every 3000 years`, from a journal dated 2024.
  it.each([
    ["~ every 101 years", '"every 101 years"'],
    ["~ every 4000 years", '"every 4000 years"'],
    ["~ every 401 quarters", '"every 401 quarters"'],
    ["~ every 1201 months", '"every 1201 months"'],
    ["~ every 5201 weeks", '"every 5201 weeks"'],
    ["~ every 36501 days", '"every 36501 days"'],
  ])("refuses %j, an interval longer than 100 years, as unread", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      `at ${word}: ledgerlib does not read an interval longer than 100 years; ledger's budget report fails on many such intervals.`,
    );
  });

  // Checked on ledger 3.4.1: it reads these against today's date and refuses `1000 years ago`.
  it.each([
    ["~ monthly from 101 years ago", '"101 years ago"'],
    ["~ monthly from 1000 years ago", '"1000 years ago"'],
    ["~ monthly until 36501 days hence", '"36501 days hence"'],
  ])("refuses %j, a date over 100 years from today, as unread", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      `at ${word}: ledgerlib does not read a date more than 100 years from today; ledger refuses one that falls outside 1400 to 9999.`,
    );
  });

  it("refuses 2/29, which ledger reads only in a leap year, as unread", async () => {
    const [found, ...rest] = await diagnosticsOf(periodic("~ monthly from 2/29"));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      'at "2/29": ledger reads a date without its year in the current year, so it refuses 29 February outside a leap year.',
    );
  });

  // Checked on ledger 3.4.1: it reads the word after a number, a month name or this, next or
  // last whatever it is, so ledgerlib names these as forms the manual does not describe.
  it.each([
    ["~ monthly from 2024 foo", '"foo"'],
    ["~ monthly 2024 2025", '"2025"'],
    ["~ monthly from oct foo", '"foo"'],
    ["~ monthly from this weeks", '"weeks"'],
    ["~ monthly from next 2024", '"2024"'],
    ["~ monthly from this foo", '"foo"'],
    ["~ monthly last", '"last"'],
    ["~ monthly last monday", '"monday"'],
    ["~ monthly 2024-03 10/1", '"10/1"'],
    ["~ monthly last week in 2024", '"in"'],
    ["~ last week yearly in 2024/1/1", '"in"'],
  ])("refuses %j, which ledger's manual does not describe, as unread", async (header, word) => {
    const [found, ...rest] = await diagnosticsOf(periodic(header));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/unread-period");
    expect(found?.message).toContain(
      `at ${word}: ledger's manual describes no period written this way.`,
    );
  });

  it.each([
    "~ every 100 years",
    "~ every 400 quarters",
    "~ every 1200 months",
    "~ every 5200 weeks",
    "~ every 36500 days",
    "~ monthly from 100 years ago",
    "~ monthly from 36500 days hence",
    "~ every 2 years from 9996",
    "~ every 12 months from 9998-01-01",
    "~ monthly from 2024 to oct",
    "~ monthly from mon to fri",
    "~ monthly in 2024 since 2023",
    "~ weekly monthly yearly",
    "~ monthly every week",
    "~ monthly from 1.5",
    "~ monthly from 01999",
    "~ monthly from 0 days ago",
    "~ monthly this month to 2025",
    "~ monthly in last week to 2025",
    "~ monthly last oct to 2025",
    "~ monthly last month to 2025",
    "~ monthly last year from 2024",
    "~ every 2 quarters from 9998-12-01",
    "~ biweekly from 1400-02-05",
    "~ every 3 weeks from 1400-02-15",
    "~ every 10 days from 1400-01-05",
    "~ every 2 days from 1400-01-01 to 1400-03-01",
    "~ every 2 months from 1400-02-15",
    "~ bimonthly from 1400-01-01",
    "~ every 2 years from 1400",
    "~ weekly from feb 1400",
    "~ yearly from jan 9998",
  ])("refuses %j, which ledger reads and budgets, as unsupported", async (header) => {
    expect(await codesOf(periodic(header))).toEqual(["budget/unsupported-period"]);
  });

  // Each checked on ledger 3.4.1, which reads and budgets them: the message names the first form
  // ledgerlib does not read, and why when the form alone is not it.
  it.each([
    ["~ monthly from 2024.01.01 until 1 week hence", '"2024.01.01", which'],
    ["~ monthly from 2024-01/01 until 1 week hence", '"2024-01/01", which'],
    ["~ monthly from 2024-01-1 until 1 week hence", '"2024-01-1", which'],
    ["~ monthly from 10/1 until 1 week hence", '"10/1", which'],
    ["~ monthly from 3 days ago", '"ago", which'],
    ["~ monthly weekly", '"weekly" as a second interval, which'],
    ["~ in 2024 monthly", '"monthly" after its dates, which'],
    ["~ monthly in 2024 to 2025", '"in" beside another bound, which'],
    [
      "~ monthly from 2024-03-01 until 2024-02-01",
      '"until 2024-02-01", an end before its begin, which',
    ],
  ])("names the first unsupported form of %j as %s", async (header, form) => {
    const [found] = await diagnosticsOf(periodic(header));
    expect(found?.message).toContain(`uses ${form} ledger reads and ledgerlib does not.`);
  });

  it("names a periodic transaction with no period", async () => {
    const [found] = await diagnosticsOf(periodic("~"));
    expect(found?.message).toBe(
      "This periodic transaction has no period. Write one with an interval after the ~, such as ~ monthly.",
    );
  });

  it.each(["~ oct", "~ from oct", "~ from oct to nov", "~ this month", "~ from 2024 to oct"])(
    "refuses %j, which has no interval, so ledger cannot budget it",
    async (header) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/no-interval");
    },
  );

  it.each([
    "~ monthly from 9999-01-01 to 9999-06-01",
    "~ monthly from 9999-01-01 until 9999-12-31",
    "~ monthly until 9999",
    "~ monthly until 9999-12-31",
    "~ monthly to 9999-12",
    "~ monthly from 1400",
    "~ monthly to 1400-01-01",
    "~ monthly from 9998-12-15",
    "~ quarterly from 9998-11-15",
    "~ yearly from 9998",
    "~ yearly from 9998-01-01",
    "~ weekly from 1400-01-15",
    "~ daily from 1400-01-01 to 1400-02-01",
    "~ quarterly from 1400-01-01",
    "~ yearly from 1400-01-01",
  ])("reads %j, which ledger's budget reads too", async (header) => {
    expect(await codesOf(periodic(header))).toEqual([]);
  });

  it("spans the period after a tab between the ~ and the period", async () => {
    const [found] = await diagnosticsOf(periodic("~\tbiweekly"));
    expect(found?.code).toBe("budget/unsupported-period");
    expect(found?.text).toBe("biweekly");
  });

  it.each([
    "~ monthly\f",
    "~ monthly\v",
    "~ monthly 2024",
    "~ monthly 2024-03",
    "~ monthly from 2024/01",
  ])("reads %j, as ledger does", async (header) => {
    expect(await codesOf(periodic(header))).toEqual([]);
  });

  it.each(["~", "~   ", "~ 2024-02", "~ from 2024-02 to 2024-04", "~ in 2024", "~ until 2025"])(
    "refuses %j, which has no interval",
    async (header) => {
      const [found, ...rest] = await diagnosticsOf(periodic(header));
      expect(rest).toEqual([]);
      expect(found?.code).toBe("budget/no-interval");
      expect(found?.severity).toBe("error");
      expect(found?.text).toBe(header.trimEnd());
    },
  );

  // Ledger budgets the period and ledgerlib does not, so the rule may be lowered to a warning
  // but never turned off.
  it("reports at the severity a config sets, and refuses a config that turns it off", async () => {
    const source = periodic("~ biweekly");
    expect(
      (await diagnosticsOf(source, { "budget/unsupported-period": "warning" })).map(
        (found) => found.severity,
      ),
    ).toEqual(["warning"]);
    await expect(diagnosticsOf(source, { "budget/unsupported-period": "off" })).rejects.toThrow(
      HostConfigError,
    );
  });
});

// The verdict without the words the period and its begin are written in: read, or the rule and
// the reason ledgerlib gives.
const verdictOf = async (header: string): Promise<string> => {
  const found = await diagnosticsOf(periodic(header));
  const unread = found.find(({ code }) => code === "budget/unread-period");
  if (unread !== undefined) {
    return unread.message.replace(/^.*?: /u, "").split(". Write")[0] ?? "";
  }
  const other = found.find(({ code }) => code !== "budget/unsupported-period");
  return other?.code ?? "read";
};

describe("budgetPlugin begins", () => {
  // Each spelling of one begin must get one verdict, so no spelling slips past a check another meets.
  const spellings = [
    ["jan 1400", "january 1400", "1400-01", "1400/01/01", "1400-01-01", "1400.1.1"],
    ["feb 1400", "february 1400", "1400-02", "1400/2/1", "1400-02-01"],
    ["jun 9998", "june 9998", "9998-06", "9998/6/1", "9998-06-01"],
    ["dec 9998", "december 9998", "9998-12", "9998-12-01"],
    ["jan 9997", "january 9997", "9997-01", "9997-01-01"],
  ];
  const intervals = [
    "weekly",
    "biweekly",
    "every 5 weeks",
    "every 3 days",
    "monthly",
    "every 13 months",
    "quarterly",
    "yearly",
    "every 2 years",
  ];
  it.each(intervals.flatMap((interval) => spellings.map((group) => [interval, group] as const)))(
    "gives %s from each spelling of %j one verdict",
    async (interval, group) => {
      const verdicts = await Promise.all(
        group.map((begin) => verdictOf(`~ ${interval} from ${begin}`)),
      );
      expect(new Set(verdicts)).toEqual(new Set([verdicts[0]]));
    },
  );
});

describe("budgetPlugin rules", () => {
  // Checked on ledger 3.4.1: it fails its budget report on `~ 2024-02` and budgets `~ 2027`.
  it("says ledger fails most budgets of a period with no interval, not every one", () => {
    expect(budgetPlugin.rules["no-interval"]?.description).toBe(
      "A periodic transaction's period has no interval, such as monthly, so no budget can repeat it; ledger's budget report fails on most such periods, though it budgets one whose begin is still to come.",
    );
  });
});

describe("budgetPlugin postings", () => {
  it.each([
    ["  Expenses:Food  10 ACME @ 10 SGD", "@ 10 SGD"],
    ["  Expenses:Food  10 ACME @@ 100 SGD", "@@ 100 SGD"],
    ["  Expenses:Food  10 ACME {10 SGD}", "{10 SGD}"],
    ["  Expenses:Food  10 ACME [2024-01-01]", "[2024-01-01]"],
    ["  Expenses:Food  10 ACME (note)", "(note)"],
  ])("refuses a periodic posting written %j", async (posting) => {
    const [found, ...rest] = await diagnosticsOf(periodic("~ monthly", posting));
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/annotated-posting");
    expect(found?.severity).toBe("error");
    expect(found?.text).toBe(`${posting}\n`);
  });

  it("reports each periodic transaction's diagnostics, in file order", async () => {
    const source = [
      periodic("~ biweekly"),
      "2024-01-01 Example\n  Expenses:Food  10 ACME @ 10 SGD\n  Assets:Cash\n",
      periodic("~", "  Expenses:Food  10 ACME @ 10 SGD"),
    ].join("\n");
    expect(await codesOf(source)).toEqual([
      "budget/unsupported-period",
      "budget/no-interval",
      "budget/annotated-posting",
    ]);
  });

  it("refuses a periodic transaction whose only posting leaves out its amount", async () => {
    const [found, ...rest] = await diagnosticsOf("~ monthly\n  Expenses:Food\n");
    expect(rest).toEqual([]);
    expect(found?.code).toBe("budget/empty-posting");
    expect(found?.severity).toBe("error");
    expect(found?.text).toBe("  Expenses:Food\n");
    expect(found?.message).toContain("Cannot negate an uninitialized amount");
  });

  it("reads a first posting without an amount that another posting's amount fills", async () => {
    expect(await codesOf("~ monthly\n  Assets:Cash\n  Expenses:Food  USD 10\n")).toEqual([]);
  });

  it.each([
    "~ monthly\n  Expenses:Food  USD 0\n  Assets:Cash\n",
    "~ monthly\n  Expenses:Food  USD 100\n  Expenses:Food  USD -100\n  Assets:Cash\n",
    "~ monthly\n  Expenses:Food  USD 0\n",
  ])("reads a posting that budgets zero, as ledger does: %j", async (source) => {
    expect(await codesOf(source)).toEqual([]);
  });

  it("reads nothing in a journal without periodic transactions", async () => {
    expect(
      await codesOf("2024-01-01 Example\n  Expenses:Food  10 ACME @ 10 SGD\n  Assets:Cash\n"),
    ).toEqual([]);
  });
});
