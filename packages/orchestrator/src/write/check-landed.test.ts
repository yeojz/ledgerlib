import { parse, parseParts } from "@ledgerlib/core";
import { describe, expect, it, vi } from "vitest";
import { hasLanded, landedStart, type Landing } from "./check-landed.js";

/*
 * Whether a write's entries are entries of their own in the changed journal, pinned on the
 * check itself: text swallowed by a comment block or an invalid entry has not landed.
 */

function landed(text: string, landing: Landing): boolean {
  return hasLanded({ tables: parse(text).tables, landing, isWritten: () => true });
}

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";

function transaction(uuidLine: string): string {
  return `2024-01-03 Example Grocer\n    ${uuidLine}\n    Expenses:Food  25.00 USD\n    Assets:Bank:Checking\n`;
}

describe("hasLanded", () => {
  describe("a declaration", () => {
    const rent: Landing = { kind: "declaration", keyword: "account", name: "Expenses:Rent" };

    it("has landed as a top-level directive with its keyword and name", () => {
      expect(landed("account Expenses:Rent\n", rent)).toBe(true);
      expect(landed("; note\n\naccount Expenses:Food\naccount Expenses:Rent\n", rent)).toBe(true);
    });

    it("has not landed under another keyword or another name", () => {
      expect(landed("commodity Expenses:Rent\n", rent)).toBe(false);
      expect(landed("account Expenses:Rental\n", rent)).toBe(false);
    });

    it("has not landed inside a comment block that is never closed", () => {
      expect(landed("comment\naccount Expenses:Rent\n", rent)).toBe(false);
    });

    it("has not landed when the journal declares the name twice", () => {
      expect(landed("account Expenses:Rent\naccount Expenses:Rent\n", rent)).toBe(false);
    });

    it("has not landed when it is read from a part the write did not change", () => {
      const { tables } = parseParts({
        address: "main.journal",
        text: "include accounts.journal\n",
        includes: new Map([
          [0, [{ address: "accounts.journal", text: "account Expenses:Rent\n" }]],
        ]),
      });
      expect(hasLanded({ tables, landing: rent, isWritten: (reading) => reading === 1 })).toBe(
        true,
      );
      expect(hasLanded({ tables, landing: rent, isWritten: (reading) => reading === 0 })).toBe(
        false,
      );
    });

    it("has not landed inside an invalid entry", () => {
      expect(landed("    stray line\naccount Expenses:Rent\n", rent)).toBe(true);
      expect(landed("    account Expenses:Rent\n", rent)).toBe(false);
    });
  });

  describe("transactions", () => {
    const both: Landing = { kind: "transactions", uuids: [first, second] };

    it("has landed when every uuid is a tag of a top-level transaction's own comment", () => {
      const text = `${transaction(`; UUID: ${first}`)}\n${transaction(`; UUID: ${second}`)}`;
      expect(landed(text, both)).toBe(true);
    });

    it("reads a typed uuid tag and a uuid key in any casing", () => {
      const text = `${transaction(`; Uuid:: "${first}"`)}\n${transaction(`; uuid: ${second}`)}`;
      expect(landed(text, both)).toBe(true);
    });

    it("has not landed when one uuid is missing", () => {
      expect(landed(transaction(`; UUID: ${first}`), both)).toBe(false);
    });

    it("has landed once when one transaction holds the same uuid tag twice", () => {
      const text = `2024-01-03 Example Grocer\n    ; UUID: ${first}\n    ; UUID: ${first}\n    Expenses:Food  25.00 USD\n    Assets:Bank:Checking\n`;
      expect(landed(text, { kind: "transactions", uuids: [first] })).toBe(true);
    });

    it("has not landed when a uuid is held by two transactions", () => {
      const text = `${transaction(`; UUID: ${first}`)}\n${transaction(`; UUID: ${first}`)}`;
      expect(landed(text, { kind: "transactions", uuids: [first] })).toBe(false);
    });

    it("has not landed when its part is read twice", () => {
      const part = { address: "2024.journal", text: transaction(`; UUID: ${first}`) };
      const { tables } = parseParts({
        address: "main.journal",
        text: "include 2024.journal\ninclude 2024.journal\n",
        includes: new Map([
          [0, [part]],
          [21, [part]],
        ]),
      });
      expect(
        hasLanded({
          tables,
          landing: { kind: "transactions", uuids: [first] },
          isWritten: (reading) => reading > 0,
        }),
      ).toBe(false);
    });

    it("has not landed when the transaction is in a part the write did not change", () => {
      const { tables } = parseParts({
        address: "main.journal",
        text: "include 2024.journal\n",
        includes: new Map([
          [0, [{ address: "2024.journal", text: transaction(`; UUID: ${first}`) }]],
        ]),
      });
      const landing: Landing = { kind: "transactions", uuids: [first] };
      expect(hasLanded({ tables, landing, isWritten: (reading) => reading === 1 })).toBe(true);
      expect(hasLanded({ tables, landing, isWritten: (reading) => reading === 0 })).toBe(false);
    });

    it("has landed for no uuids at all", () => {
      expect(landed("", { kind: "transactions", uuids: [] })).toBe(true);
    });

    it("reads no uuid from a posting's comment", () => {
      const text = `2024-01-03 Example Grocer\n    Expenses:Food  25.00 USD  ; UUID: ${first}\n    Assets:Bank:Checking\n`;
      expect(landed(text, { kind: "transactions", uuids: [first] })).toBe(false);
    });

    it("reads no uuid from a comment block or a top-level comment", () => {
      const block = `comment\n${transaction(`; UUID: ${first}`)}end comment\n`;
      expect(landed(block, { kind: "transactions", uuids: [first] })).toBe(false);
      expect(landed(`; UUID: ${first}\n`, { kind: "transactions", uuids: [first] })).toBe(false);
    });

    it("reads no uuid from an invalid entry", () => {
      const broken = `2024-13-01 Broken\n    ; UUID: ${first}\n    Expenses:Food  1 USD\n    Assets:Bank:Checking\n`;
      expect(landed(broken, { kind: "transactions", uuids: [first] })).toBe(false);
      const readable = `${broken}\n${transaction(`; UUID: ${second}`)}`;
      expect(landed(readable, { kind: "transactions", uuids: [second] })).toBe(true);
    });
  });
});

describe("the transactions a landing check reads", () => {
  it("are read from the rows, so the tables keep no view of every transaction", () => {
    const text = `${transaction(`; UUID: ${first}`)}\n${transaction(`; UUID: ${second}`)}`;
    const { tables } = parse(text);
    const listed = vi.spyOn(tables, "transactions", "get");
    const landing: Landing = { kind: "transactions", uuids: [second] };
    expect(hasLanded({ tables, landing, isWritten: () => true })).toBe(true);
    expect(landedStart({ tables, landing })).toBe(text.indexOf("\n\n") + 2);
    expect(listed).not.toHaveBeenCalled();
  });
});
