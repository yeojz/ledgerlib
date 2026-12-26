import { parse } from "@ledgerlib/core";
import type { EntryView, JournalTables } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { formatJournal } from "./format-journal.js";
import type { FormatStyle } from "./format-style.js";

const four: FormatStyle = { indent: 4 };
const format = (source: string, style: FormatStyle = four) =>
  formatJournal(parse(source).tables, style);

// What ledger reads from each entry, without the whitespace formatting may change.
function meaningOf(tables: JournalTables): unknown[] {
  return tables.entries.map((entry: EntryView) => {
    if (entry.kind !== "transaction" && entry.kind !== "periodic-transaction") {
      return { kind: entry.kind, text: entry.text };
    }
    return {
      ...(entry.kind === "transaction"
        ? { date: entry.date, status: entry.status, code: entry.code, payee: entry.payee }
        : { period: entry.period }),
      comments: entry.comments.map(({ text }) => text),
      postings: entry.postings.map((posting) => ({
        account: posting.account,
        amount: posting.amount?.text,
        lotPrice: posting.lot?.price?.amount.text,
        lotFixated: posting.lot?.price?.fixated,
        lotDate: posting.lot?.date,
        lotNote: posting.lot?.note,
        cost: posting.cost?.amount.text,
        comments: posting.comments.map(({ text }) => text),
      })),
    };
  });
}

