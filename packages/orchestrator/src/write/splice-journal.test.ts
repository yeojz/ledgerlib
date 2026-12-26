import { parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { findDeclaration, insertDeclaration } from "./splice-journal.js";

/*
 * Where a declaration goes, pinned on the splice itself so the cases a write never reaches
 * through the orchestrator are covered too: a journal with an invalid entry refuses every write,
 * but the placement must still read past one the same way.
 */

function declare(text: string, keyword: "account" | "commodity", name: string): string {
  return insertDeclaration({ tables: parse(text).tables, keyword, name });
}

function found(
  text: string,
  keyword: "account" | "commodity",
  name: string,
): "same" | "different" | "none" {
  return findDeclaration({ tables: parse(text).tables, keyword, name });
}

const grocer =
  "2024-01-03 Example Grocer\n    Expenses:Food  25.00 USD\n    Assets:Bank:Checking\n";

describe("insertDeclaration", () => {
  it("writes the line alone into an empty journal", () => {
    expect(declare("", "account", "Assets:Bank:Checking")).toBe("account Assets:Bank:Checking\n");
  });

  it("declares a name declared with the other keyword", () => {
    expect(found("account USD\n", "commodity", "USD")).toBe("none");
    expect(declare("account USD\n", "commodity", "USD")).toBe("account USD\n\ncommodity USD\n");
  });

  it("leaves a comment separated by a blank line where it is", () => {
    const text = `; Groceries\n\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `; Groceries\n\naccount Expenses:Rent\n\n${grocer}`,
    );
  });

  it("goes below ledgerlib lines directly over the first transaction, taking only the comments below them", () => {
    const text = `#ledgerlib plugin uses format\n#ledgerlib option format indent 4\n; groceries\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `#ledgerlib plugin uses format\n#ledgerlib option format indent 4\naccount Expenses:Rent\n\n; groceries\n${grocer}`,
    );
  });

  it("stops below a ledgerlib line that holds a carriage return, as the reader counts it one", () => {
    const text = `#ledgerlib\rplugin uses format\n; groceries\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `#ledgerlib\rplugin uses format\naccount Expenses:Rent\n\n; groceries\n${grocer}`,
    );
  });

  it("does not move a comment block above the first transaction", () => {
    const text = `comment\nnot an entry\nend comment\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `comment\nnot an entry\nend comment\naccount Expenses:Rent\n\n${grocer}`,
    );
  });

  it("goes above a first transaction that only an earlier price line precedes", () => {
    const text = `P 2024-01-01 EUR 1.10 USD\n\n${grocer}`;
    expect(declare(text, "account", "Expenses:Food")).toBe(
      `P 2024-01-01 EUR 1.10 USD\n\naccount Expenses:Food\n\n${grocer}`,
    );
  });

  it("finds a commodity's first use in a price line's price", () => {
    const text = `commodity EUR\n\n${grocer}\nP 2024-01-04 EUR 1.10 GBP\n\ncommodity JPY\n`;
    expect(declare(text, "commodity", "GBP")).toBe(text.replace("EUR\n", "EUR\ncommodity GBP\n"));
  });

  it("finds a commodity's first use in a cost", () => {
    const text =
      "commodity USD\n\n2024-01-05 Example Broker\n    Assets:Broker  10 ACME @ 20.00 EUR\n    Assets:Bank:Checking\n\ncommodity GBP\n";
    expect(declare(text, "commodity", "EUR")).toBe(text.replace("USD\n", "USD\ncommodity EUR\n"));
  });

  it("finds a commodity's first use in a lot price", () => {
    const text =
      "commodity USD\n\n2024-01-05 Example Broker\n    Assets:Broker  -5 ACME {20.00 EUR}\n    Assets:Bank:Checking\n\ncommodity GBP\n";
    expect(declare(text, "commodity", "EUR")).toBe(text.replace("USD\n", "USD\ncommodity EUR\n"));
  });

  it("counts no use among other directives or transactions that do not name it", () => {
    const text = `account Assets:Bank:Checking\n\n${grocer}\naccount Expenses:Rent\n`;
    expect(declare(text, "account", "Income:Salary")).toBe(
      `account Assets:Bank:Checking\n\n${grocer}\naccount Expenses:Rent\naccount Income:Salary\n`,
    );
  });

  describe("with invalid entries", () => {
    it("goes above the first transaction, after an invalid entry before it", () => {
      const text = `2024-13-01 Broken\n    Expenses:Food  1 USD\n\n${grocer}`;
      expect(declare(text, "account", "Expenses:Rent")).toBe(
        `2024-13-01 Broken\n    Expenses:Food  1 USD\n\naccount Expenses:Rent\n\n${grocer}`,
      );
    });

    it("reads no use of a name inside an invalid entry", () => {
      const text = `account Assets:Bank:Checking\n\n2024-13-01 Broken\n    Expenses:Food  1 USD\n    Assets:Bank:Checking\n\naccount Expenses:Rent\n`;
      expect(declare(text, "account", "Expenses:Food")).toBe(`${text}account Expenses:Food\n`);
    });

    it("reads no declaration inside an invalid entry", () => {
      const text = `    account Expenses:Food\n\n${grocer}`;
      expect(declare(text, "account", "Expenses:Food")).toBe(
        `    account Expenses:Food\n\naccount Expenses:Food\n\n${grocer}`,
      );
    });

    it("keeps an invalid entry's text when appending at the end", () => {
      const text = "commodity USD\n\n    stray line\n";
      expect(declare(text, "account", "Expenses:Food")).toBe(
        "commodity USD\n\n    stray line\n\naccount Expenses:Food\n",
      );
    });
  });
});

describe("findDeclaration", () => {
  it("finds the same declaration when the name is declared on a line of its own", () => {
    expect(found("account Assets:Bank:Checking\n", "account", "Assets:Bank:Checking")).toBe("same");
    expect(found("commodity USD", "commodity", "USD")).toBe("same");
    expect(found("account Assets:Bank:Checking\r\n", "account", "Assets:Bank:Checking")).toBe(
      "same",
    );
  });

  it("finds a different declaration when the name is declared with a sub-directive", () => {
    expect(
      found(
        "account Assets:Bank:Checking\n    note Everyday spending\n",
        "account",
        "Assets:Bank:Checking",
      ),
    ).toBe("different");
    expect(found("commodity USD\n    format 1,000.00 USD\n", "commodity", "USD")).toBe("different");
  });

  it("finds a different declaration when the name is declared with a comment", () => {
    expect(
      found(
        "account Assets:Bank:Checking\n    ; Opened in 2020\n",
        "account",
        "Assets:Bank:Checking",
      ),
    ).toBe("different");
  });

  it("finds the same declaration when one of several declarations of the name is bare", () => {
    const text = "account Expenses:Food\n    note Groceries\n\naccount Expenses:Food\n";
    expect(found(text, "account", "Expenses:Food")).toBe("same");
  });

  it("finds none for another name, a name declared under the other keyword, or one inside an invalid entry", () => {
    expect(found("account Expenses:Food\n", "account", "Expenses:Rent")).toBe("none");
    expect(found("commodity USD\n", "account", "USD")).toBe("none");
    expect(found(`    account Expenses:Food\n\n${grocer}`, "account", "Expenses:Food")).toBe(
      "none",
    );
  });
});

// Observed on ledger 3.4.1: --pedantic refuses an undeclared account or commodity in a periodic
// transaction's postings, so a declaration goes above the first periodic transaction using it.
describe("insertDeclaration beside periodic transactions", () => {
  const budget = "~ monthly\n    Expenses:Rent  1000.00 SGD\n    Assets:Bank:Checking\n";
  const declarations = "account Assets:Bank:Checking\n";

  it("goes above a periodic transaction that first uses an account", () => {
    const text = `${declarations}\n${budget}\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `${declarations}account Expenses:Rent\n\n${budget}\n${grocer}`,
    );
  });

  it("goes above a periodic transaction that first uses a commodity", () => {
    const text = `${budget}\n${grocer}`;
    expect(declare(text, "commodity", "SGD")).toBe(`commodity SGD\n\n${budget}\n${grocer}`);
  });

  it("goes above a periodic use, not after a declaration below it", () => {
    const text = `${budget}\n${declarations}\n${grocer}`;
    expect(declare(text, "account", "Expenses:Rent")).toBe(
      `account Expenses:Rent\n\n${budget}\n${declarations}\n${grocer}`,
    );
  });

  it("goes above a periodic transaction at the top, as above a first transaction", () => {
    const text = `${budget}\n${grocer}`;
    expect(declare(text, "account", "Expenses:Food")).toBe(
      `account Expenses:Food\n\n${budget}\n${grocer}`,
    );
  });
});
