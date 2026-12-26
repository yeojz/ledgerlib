import { describe, expect, it } from "vitest";
import {
  ledgerCsvFormat,
  ledgerDecimalMarkOf,
  parseCsv,
  parseDecimal,
  parseLedgerCsv,
  parseNameList,
} from "./ledger-csv.js";

// Captured from `ledger csv --csv-format <ledgerCsvFormat>` (3.4.1-20251025) on a scratch journal.
const realCsv = [
  '"1","2024/03/01","","Grocery Store ; weekly shop","Expenses:Groceries","EUR","50","",""',
  '"1","2024/03/01","","Grocery Store ; weekly shop","Assets:Bank:Savings","EUR","-50","",""',
  '"5","2024/03/02","","Greengrocer","Expenses:Groceries","EUR","33","*"," bought for the party\\n second note line"',
  '"5","2024/03/02","","Greengrocer","Assets:Bank:Savings","EUR","-33","*"," bought for the party\\n second note line"',
  '"11","2024/03/03","","Mixed","Assets:Bank:Checking","EUR","100","",""',
  '"11","2024/03/03","","Mixed","Assets:Bank:Savings","$","50","",""',
  '"11","2024/03/03","","Mixed","Equity:Opening","$","-50","",""',
  '"11","2024/03/03","","Mixed","Equity:Opening","EUR","-100","",""',
  "",
].join("\n");

// Captured the same way from fixtures/accepted/22-quotes-and-backslashes.journal, Expenses rows only.
const quotedCsv = [
  '"1","2024/05/01","","Say ""hi"", ok","Expenses:Gifts","EUR","10","",""',
  '"5","2024/05/02","Q""1","Odd "" quote","Expenses:Gifts","EUR","11","*",""',
  '"9","2024/05/03","","Back\\slash, shop","Expenses:Gifts","EUR","12","",""',
  '"13","2024/05/04","","Ends in backslash\\","Expenses:Gifts","EUR","13","",""',
  '"17","2024/05/05","","Both \\"" mixed, ""x""\\","Expenses:Gifts","EUR","14","",""',
  '"21","2024/05/06","","Trailing quote""","Expenses:Gifts","EUR","15",""," note with ""quote"" and \\ back"',
  "",
].join("\n");

