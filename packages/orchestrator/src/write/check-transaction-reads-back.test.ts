import { parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import type { TransactionFields } from "../types.js";
import { checkTransactionReadsBack } from "./check-transaction-reads-back.js";
import { checkDeclarationName } from "./check-fields.js";

/*
 * The read-backs, pinned on what they parse rather than on what the renderer writes, so each
 * reason a parse does not read back as the fields is covered on its own.
 */

const uuid = "00000000-0000-4000-8000-000000000001";
const identity = { uuid, body: `UUID: ${uuid}` };

const fields: TransactionFields = {
  date: "2024-01-03",
  status: "cleared",
  code: "42",
  payee: "Example Grocer",
  note: "weekly shop",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "25.00", commodity: "USD" }, note: "fruit" },
    { account: "Assets:Bank:Checking" },
  ],
};

const written = [
  "2024-01-03 * (42) Example Grocer  ; weekly shop",
  `    ; UUID: ${uuid}`,
  "    Expenses:Food  25.00 USD  ; fruit",
  "    Assets:Bank:Checking",
].join("\n");

function issue(text: string, given: TransactionFields = fields): string | undefined {
  const checked = checkTransactionReadsBack({ fields: given, identity, parsed: parse(text) });
  return checked.ok ? undefined : checked.failure;
}

function refusedField(text: string, given: TransactionFields = fields): string | undefined {
  return /^The (.+) would not read back/.exec(issue(text, given) ?? "")?.[1];
}

describe("checkTransactionReadsBack", () => {
  it("accepts the transaction the fields describe", () => {
    expect(issue(written)).toBeUndefined();
    expect(issue(written.replace("25.00 USD", "25 USD"))).toBeUndefined();
  });

  it("refuses a parse with a diagnostic, more than one entry, or no transaction", () => {
    expect(refusedField(written.replace("2024-01-03", "2024-13-03"))).toBe("transaction");
    expect(refusedField(`${written}\n\n; after`)).toBe("transaction");
    expect(refusedField(`; before\n${written}`)).toBe("transaction");
    expect(refusedField("account Expenses:Food")).toBe("transaction");
    expect(refusedField("")).toBe("transaction");
  });

  it("names the first header field that differs", () => {
    expect(refusedField(written.replace("2024-01-03", "2024-01-04"))).toBe("date");
    expect(refusedField(written.replace(" * ", " ! "))).toBe("status");
    expect(refusedField(written.replace("(42)", "(43)"))).toBe("code");
    expect(refusedField(written.replace("Example Grocer", "Example Grocers"))).toBe("payee");
  });

  it("reads an absent status as uncleared", () => {
    const { status: _, ...uncleared } = fields;
    expect(issue(written.replace(" * ", " "), uncleared)).toBeUndefined();
  });

  it("refuses notes that differ, or a tag beside the uuid", () => {
    expect(refusedField(written.replace("weekly shop", "daily shop"))).toBe("note");
    expect(refusedField(written.replace(`UUID: ${uuid}`, `UUID: ${uuid.replace("1", "2")}`))).toBe(
      "note",
    );
    const tagged = written.replace("; weekly shop", "; weekly shop\n    ; Shop: grocer");
    expect(refusedField(tagged)).toBe("note");
  });

  it("refuses a different number of postings", () => {
    expect(refusedField(`${written}\n    Equity:Opening`)).toBe("postings");
  });

  it("names the posting field that differs", () => {
    expect(refusedField(written.replace("Expenses:Food", "Expenses:Fun"))).toBe(
      'account "Expenses:Food"',
    );
    expect(refusedField(written.replace("25.00 USD", "25.01 USD"))).toBe(
      'amount of "Expenses:Food"',
    );
    expect(refusedField(written.replace("25.00 USD", "25.00 EUR"))).toBe(
      'amount of "Expenses:Food"',
    );
    expect(refusedField(written.replace("Checking", "Checking  1 USD"))).toBe(
      'amount of "Assets:Bank:Checking"',
    );
    expect(refusedField(written.replace("; fruit", "; veg"))).toBe('note of "Expenses:Food"');
    expect(refusedField(written.replace("; fruit", "; fruit: yes"))).toBe(
      'note of "Expenses:Food"',
    );
    expect(refusedField(written.replace("; fruit", "; :fruit:"))).toBe('note of "Expenses:Food"');
  });
});

