import { parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { assignUuids } from "./assign-uuids.js";
import { isUuidTag } from "./uuid.js";

const first = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const second = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const third = "5c4d3e2f-1a0b-4c9d-8e7f-6a5b4c3d2e1f";

function sequence(...uuids: readonly string[]): { readonly newUuid: () => string; calls: number } {
  const state = {
    calls: 0,
    newUuid: () => {
      const uuid = uuids[state.calls];
      state.calls += 1;
      if (uuid === undefined) {
        throw new Error("More uuids were asked for than the test supplied.");
      }
      return uuid;
    },
  };
  return state;
}

function assign(source: string, ...uuids: readonly string[]): string {
  return assignUuids(parse(source).tables, sequence(...uuids).newUuid);
}

const uuidsOf = (source: string): readonly string[] =>
  parse(source)
    .tables.transactions.map((transaction) =>
      transaction.metadata.filter(isUuidTag).map((metadata) => metadata.value),
    )
    .flat();

describe("assignUuids", () => {
  it("adds a note line after the header of a transaction with no uuid", () => {
    const source =
      "2024-01-02 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n";
    expect(assign(source, first)).toBe(
      `2024-01-02 Example Grocer\n    ; UUID: ${first}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`,
    );
  });

  it("keeps CRLF line endings", () => {
    const source =
      "2024-01-02 Example Grocer\r\n  Expenses:Food  10 USD\r\n  Assets:Bank:Checking\r\n";
    expect(assign(source, first)).toBe(
      `2024-01-02 Example Grocer\r\n  ; UUID: ${first}\r\n  Expenses:Food  10 USD\r\n  Assets:Bank:Checking\r\n`,
    );
  });

  it("copies tab indentation", () => {
    const source = "2024-01-02 Example Grocer\n\tExpenses:Food  10 USD\n\tAssets:Bank:Checking\n";
    expect(assign(source, first)).toBe(
      `2024-01-02 Example Grocer\n\t; UUID: ${first}\n\tExpenses:Food  10 USD\n\tAssets:Bank:Checking\n`,
    );
  });

  it("numbers transactions in file order, calling newUuid once for each", () => {
    const source = "2024-01-02 A\n  X  1 USD\n  Y\n\n2024-01-03 B\n  X  1 USD\n  Y\n";
    const uuids = sequence(first, second);
    const output = assignUuids(parse(source).tables, uuids.newUuid);
    expect(uuidsOf(output)).toEqual([first, second]);
    expect(uuids.calls).toBe(2);
  });

  it("counts a uuid note on the header line as present", () => {
    const source = `2024-01-02 Example Grocer  ; uuid: ${first}\n  X  1 USD\n  Y\n`;
    const uuids = sequence();
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it("puts the new line above existing comments and metadata", () => {
    const source =
      "2024-01-02 Example Grocer\n  ; weekly shop\n  ; trip: market\n  X  1 USD\n  Y\n";
    expect(assign(source, first)).toBe(
      `2024-01-02 Example Grocer\n  ; UUID: ${first}\n  ; weekly shop\n  ; trip: market\n  X  1 USD\n  Y\n`,
    );
  });

  it("does not count a uuid on a posting", () => {
    const source = `2024-01-02 Example Grocer\n  X  1 USD  ; uuid: ${first}\n  Y\n`;
    const output = assign(source, second);
    expect(output).toBe(
      `2024-01-02 Example Grocer\n  ; UUID: ${second}\n  X  1 USD  ; uuid: ${first}\n  Y\n`,
    );
  });

  it.each(["UUID", "Uuid", "uuid"])("leaves a %s tag alone, whatever its value", (key) => {
    const source = `2024-01-02 Example Grocer\n  ; ${key}: receipt-0042\n  X  1 USD\n  Y\n`;
    const uuids = sequence();
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it("leaves a header line note with an upper case key alone", () => {
    const source = `2024-01-02 Example Grocer  ; UUID: 0123456789abcdef0123456789abcdef01234567\n  X  1 USD\n  Y\n`;
    const uuids = sequence();
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it.each([
    ["; uuid:: abc", "2024-01-02 Example Grocer\n  ; uuid:: abc\n  X  1 USD\n  Y\n"],
    ["; :uuid:", "2024-01-02 Example Grocer\n  ; :UUID:\n  X  1 USD\n  Y\n"],
    ["header note", "2024-01-02 Example Grocer  ; :trip:uuid:\n  X  1 USD\n  Y\n"],
    ["mid-comment", "2024-01-02 Example Grocer\n  ; note :uuid: x\n  X  1 USD\n  Y\n"],
    ["bare", "2024-01-02 Example Grocer\n  ; uuid:\n  X  1 USD\n  Y\n"],
    ["bare typed", "2024-01-02 Example Grocer\n  ; UUID::\n  X  1 USD\n  Y\n"],
  ])("leaves a transaction with an unread uuid tag alone (%s)", (_name, source) => {
    const uuids = sequence();
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it("gives a uuid to a transaction whose only uuid group comes after the first group", () => {
    const source = "2024-01-02 Example Grocer\n  ; :a: :uuid:\n  X  1 USD\n  Y\n";
    expect(assign(source, first)).toBe(
      `2024-01-02 Example Grocer\n  ; UUID: ${first}\n  ; :a: :uuid:\n  X  1 USD\n  Y\n`,
    );
  });

  it("asks for a uuid only for the transactions without an unread tag", () => {
    const source =
      "2024-01-02 A\n  ; :uuid:\n  X  1 USD\n  Y\n\n2024-01-03 B\n  X  1 USD\n  Y\n\n2024-01-04 C  ; UUID:: abc\n  X  1 USD\n  Y\n";
    const uuids = sequence(first);
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(
      source.replace("2024-01-03 B\n", `2024-01-03 B\n  ; UUID: ${first}\n`),
    );
    expect(uuids.calls).toBe(1);
  });

  it("leaves a transaction with a syntax error untouched", () => {
    const source = "2024-01-02 Example Grocer\n  X  1 USD\n  Y  2 USD\n  Z  nonsense nonsense\n";
    const { tables } = parse(source);
    expect(tables.entries.map((entry) => entry.kind)).toEqual(["invalid"]);
    const uuids = sequence();
    expect(assignUuids(tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it("gives a header-only transaction its note before the next transaction", () => {
    const source = "2024-01-02 A\n2024-01-03 B\n  X  1 USD\n  Y\n";
    expect(assign(source, first, second)).toBe(
      `2024-01-02 A\n    ; UUID: ${first}\n2024-01-03 B\n  ; UUID: ${second}\n  X  1 USD\n  Y\n`,
    );
  });

  it("ends a CRLF journal's header with no line ending by adding that journal's ending", () => {
    const source = "2024-01-01 A\r\n  X  1 USD\r\n  Y\r\n\r\n2024-01-02 B";
    expect(assign(source, first, second)).toBe(
      `2024-01-01 A\r\n  ; UUID: ${first}\r\n  X  1 USD\r\n  Y\r\n\r\n2024-01-02 B\r\n    ; UUID: ${second}`,
    );
  });

  it("leaves directives, comments and comment blocks untouched", () => {
    const source = [
      "account Assets:Bank:Checking",
      "; top-level note",
      "comment",
      "2024-01-02 Hidden",
      "  X  1 USD",
      "  Y",
      "end comment",
      "P 2024-01-02 EUR 1.1 USD",
      "",
    ].join("\n");
    const uuids = sequence();
    expect(assignUuids(parse(source).tables, uuids.newUuid)).toBe(source);
    expect(uuids.calls).toBe(0);
  });

  it("uses UTF-16 offsets after a supplementary-plane character", () => {
    const source = "2024-01-02 \u{20000}\n  X  1 USD\n  Y\n\n2024-01-03 B\n  X  1 USD\n  Y\n";
    expect(assign(source, first, second)).toBe(
      `2024-01-02 \u{20000}\n  ; UUID: ${first}\n  X  1 USD\n  Y\n\n2024-01-03 B\n  ; UUID: ${second}\n  X  1 USD\n  Y\n`,
    );
  });

  it("indents a transaction with no indented line by four spaces", () => {
    expect(assign("2024-01-02 Example Grocer\n", first)).toBe(
      `2024-01-02 Example Grocer\n    ; UUID: ${first}\n`,
    );
  });

  it("ends a header with no line ending by adding one, and nothing after the note", () => {
    const output = assign("2024-01-02 Example Grocer", first);
    expect(output).toBe(`2024-01-02 Example Grocer\n    ; UUID: ${first}`);
    expect(parse(output).diagnostics).toEqual([]);
    expect(assign(output)).toBe(output);
  });

  it("returns its own output unchanged, asking for no uuid", () => {
    const source = "2024-01-02 A\n  X  1 USD\n  Y\n\n2024-01-03 B\n  X  1 USD\n  Y\n";
    const once = assign(source, first, second);
    const uuids = sequence(third);
    expect(assignUuids(parse(once).tables, uuids.newUuid)).toBe(once);
    expect(uuids.calls).toBe(0);
  });

  it("produces a journal that parses cleanly with the uuids it assigned", () => {
    const source = "2024-01-02 A\n  X  1 USD\n  Y\n\n2024-01-03 B  ; note\r\n  X  1 USD\r\n  Y\r\n";
    const output = assign(source, first, second);
    expect(parse(output).diagnostics).toEqual([]);
    expect(uuidsOf(output)).toEqual([first, second]);
  });

  it("refuses a uuid from newUuid that would not read back as itself, before writing anything", () => {
    const { tables } = parse(
      "2024-01-05 Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n",
    );
    expect(() => assignUuids(tables, () => "two\nlines")).toThrow(
      "The uuid made for a transaction is refused",
    );
  });
});