describe("ledgerCsvFormat", () => {
  it("quotes every column the RFC 4180 way", () => {
    // ledger's plain `quoted` writes an embedded quote as a backslash and a quote, which a
    // payee ending in a backslash makes ambiguous.
    expect(ledgerCsvFormat).not.toMatch(/\bquoted\(/);
    expect(ledgerCsvFormat.match(/\bquoted_rfc\(/g)).toHaveLength(9);
  });
});

describe("parseCsv", () => {
  it("reads quoted fields with commas, doubled quotes and newlines", () => {
    expect(parseCsv('"a,b","say ""hi""","line one\nline two"\n"c","d","e"\n')).toEqual([
      ["a,b", 'say "hi"', "line one\nline two"],
      ["c", "d", "e"],
    ]);
  });

  it("keeps empty fields", () => {
    expect(parseCsv('"","x",""\n')).toEqual([["", "x", ""]]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('"open')).toThrow("quoted field");
  });
});

describe("ledgerDecimalMarkOf", () => {
  it("is a comma for a journal holding ledger's --decimal-comma line, as ledger reads it", () => {
    expect(ledgerDecimalMarkOf("--decimal-comma\n\n2024-01-01 A\n")).toBe(",");
    expect(ledgerDecimalMarkOf("; note\r\n--decimal-comma \r\n")).toBe(",");
  });

  it("is a full stop otherwise", () => {
    expect(ledgerDecimalMarkOf("2024-01-01 A\n    Expenses:Food  1.50 EUR\n")).toBe(".");
    expect(ledgerDecimalMarkOf("; --decimal-comma\n")).toBe(".");
  });
});

describe("parseDecimal", () => {
  it("reads quantity and scale exactly", () => {
    expect(parseDecimal("1234567.89", ".")).toEqual({ quantity: 123456789n, scale: 2 });
    expect(parseDecimal("-2.5", ".")).toEqual({ quantity: -25n, scale: 1 });
    expect(parseDecimal("2400", ".")).toEqual({ quantity: 2400n, scale: 0 });
  });

  it("keeps digits beyond double precision", () => {
    expect(parseDecimal("12345678901234567890.123456789", ".").quantity).toBe(
      12345678901234567890123456789n,
    );
  });

  it("reads a decimal comma, as ledger writes quantities under --decimal-comma", () => {
    expect(parseDecimal("-1000,5", ",")).toEqual({ quantity: -10005n, scale: 1 });
    expect(parseDecimal("125", ",")).toEqual({ quantity: 125n, scale: 0 });
    expect(() => parseDecimal("12.5", ",")).toThrow("plain decimal");
    expect(() => parseDecimal("1.000,5", ",")).toThrow("plain decimal");
  });

  it("rejects group marks and exponents", () => {
    expect(() => parseDecimal("1,000.00", ".")).toThrow("plain decimal");
    expect(() => parseDecimal("1e3", ".")).toThrow("plain decimal");
  });
});

// Captured from `ledger csv --csv-format <ledgerCsvFormat>` (3.4.1-20251025) on a journal whose
// first line is --decimal-comma.
const decimalCommaCsv = [
  '"3","2024/01/01","","Opening balance","Assets:Bank:Checking","EUR","1000","",""',
  '"3","2024/01/01","","Opening balance","Equity:Opening","EUR","-1000","",""',
  '"7","2024/01/02","","Grocer","Expenses:Food","EUR","12,5","",""',
  '"7","2024/01/02","","Grocer","Assets:Bank:Checking","EUR","-12,5","",""',
  "",
].join("\n");

describe("parseLedgerCsv", () => {
  it("reads the quantities of a decimal-comma journal with its decimal mark", () => {
    const postings = parseLedgerCsv(decimalCommaCsv, ",");
    expect(postings.map(({ quantity, scale }) => ({ quantity, scale }))).toEqual([
      { quantity: 1000n, scale: 0 },
      { quantity: -1000n, scale: 0 },
      { quantity: 125n, scale: 1 },
      { quantity: -125n, scale: 1 },
    ]);
  });

  it("turns real ledger rows into postings carrying their transaction line", () => {
    const postings = parseLedgerCsv(realCsv, ".");
    expect(postings).toHaveLength(8);
    expect(postings[1]).toEqual({
      line: 1,
      date: { year: 2024, month: 3, day: 1 },
      status: "uncleared",
      code: "",
      payee: "Grocery Store ; weekly shop",
      account: "Assets:Bank:Savings",
      commodity: "EUR",
      quantity: -50n,
      scale: 0,
    });
    expect(postings[2]?.status).toBe("cleared");
    expect(postings[2]?.line).toBe(5);
  });

  it("keeps both rows of an elision that balances two commodities", () => {
    const rows = parseLedgerCsv(realCsv, ".").filter((posting) => posting.line === 11);
    expect(rows.map((row) => `${row.account} ${row.quantity} ${row.commodity}`)).toEqual([
      "Assets:Bank:Checking 100 EUR",
      "Assets:Bank:Savings 50 $",
      "Equity:Opening -50 $",
      "Equity:Opening -100 EUR",
    ]);
  });

  it("reads payees and codes holding quotes, commas and backslashes", () => {
    const postings = parseLedgerCsv(quotedCsv, ".");
    expect(postings.map((posting) => posting.payee)).toEqual([
      'Say "hi", ok',
      'Odd " quote',
      "Back\\slash, shop",
      "Ends in backslash\\",
      'Both \\" mixed, "x"\\',
      'Trailing quote"',
    ]);
    expect(postings[1]?.code).toBe('Q"1');
    expect(postings[5]?.quantity).toBe(15n);
  });

  it("maps the pending marker", () => {
    const [posting] = parseLedgerCsv(
      '"3","2024/02/03","ATM","Cash","Assets:Cash","EUR","200","!",""\n',
      ".",
    );
    expect(posting?.status).toBe("pending");
  });

  it("keeps the code column without parentheses", () => {
    const [posting] = parseLedgerCsv(
      '"3","2024/02/03","A1","Cash","Assets:Cash","EUR","200","",""\n',
      ".",
    );
    expect(posting?.code).toBe("A1");
  });

  it("rejects a row with the wrong column count", () => {
    expect(() => parseLedgerCsv('"2024/02/03","x"\n', ".")).toThrow("columns");
  });
});

describe("parseNameList", () => {
  it("reads one name per line as a set", () => {
    expect(parseNameList("$\nEUR\n")).toEqual(["$", "EUR"]);
    expect(parseNameList("")).toEqual([]);
  });
});