describe("checkTransactionReadsBack with costs and tags", () => {
  const given: TransactionFields = {
    ...fields,
    tags: [
      { key: "item", value: "pears" },
      { key: "item", value: "plums" },
    ],
    postings: [
      {
        account: "Expenses:Food",
        amount: { quantity: "25.00", commodity: "USD" },
        cost: { total: { quantity: "34.00", commodity: "SGD" } },
        note: "fruit",
        tags: [{ key: "stall", value: "7" }],
      },
      { account: "Assets:Bank:Checking" },
    ],
  };
  const text = [
    "2024-01-03 * (42) Example Grocer  ; weekly shop",
    `    ; UUID: ${uuid}`,
    "    ; item: pears",
    "    ; item: plums",
    "    Expenses:Food  25.00 USD @@ 34.00 SGD  ; fruit",
    "    ; stall: 7",
    "    Assets:Bank:Checking",
  ].join("\n");

  it("accepts the transaction the fields describe", () => {
    expect(issue(text, given)).toBeUndefined();
  });

  it.each([
    ["another cost", "34.00 SGD", "35.00 SGD", 'cost of "Expenses:Food"'],
    ["the other kind of cost", "@@", "@", 'cost of "Expenses:Food"'],
    ["a fixated cost", "@@ 34.00", "@@ =34.00", 'cost of "Expenses:Food"'],
    ["no cost", " @@ 34.00 SGD", "", 'cost of "Expenses:Food"'],
    ["another tag value", "item: plums", "item: figs", 'tag "item"'],
    ["a tag read as a typed one", "item: plums", "item:: plums", 'tag "item"'],
    ["a tag too few", "\n    ; item: plums", "", "note"],
    ["a tag too many", "; item: plums", "; item: plums\n    ; item: figs", "note"],
    ["another posting tag", "stall: 7", "stall: 8", 'tag "stall" of "Expenses:Food"'],
    ["a posting note read as a tag", "; fruit", "; fruit: ripe", 'note of "Expenses:Food"'],
    ["a posting tag too few", "\n    ; stall: 7", "", 'note of "Expenses:Food"'],
  ])("names the field for %s", (_name, from, to, named) => {
    expect(refusedField(text.replace(from, to), given)).toBe(named);
  });

  it("refuses a posting note that is itself a tag", () => {
    const [food, bank] = given.postings;
    expect(
      refusedField(text.replace("; fruit", "; fruit: ripe"), {
        ...given,
        postings: [{ ...food, note: "fruit: ripe" }, bank],
      }),
    ).toBe('note of "Expenses:Food"');
  });

  it("refuses a cost the fields do not give", () => {
    expect(refusedField(written.replace("25.00 USD", "25.00 USD @@ 34.00 SGD"))).toBe(
      'cost of "Expenses:Food"',
    );
  });
});

describe("checkDeclarationName", () => {
  it("accepts a name that reads back as given", () => {
    expect(checkDeclarationName({ keyword: "account", name: "Assets:Bank:Checking" }).ok).toBe(
      true,
    );
    expect(checkDeclarationName({ keyword: "commodity", name: "ACME" }).ok).toBe(true);
  });

  it("refuses a name holding a comment, a tab, two spaces or an edge space", () => {
    for (const name of ["Expenses:Rent ; x", "Expenses:Rent\tx", "Expenses:Big  Rent", " ACME"]) {
      const checked = checkDeclarationName({ keyword: "account", name });
      expect(checked.ok ? undefined : checked.failure).toContain("would not read back");
    }
  });
});
