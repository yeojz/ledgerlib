import { createHost, parse, parseParts, type ReportRow } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { ReportArgsError } from "../report-args/report-args-error.js";
import { tagsPlugin } from "../tags/tags.js";
import { readClientUuid, type TransactionRow } from "./transaction-rows.js";
import { uuidPlugin } from "./uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";

async function report(
  source: string,
  args: readonly string[] = [],
): Promise<{ readonly text: string; readonly rows: readonly ReportRow[] }> {
  const host = createHost({ plugins: [tagsPlugin, uuidPlugin] });
  const result = await host.run(journalSetOf(parse(source)));
  return result.report("transactions", args);
}

async function rows(source: string): Promise<readonly TransactionRow[]> {
  return (await report(source)).rows as readonly TransactionRow[];
}

describe("transactions report", () => {
  const source = [
    "; opening note",
    "",
    "2024-01-05 Example Grocer",
    `    ; UUID: ${first}`,
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
    "2024/01/06 * (1001) Example Cafe",
    "    ; team lunch",
    "    Expenses:Food  $5.00  ; meal",
    "    Assets:Bank:Checking  -$5.00",
    "",
  ].join("\n");

  it("lists each transaction as a row of the fields a write takes, with its uuid and line", async () => {
    expect(await rows(source)).toEqual([
      {
        kind: "transaction",
        uuid: first,
        line: 3,
        date: "2024-01-05",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { commodity: "USD", quantity: "10" } },
          { account: "Assets:Bank:Checking" },
        ],
        beyondFields: [],
        lostOnReplace: [],
      },
      {
        kind: "transaction",
        uuid: null,
        line: 8,
        date: "2024-01-06",
        status: "cleared",
        code: "1001",
        payee: "Example Cafe",
        note: "team lunch",
        postings: [
          {
            account: "Expenses:Food",
            amount: { commodity: "$", quantity: "5.00" },
            note: "meal",
          },
          { account: "Assets:Bank:Checking", amount: { commodity: "$", quantity: "-5.00" } },
        ],
        beyondFields: [],
        lostOnReplace: [],
      },
    ]);
  });

  it("renders its text from the rows, one line each", async () => {
    expect((await report(source)).text).toBe(
      `line 3  2024-01-05  Example Grocer  ${first}\nline 8  2024-01-06  Example Cafe  (no uuid)\n`,
    );
  });

  it("answers no rows and no text for a journal without transactions", async () => {
    expect(await report("; nothing here\n")).toEqual({ text: "", rows: [] });
  });

  it("gives each amount exactly as written, unrounded", async () => {
    const [row] = await rows(
      "2024-01-05 Example Broker\n    Assets:Broker  0.000123 USD\n    Assets:Bank:Checking\n",
    );
    expect(row?.postings[0]?.amount).toEqual({ commodity: "USD", quantity: "0.000123" });
  });

  it("names the uuid a transaction with several tags is read by, and lists the other as beyond its fields", async () => {
    const several = `2024-01-05 Example Grocer\n    ; uuid: ${first}\n    ; uuid: ${second}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const [row] = await rows(several);
    expect(row?.uuid).toBe(second);
    expect(row?.beyondFields).toEqual(["tags"]);
    expect(row?.lostOnReplace).toEqual(["tags"]);
  });

  it("gives a cost by its kind, and tags with values in the order written", async () => {
    const [row] = await rows(
      [
        "2024-01-05 Example Broker  ; item: kettle",
        "    ; order: 7",
        "    ; first buy",
        "    ; item: mug",
        "    Assets:Broker  10 ACME @ 2.00 USD  ; lot: a",
        "    Assets:Broker  5 ACME @@ 11.00 USD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(row).toMatchObject({
      note: "first buy",
      tags: [
        { key: "item", value: "kettle" },
        { key: "order", value: "7" },
        { key: "item", value: "mug" },
      ],
      postings: [
        {
          account: "Assets:Broker",
          cost: { unit: { commodity: "USD", quantity: "2.00" } },
          tags: [{ key: "lot", value: "a" }],
        },
        { account: "Assets:Broker", cost: { total: { commodity: "USD", quantity: "11.00" } } },
        { account: "Assets:Bank:Checking" },
      ],
      beyondFields: ["cost", "tags", "comments"],
      lostOnReplace: [],
    });
    expect(row?.postings[2]).toEqual({ account: "Assets:Bank:Checking" });
  });

  const plain = "    Expenses:Food  10 USD\n    Assets:Bank:Checking\n";

  it.each([
    [
      "a fixated cost",
      "    Assets:Broker  10 ACME @ =2.00 USD\n    Assets:Bank:Checking\n",
      ["cost"],
    ],
    [
      "a lot annotation",
      "    Assets:Broker  -5 ACME {2.00 USD}\n    Assets:Bank:Checking\n",
      ["lot"],
    ],
    ["a tag with no value", `    ; :kitchen:\n${plain}`, ["tags"]],
    ["a typed tag", `    ; Project:: "kitchen"\n${plain}`, ["tags"]],
    [
      "a payee tag, which ledger reads as the payee",
      `    ; Payee: Example Cafe\n${plain}`,
      ["tags"],
    ],
    [
      "a uuid tag on a posting",
      "    Expenses:Food  10 USD\n    ; uuid: meal-1\n    Assets:Bank:Checking\n",
      ["tags"],
    ],
    ["two notes", `    ; first note\n    ; second note\n${plain}`, ["comments"]],
    ["a tag whose value holds a control character", `    ; item: a\u001bb\n${plain}`, ["tags"]],
    ["a tag whose key holds a control character", `    ; a\u001bb: kettle\n${plain}`, ["tags"]],
    ["a tag whose value holds a DEL", `    ; item: a\u007fb\n${plain}`, ["tags"]],
    ["a tag with a vertical tab before its value", `    ; item:\u000bkettle\n${plain}`, ["tags"]],
    ["a tag with a form feed before its key", `    ; \fitem: kettle\n${plain}`, ["tags"]],
    [
      "a tag with a vertical tab before a no-break space",
      `    ; item:\u000b\u00a0\n${plain}`,
      ["tags"],
    ],
    [
      "a tag whose value holds a vertical tab before a no-break space",
      `    ; item: kettle\u000b\u00a0\n${plain}`,
      ["tags"],
    ],
    ["a tag whose value holds a lone surrogate", `    ; item: a\ud800\n${plain}`, ["tags"]],
  ])("lists %s among what a replace loses", async (_name, body, lost) => {
    const [row] = await rows(`2024-01-05 Example\n${body}`);
    expect(row?.beyondFields).toEqual(lost);
    expect(row?.lostOnReplace).toEqual(lost);
    expect(row).not.toHaveProperty("tags");
    expect(row?.postings[0]).not.toHaveProperty("cost");
  });

  // A program written for the fields a write took in 0.1.1 replaces a transaction only when beyondFields is empty.
  it.each([
    ["a cost", "    Assets:Broker  10 ACME @ 2.00 USD\n    Assets:Bank:Checking\n", ["cost"]],
    ["a tag", `    ; item: kettle\n${plain}`, ["tags"]],
    ["a tag on a posting", `${plain}    ; item: kettle\n`, ["tags"]],
    ["a note and a tag", `    ; first buy\n    ; item: kettle\n${plain}`, ["tags", "comments"]],
  ])(
    "lists %s as beyond the first fields, though a replace given every field keeps it",
    async (_name, body, beyond) => {
      const [row] = await rows(`2024-01-05 Example\n${body}`);
      expect(row?.beyondFields).toEqual(beyond);
      expect(row?.lostOnReplace).toEqual([]);
    },
  );

  it.each(["\u00a0", "\u00a0kettle\u00a0", "\u2003", "\ufeff", "\u0085", "\u2028"])(
    "gives the tag value %j as a field, since ledger trims only ASCII whitespace",
    async (value) => {
      const [row] = await rows(`2024-01-05 Example\n    ; item: ${value}\n${plain}`);
      expect(row?.tags).toEqual([{ key: "item", value }]);
      expect(row?.lostOnReplace).toEqual([]);
    },
  );

  it("gives a tag as a field when a vertical tab only ends its comment, which ledger trims", async () => {
    const [row] = await rows(`2024-01-05 Example\n    ; item: kettle \u000b\n${plain}`);
    expect(row?.tags).toEqual([{ key: "item", value: "kettle" }]);
    expect(row?.lostOnReplace).toEqual([]);
  });

  it("refuses an argument", async () => {
    await expect(report("", ["Expenses"])).rejects.toThrow(ReportArgsError);
  });
});

describe("readClientUuid", () => {
  it.each([first, "example-bank-ref-0001", "Ref A", "tab\tinside", "été-2024"])(
    "reads %j as itself",
    (value) => {
      expect(readClientUuid(value)).toEqual({ ok: true, uuid: value });
    },
  );

  it.each([
    "",
    " leading",
    "trailing ",
    "two\nlines",
    "nul\u0000inside",
    "del\u007finside",
    "next\u0085line",
    "line\u2028separator",
    "paragraph\u2029separator",
    "half \ud800 pair",
  ])("refuses %j", (value) => {
    const read = readClientUuid(value);
    expect(read.ok).toBe(false);
  });
});

const tx = (date: string) =>
  `${date} Example Grocer\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;

async function partsReport(): Promise<{ text: string; rows: readonly TransactionRow[] }> {
  const topText = `${tx("2024-01-01")}\ninclude parts/a.journal\n`;
  const parsed = parseParts({
    address: "main.journal",
    text: topText,
    includes: new Map([
      [
        topText.indexOf("include"),
        [{ address: "parts/a.journal", text: `; a\n${tx("2024-02-01")}` }],
      ],
    ]),
  });
  const host = createHost({ plugins: [tagsPlugin, uuidPlugin] });
  const result = await host.run({ focus: "main", journals: new Map([["main", parsed.tables]]) });
  const { text, rows: listed } = result.report("transactions", []);
  return { text, rows: listed as readonly TransactionRow[] };
}

describe("transactions report over a journal with parts", () => {
  it("gives each row the address of its part and its line there", async () => {
    const { rows: listed } = await partsReport();
    expect(listed.map(({ address, line }) => ({ address, line }))).toEqual([
      { address: "main.journal", line: 1 },
      { address: "parts/a.journal", line: 2 },
    ]);
  });

  it("gives a row outside the top part the include chain that reached its part, as a diagnostic does", async () => {
    const { rows: listed } = await partsReport();
    expect(listed[0]).not.toHaveProperty("includedFrom");
    expect(listed[1]?.includedFrom).toEqual([{ address: "main.journal", line: 5, column: 1 }]);
  });

  it("names the part beside the line only for a transaction outside the top part", async () => {
    const { text } = await partsReport();
    expect(text).toBe(
      "line 1  2024-01-01  Example Grocer  (no uuid)\nparts/a.journal line 2  2024-02-01  Example Grocer  (no uuid)\n",
    );
  });

  it("leaves the address out for a journal read from text with no address", async () => {
    const listed = await rows(tx("2024-01-01"));
    expect(listed[0]).not.toHaveProperty("address");
  });
});

describe("transactions report, a page at a time", () => {
  const listed = Array.from({ length: 23 }, (_, index) => {
    const day = String((index % 28) + 1).padStart(2, "0");
    return `2024-01-${day} Example Payee ${String(index)}\n    Expenses:Food  ${String(index + 1)} USD\n    Assets:Bank:Checking\n`;
  }).join("\n");

  async function paged(page: { readonly offset?: number; readonly limit?: number }) {
    const host = createHost({ plugins: [tagsPlugin, uuidPlugin] });
    return (await host.run(journalSetOf(parse(listed)))).report("transactions", [], page);
  }

  it("gives no row count without a page, as before", async () => {
    expect(await report(listed)).not.toHaveProperty("rowCount");
  });

  it("gives the page's rows and text, and the row count of the whole report", async () => {
    const whole = await report(listed);
    const page = await paged({ offset: 5, limit: 4 });
    expect(page.rowCount).toBe(23);
    expect(page.rows).toEqual(whole.rows.slice(5, 9));
    expect(page.text).toBe(whole.text.split("\n").slice(5, 9).join("\n") + "\n");
  });

  it.each([1, 2, 5, 7, 23, 40])(
    "gives the whole report back when its pages of %i are joined in order",
    async (limit) => {
      const whole = await report(listed);
      const joined: ReportRow[] = [];
      let text = "";
      for (let offset = 0; offset < 23; offset += limit) {
        const page = await paged({ offset, limit });
        joined.push(...page.rows);
        text += page.text;
      }
      expect(joined).toEqual(whole.rows);
      expect(text).toBe(whole.text);
    },
  );

  it("gives the last rows for a negative offset, and an empty page past the end", async () => {
    const whole = await report(listed);
    expect((await paged({ offset: -3 })).rows).toEqual(whole.rows.slice(20));
    expect(await paged({ offset: 30, limit: 5 })).toEqual({
      text: "",
      rows: [],
      rowCount: 23,
    });
  });
});