describe("formatJournal", () => {
  it("indents postings and note lines by the style's indent", () => {
    const source =
      "2024-01-01 * Opening\n  ; Source: bank\n\tAssets:Bank:Checking  1,000.00 USD\n        ; Checked: yes\n  Equity:Opening\n";
    expect(format(source, { indent: 2 })).toBe(
      "2024-01-01 * Opening\n  ; Source: bank\n  Assets:Bank:Checking  1,000.00 USD\n  ; Checked: yes\n  Equity:Opening\n",
    );
  });

  it("puts exactly two spaces before an amount when the style has no amount column", () => {
    expect(
      format("2024-01-01 Lunch\n    Expenses:Food          12.00 USD\n    Assets:Bank:Checking\n"),
    ).toBe("2024-01-01 Lunch\n    Expenses:Food  12.00 USD\n    Assets:Bank:Checking\n");
  });

  it("ends each amount at the amount column, whatever the commodity's placement", () => {
    const source =
      "2024-01-01 Lunch\n  Expenses:Food  $12.00\n  Expenses:Drinks  3.50 USD\n  Assets:Bank:Checking  $-15.50\n";
    expect(format(source, { indent: 4, amountColumn: 40 })).toBe(
      [
        "2024-01-01 Lunch",
        "    Expenses:Food                 $12.00",
        "    Expenses:Drinks             3.50 USD",
        "    Assets:Bank:Checking         $-15.50",
        "",
      ].join("\n"),
    );
  });

  it("keeps two spaces before an amount whose account overflows the column", () => {
    const source =
      "2024-01-01 Rent\n    Expenses:Housing:Rent:Apartment:Monthly  500 USD\n    Assets:Bank:Checking\n";
    expect(format(source, { indent: 4, amountColumn: 20 })).toBe(source);
  });

  it("measures the column in display width, so wide letters take two columns", () => {
    const source = "2024-01-01 Tea\n    Expenses:茶  5 USD\n    Assets:Bank:Checking\n";
    expect(format(source, { indent: 4, amountColumn: 24 })).toBe(
      "2024-01-01 Tea\n    Expenses:茶    5 USD\n    Assets:Bank:Checking\n",
    );
  });

  it("keeps an amount written one space after its account, which ledger reads as part of the account", () => {
    const source = "2024-01-01 Lunch\n    Expenses:Food 12 USD  12 USD\n    Assets:Bank:Checking\n";
    const formatted = format(source, { indent: 4, amountColumn: 40 });
    expect(formatted).toBe(
      "2024-01-01 Lunch\n    Expenses:Food 12 USD          12 USD\n    Assets:Bank:Checking\n",
    );
    expect(parse(formatted).tables.entries[0]).toMatchObject({
      postings: [{ account: "Expenses:Food 12 USD" }, { account: "Assets:Bank:Checking" }],
    });
  });

  it("keeps a cost and a lot annotation as written, moving only the blanks before the amount", () => {
    const source =
      "2024-01-01 Buy shares\n  Assets:Brokerage   10 ACME  {$5.00}   [2024-01-01]  @  $6.00  ; lot one\n  Assets:Bank:Checking\n";
    expect(format(source, { indent: 4, amountColumn: 32 })).toBe(
      "2024-01-01 Buy shares\n    Assets:Brokerage     10 ACME  {$5.00}   [2024-01-01]  @  $6.00  ; lot one\n    Assets:Bank:Checking\n",
    );
  });

  it("puts one space between the date, status, code and payee, and keeps the payee and the blanks before its note", () => {
    const source =
      "2024-01-01   !   (102)\tCorner  Shop   Ltd\t ; paid in cash\n    Expenses:Food  12 USD\n    Assets:Bank:Checking\n";
    expect(format(source)).toBe(
      "2024-01-01 ! (102) Corner  Shop   Ltd\t ; paid in cash\n    Expenses:Food  12 USD\n    Assets:Bank:Checking\n",
    );
  });

  it("keeps the blanks before the note of a header with a status or code and no payee", () => {
    const source =
      "2024-01-03 * (12)  ; note\n    Expenses:Food  12 USD\n    Assets:Bank:Checking\n";
    expect(format(source, { indent: 4, amountColumn: 40 }).split("\n")[0]).toBe(
      "2024-01-03 * (12)  ; note",
    );
  });

  it("leaves the blanks before the note of a posting with an elided amount, since only an amount moves", () => {
    const source =
      "2024-01-03 Lunch\n    Expenses:Food  12 USD\n    Assets:Bank:Checking   ; note\n";
    expect(format(source, { indent: 4, amountColumn: 40 }).split("\n")[2]).toBe(
      "    Assets:Bank:Checking   ; note",
    );
  });

  it("drops blanks at the end of header, posting and note lines, but never inside a comment", () => {
    const source =
      "2024-01-01 Lunch   \n    Expenses:Food  12 USD  \n    ; Note: kept   \n    Assets:Bank:Checking\t\n";
    const formatted = format(source);
    expect(formatted).toBe(
      "2024-01-01 Lunch\n    Expenses:Food  12 USD\n    ; Note: kept   \n    Assets:Bank:Checking\n",
    );
  });

  it("shrinks runs of blank lines between entries to one, and adds none", () => {
    const source =
      "account Assets:Bank:Checking\naccount Equity:Opening\n\n\n   \n2024-01-01 Opening\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n\n\n";
    expect(format(source)).toBe(
      "account Assets:Bank:Checking\naccount Equity:Opening\n\n2024-01-01 Opening\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n\n",
    );
  });

  it("keeps directives, comments, comment blocks and price lines byte for byte", () => {
    const source = [
      "; A comment   ",
      "comment",
      "   anything   at  all  ",
      "end comment",
      "commodity USD",
      "    format 1,000.00 USD",
      "account Assets:Bank:Checking   ",
      "P 2024-01-01   ACME   $5.00",
      "",
    ].join("\n");
    expect(format(source, { indent: 2, amountColumn: 30 })).toBe(source);
  });

  it("keeps an invalid entry byte for byte", () => {
    const source =
      "2024-13-01   Bad date\n      Expenses:Food    12 USD   \n  Assets:Bank:Checking\n\n2024-01-02   Lunch\n  Expenses:Food    12 USD\n  Assets:Bank:Checking\n";
    expect(format(source)).toBe(
      "2024-13-01   Bad date\n      Expenses:Food    12 USD   \n  Assets:Bank:Checking\n\n2024-01-02 Lunch\n    Expenses:Food  12 USD\n    Assets:Bank:Checking\n",
    );
  });

  it("keeps the line endings the journal wrote", () => {
    const source = "2024-01-01  Lunch\r\n  Expenses:Food    12 USD\r\n  Assets:Bank:Checking\r\n";
    expect(format(source)).toBe(
      "2024-01-01 Lunch\r\n    Expenses:Food  12 USD\r\n    Assets:Bank:Checking\r\n",
    );
  });

  it("keeps a last line that has no line ending", () => {
    expect(format("2024-01-01 Lunch\n  Expenses:Food  12 USD\n  Assets:Bank:Checking")).toBe(
      "2024-01-01 Lunch\n    Expenses:Food  12 USD\n    Assets:Bank:Checking",
    );
  });

  it("reads back as the same entries, and changes nothing the second time", () => {
    const source = [
      "#ledgerlib option format indent 2",
      "#ledgerlib option format amount-column 44",
      "",
      "",
      "2024/01/01 *  (7)  Corner  Shop  ; Shop: corner",
      "      ; :weekly:",
      "\tExpenses:Food    $12.00 ; Category: food",
      "   Assets:Brokerage  10 ACME {=$5.00} [2024-01-01] (lot) @@ $60.00",
      "      Assets:Bank:Checking",
      "",
    ].join("\n");
    const style: FormatStyle = { indent: 2, amountColumn: 44 };
    const once = format(source, style);
    const parsed = parse(once);
    expect(parsed.diagnostics).toEqual([]);
    expect(meaningOf(parsed.tables)).toEqual(meaningOf(parse(source).tables));
    expect(format(once, style)).toBe(once);
  });
});

// A periodic transaction's postings are laid out as a transaction's; its header keeps the `~`
// and the period as written, losing only the blanks at its end.
describe("formatJournal on periodic transactions", () => {
  const source = [
    "~   monthly from 2024-03   ",
    "  ; Kind: invented",
    "\tExpenses:Food   200.00 SGD  ; Note: groceries",
    "      Assets:Bank:Checking   ",
    "",
    "",
    "",
    "~yearly",
    " Expenses:Insurance  SGD 600.00",
    " Assets:Bank:Checking",
    "",
  ].join("\n");

  it("indents its postings and note lines and keeps its header's words", () => {
    expect(format(source)).toBe(
      [
        "~   monthly from 2024-03",
        "    ; Kind: invented",
        "    Expenses:Food  200.00 SGD  ; Note: groceries",
        "    Assets:Bank:Checking",
        "",
        "~yearly",
        "    Expenses:Insurance  SGD 600.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
  });

  it("ends each amount at the amount column", () => {
    expect(format(source, { indent: 2, amountColumn: 36 }).split("\n")).toEqual([
      "~   monthly from 2024-03",
      "  ; Kind: invented",
      "  Expenses:Food           200.00 SGD  ; Note: groceries",
      "  Assets:Bank:Checking",
      "",
      "~yearly",
      "  Expenses:Insurance      SGD 600.00",
      "  Assets:Bank:Checking",
      "",
    ]);
  });

  it("keeps what ledger reads, and formatting again changes nothing", () => {
    const once = format(source);
    expect(meaningOf(parse(once).tables)).toEqual(meaningOf(parse(source).tables));
    expect(format(once)).toBe(once);
  });

  it("lays out the transactions around it as before", () => {
    const mixed = `2024-01-01 Example\n Expenses:Food  1 SGD\n Assets:Cash\n\n${source}\n2024-01-02 Example\n Expenses:Food  2 SGD\n Assets:Cash\n`;
    expect(format(mixed)).toBe(
      `2024-01-01 Example\n    Expenses:Food  1 SGD\n    Assets:Cash\n\n${format(source)}\n2024-01-02 Example\n    Expenses:Food  2 SGD\n    Assets:Cash\n`,
    );
  });
});
