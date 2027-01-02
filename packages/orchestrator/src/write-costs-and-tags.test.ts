import { parse } from "@ledgerlib/core";
import { formatJournal, readFormatStyle, type TransactionRow } from "@ledgerlib/plugins";
import { createMemoryStore } from "@ledgerlib/store";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { requestIssuesOf } from "./diagnostics.js";
import type {
  CostFields,
  JournalInput,
  Orchestrator,
  PostingFields,
  Response,
  TagFields,
  TransactionFields,
} from "./types.js";

const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];
const uuid = "order-1";

const opening = [
  "2026-01-01 Opening balance",
  "    Assets:Bank:Checking  SGD 1,000.00",
  "    Equity:Opening",
  "",
].join("\n");

const sgd = (quantity: string) => ({ quantity, commodity: "SGD" });
const cny = (quantity: string) => ({ quantity, commodity: "CNY" });

const shopping: PostingFields = {
  account: "Expenses:Shopping",
  amount: cny("100.00"),
  cost: { total: sgd("18.90") },
  tags: [{ key: "colour", value: "blue" }],
};
const card: PostingFields = { account: "Liabilities:Card", amount: sgd("-18.90") };

const order: TransactionFields = {
  date: "2026-12-30",
  payee: "Example Shop",
  tags: [
    { key: "item", value: "kettle" },
    { key: "item", value: "mug" },
  ],
  postings: [shopping, card],
};

const written = [
  "2026-12-30 Example Shop",
  "    ; UUID: order-1",
  "    ; item: kettle",
  "    ; item: mug",
  "    Expenses:Shopping  100.00 CNY @@ SGD 18.90",
  "    ; colour: blue",
  "    Liabilities:Card  SGD -18.90",
].join("\n");

function setup(text: string): {
  readonly orchestrator: Orchestrator;
  readonly text: () => Promise<string>;
} {
  const store = createMemoryStore({ [address]: text });
  return {
    orchestrator: createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2026, 11, 31),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    }),
    text: async () => (await store.read(address)).text,
  };
}

const codesOf = (response: Response): readonly string[] =>
  requestIssuesOf(response.diagnostics).map(({ code }) => code);
const messagesOf = (response: Response): readonly string[] =>
  requestIssuesOf(response.diagnostics).map(({ message }) => message);

const withCost = (cost: unknown): TransactionFields => ({
  ...order,
  postings: [{ ...shopping, cost: cost as CostFields }, card],
});

/** The fields of a write, as a program takes them from a row it read. */
function fieldsOf(row: TransactionRow): TransactionFields {
  const { date, status, code, payee, note, tags, postings } = row;
  const [first, second, ...rest] = postings;
  return {
    date,
    payee,
    ...(status === undefined ? {} : { status }),
    ...(code === undefined ? {} : { code }),
    ...(note === undefined ? {} : { note }),
    ...(tags === undefined ? {} : { tags }),
    postings: [first!, second!, ...rest],
  };
}

describe("append_transaction with costs and tags", () => {
  it("writes a total cost and tags in the order given, and answers them in its row", async () => {
    const { orchestrator, text } = setup(opening);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid,
      transaction: order,
    });
    expect(response.diagnostics).toEqual([]);
    expect(response.output).toBe(written);
    expect(await text()).toBe(`${opening}\n${written}\n`);
    expect(response.rows).toEqual([
      expect.objectContaining({ tags: order.tags, postings: [shopping, card], lostOnReplace: [] }),
    ]);
  });

  it.each([
    ["a purchase", "100", { unit: sgd("0.189") }, "100 CNY @ SGD 0.189", "-18.90"],
    ["a refund", "-100", { unit: sgd("0.189") }, "-100 CNY @ SGD 0.189", "18.90"],
    ["a refund in total", "-100", { total: sgd("18.9") }, "-100 CNY @@ SGD 18.90", "18.90"],
  ])("writes %s", async (_name, quantity, cost, line, charged) => {
    const { orchestrator, text } = setup(opening);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        date: "2026-12-30",
        payee: "Example Shop",
        postings: [
          { account: "Expenses:Shopping", amount: cny(quantity), cost },
          { account: "Liabilities:Card", amount: sgd(charged) },
        ],
      },
    });
    expect(response.diagnostics).toEqual([]);
    expect(await text()).toContain(`    Expenses:Shopping  ${line}\n`);
  });

  it("writes notes before tags, on the line they describe", async () => {
    const { orchestrator } = setup(opening);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid,
      transaction: { ...order, note: "gift", postings: [{ ...shopping, note: "boxed" }, card] },
    });
    expect(response.output).toBe(
      written
        .replace("Example Shop", "Example Shop  ; gift")
        .replace("@@ SGD 18.90", "@@ SGD 18.90  ; boxed"),
    );
    expect(response.rows).toEqual([expect.objectContaining({ note: "gift", lostOnReplace: [] })]);
  });

  // A no-break space, a colon inside and a date in brackets all stay part of the tag, as ledger reads them.
  it.each([
    ["no-break\u00a0space", "x"],
    ["a:b", "c: d"],
    ["K", ":a:b:"],
    ["due", "[2026-01-05]"],
    ["size", '"20 cm"; blue'],
    ["item", "\u00a0"],
    ["item", "\u00a0kettle\u2003"],
    ["\u00a0", "kettle"],
  ])("writes the tag %j with the value %j, and its row gives it back", async (key, value) => {
    const { orchestrator, text } = setup(opening);
    const tags = [{ key, value }];
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...order, tags },
    });
    expect(response.diagnostics).toEqual([]);
    expect(response.rows).toEqual([expect.objectContaining({ tags, lostOnReplace: [] })]);
    expect(await text()).toContain(`    ; ${key}: ${value}\n`);
  });

  it("writes a cost in the marks of a journal read with a decimal comma", async () => {
    const { orchestrator, text } = setup(
      "--decimal-comma\n\n2026-01-01 Opening balance\n    Assets:Bank:Checking  1.000,00 SGD\n    Equity:Opening\n",
    );
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid,
      transaction: withCost({ total: sgd("18.90") }),
    });
    expect(response.diagnostics).toEqual([]);
    expect(await text()).toContain("    Expenses:Shopping  100,00 CNY @@ 18,90 SGD\n");
  });

  it("writes a cost in a commodity the journal has not used in the journal's decimal mark", async () => {
    const { orchestrator, text } = setup("--decimal-comma\n");
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        date: "2026-12-30",
        payee: "Example Shop",
        postings: [
          {
            account: "Expenses:Shopping",
            amount: cny("100"),
            cost: { unit: { quantity: "0.189", commodity: "SGD" } },
          },
          { account: "Liabilities:Card" },
        ],
      },
    });
    expect(response.diagnostics).toEqual([]);
    expect(await text()).toContain("    Expenses:Shopping  100 CNY @ 0,189 SGD\n");
  });

  it("writes an entry the format command leaves as it is, in a journal with a style of its own", async () => {
    const { orchestrator, text } = setup(
      `#ledgerlib option format indent 2\n#ledgerlib option format amount-column 40\n\n${opening.replaceAll("    ", "  ")}`,
    );
    const response = await orchestrator.appendTransaction({
      journals: focus,
      uuid,
      transaction: order,
    });
    expect(response.diagnostics).toEqual([]);
    expect(response.output).toContain("\n  ; colour: blue\n");
    const { tables } = parse(`${(await text()).split("\n\n")[0]}\n\n${response.output}\n`);
    const { style } = readFormatStyle(tables, "main");
    expect(formatJournal(tables, style ?? { indent: 4 })).toContain(response.output);
  });
});

async function sentAgain(transaction: TransactionFields): Promise<Response> {
  const { orchestrator, text } = setup(`${opening}\n${written}\n`);
  const before = await text();
  const response = await orchestrator.appendTransaction({ journals: focus, uuid, transaction });
  expect(await text()).toBe(before);
  return response;
}

describe("an append sent again with costs and tags", () => {
  it("answers as done when every cost and tag is the same, its quantities compared as numbers", async () => {
    for (const transaction of [order, withCost({ total: sgd("18.9") })]) {
      const response = await sentAgain(transaction);
      expect(response.diagnostics).toEqual([]);
      expect(response.written?.changed).toBe(false);
    }
  });

  it.each<[string, TransactionFields]>([
    ["another cost", withCost({ total: sgd("18.91") })],
    ["a cost in another commodity", withCost({ total: { quantity: "18.90", commodity: "USD" } })],
    ["the same cost per unit", withCost({ unit: sgd("0.189") })],
    ["the same figure per unit, not in total", withCost({ unit: sgd("18.90") })],
    ["no cost", withCost(undefined)],
    ["no tags", { ...order, tags: [] }],
    ["one tag fewer", { ...order, tags: order.tags!.slice(1) }],
    ["the tags in another order", { ...order, tags: order.tags!.toReversed() }],
    ["another tag value", { ...order, tags: [order.tags![0]!, { key: "item", value: "cup" }] }],
    ["another tag key", { ...order, tags: [order.tags![0]!, { key: "gift", value: "mug" }] }],
    [
      "a tag on another posting",
      {
        ...order,
        postings: [
          { ...shopping, tags: [] },
          { ...card, tags: shopping.tags! },
        ],
      },
    ],
  ])("refuses the uuid for %s", async (_name, transaction) => {
    expect(codesOf(await sentAgain(transaction))).toEqual(["request/uuid-taken"]);
  });
});

async function read(orchestrator: Orchestrator): Promise<TransactionFields> {
  const { rows } = await orchestrator.transactions({ journals: focus });
  return fieldsOf((rows as readonly TransactionRow[]).find((row) => row.uuid === uuid)!);
}

/** The fields a write took in 0.1.1, as a program written for it takes them from a row. */
function firstFieldsOf(row: TransactionRow): TransactionFields {
  const { tags: _tags, ...fields } = fieldsOf(row);
  const [first, second, ...rest] = fields.postings.map(({ account, amount, note }) => ({
    account,
    ...(amount === undefined ? {} : { amount }),
    ...(note === undefined ? {} : { note }),
  }));
  return { ...fields, postings: [first!, second!, ...rest] };
}

/** An entry the uuid names, with these lines above its last posting. */
function entry(...lines: readonly string[]): string {
  return [
    "2026-12-30 Example Shop",
    "    ; UUID: order-1",
    ...lines,
    "    Liabilities:Card  SGD -18.90",
  ].join("\n");
}

describe("a program that replaces a transaction only when its row has nothing beyondFields", () => {
  it.each([
    ["a cost in total", entry("    Expenses:Shopping  100.00 CNY @@ SGD 18.90")],
    ["a cost per unit", entry("    Expenses:Shopping  100.00 CNY @ SGD 0.189")],
    ["a tag", entry("    ; item: kettle", "    Expenses:Shopping  SGD 18.90")],
    ["a tag on a posting", entry("    Expenses:Shopping  SGD 18.90", "    ; item: kettle")],
  ])("is told about %s it does not send back", async (_name, text) => {
    const { orchestrator } = setup(`${opening}\n${text}\n`);
    const { rows } = await orchestrator.transactions({ journals: focus });
    const row = (rows as readonly TransactionRow[]).find((each) => each.uuid === uuid)!;
    expect(row.beyondFields).not.toEqual([]);
    expect(row.lostOnReplace).toEqual([]);
  });

  it("loses nothing when beyondFields is empty", async () => {
    const plain = entry("    Expenses:Shopping  SGD 18.90  ; boxed");
    const { orchestrator, text } = setup(`${opening}\n${plain}\n`);
    const { rows } = await orchestrator.transactions({ journals: focus });
    const row = (rows as readonly TransactionRow[]).find((each) => each.uuid === uuid)!;
    expect(row.beyondFields).toEqual([]);
    await orchestrator.replaceTransaction({
      journals: focus,
      uuid,
      transaction: { ...firstFieldsOf(row), payee: "Example Store" },
    });
    expect(await text()).toBe(`${opening}\n${plain.replace("Example Shop", "Example Store")}\n`);
  });
});

describe("replace_transaction with costs and tags", () => {
  const interleaved = `${opening}\n${written.replace(
    "    ; item: mug",
    "    ; order: 7\n    ; Item: lid\n    ; item: mug",
  )}\n`;

  it("writes nothing when a program sends back the fields it read", async () => {
    const { orchestrator, text } = setup(interleaved);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid,
      transaction: await read(orchestrator),
    });
    expect(response.diagnostics).toEqual([]);
    expect(response.written?.changed).toBe(false);
    expect(await text()).toBe(interleaved);
  });

  it("keeps every cost and tag when a program changes one field it read", async () => {
    const { orchestrator, text } = setup(interleaved);
    const fields = await read(orchestrator);
    await orchestrator.replaceTransaction({
      journals: focus,
      uuid,
      transaction: { ...fields, payee: "Example Store" },
    });
    expect(await text()).toBe(interleaved.replace("Example Shop", "Example Store"));
  });

  // Every tag a row gives as a field is one a write takes, so sending the row back is never refused for a tag.
  it.each(["\u00a0", "\u00a0kettle\u00a0", "\u2003", "\ufeff", "\u0085", "\u2028", "a\tb"])(
    "writes back the tag value %j as it was read",
    async (value) => {
      const held = interleaved
        .replace("; item: kettle", `; item: ${value}`)
        .replace("; colour: blue", `; colour: ${value}`);
      const { orchestrator, text } = setup(held);
      const fields = await read(orchestrator);
      const response = await orchestrator.replaceTransaction({
        journals: focus,
        uuid,
        transaction: { ...fields, payee: "Example Store" },
      });
      expect(response.diagnostics).toEqual([]);
      expect(await text()).toBe(held.replace("Example Shop", "Example Store"));
    },
  );

  it("removes a cost and tags the fields leave out", async () => {
    const { orchestrator } = setup(interleaved);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid,
      transaction: {
        date: "2026-12-30",
        payee: "Example Shop",
        postings: [{ account: "Expenses:Shopping", amount: sgd("18.90") }, card],
      },
    });
    expect(response.output).toBe(
      "2026-12-30 Example Shop\n    ; UUID: order-1\n    Expenses:Shopping  SGD 18.90\n    Liabilities:Card  SGD -18.90",
    );
  });
});

/** The list with a hole before its items, as `[, item]` makes one. */
function withGap<Item>(items: readonly Item[]): readonly Item[] {
  const gapped: Item[] = [];
  for (const [position, item] of items.entries()) {
    gapped[position + 1] = item;
  }
  return gapped;
}

describe("costs and tags that cannot be written", () => {
  const withTags = (...tags: readonly { key: string; value: string }[]): TransactionFields => ({
    ...order,
    tags,
  });

  it.each<[string, TransactionFields, string]>([
    [
      "a cost of both kinds",
      withCost({ unit: sgd("0.189"), total: sgd("18.90") }),
      "The cost of posting 1 has both",
    ],
    ["a cost of no kind", withCost({}), "The cost of posting 1 has neither"],
    [
      "a cost named by a kind field",
      withCost({ kind: "total", amount: sgd("18.90") }),
      "The cost of posting 1 has neither",
    ],
    ["a negative cost", withCost({ total: sgd("-18.90") }), "The cost of posting 1 is negative"],
    [
      "a cost that is not a plain decimal",
      withCost({ total: sgd("1,890") }),
      'The quantity "1,890" of the cost of posting 1',
    ],
    [
      "a cost with no commodity",
      withCost({ total: { quantity: "18.90", commodity: "" } }),
      "The commodity of the cost of posting 1 is empty",
    ],
    [
      "a cost in the amount's own commodity",
      withCost({ total: cny("18.90") }),
      "The cost of posting 1 is in CNY, the commodity of its amount",
    ],
    [
      "a cost whose commodity holds ledger syntax",
      withCost({ total: { quantity: "18.90", commodity: "SGD ; paid" } }),
      'The cost of "Expenses:Shopping" would not read back',
    ],
    [
      "a cost on a posting with no amount",
      { ...order, postings: [{ account: "Expenses:Shopping", cost: { total: sgd("1") } }, card] },
      "The cost of posting 1 has no amount",
    ],
    ["an empty tag key", withTags({ key: "", value: "x" }), "The key of tag 1 is empty"],
    [
      "a tag key with a space",
      withTags({ key: "item", value: "mug" }, { key: "item name", value: "x" }),
      'The key "item name" of tag 2',
    ],
    ["a tag key ending in a colon", withTags({ key: "item:", value: "x" }), 'The key "item:"'],
    ["a tag key opening with a colon", withTags({ key: ":item", value: "x" }), 'The key ":item"'],
    [
      "a tag value of ASCII whitespace alone",
      withTags({ key: "item", value: "\t \u000b\f" }),
      "The value of tag 1 is empty",
    ],
    ["an empty tag value", withTags({ key: "item", value: " " }), "The value of tag 1 is empty"],
    [
      "a tag value with a line break",
      withTags({ key: "item", value: "a\nb" }),
      "The value of tag 1 has a line break",
    ],
    [
      "a tag value with a DEL",
      withTags({ key: "item", value: "a\u007fb" }),
      "The value of tag 1 has a control character",
    ],
    [
      "a tag value ending in a space",
      withTags({ key: "item", value: "mug " }),
      'The tag "item" would not read back',
    ],
    ["a uuid tag", withTags({ key: "Uuid", value: "x" }), "Give it as the uuid of the request"],
    ["a payee tag", withTags({ key: "Payee", value: "x" }), "Give it as the payee"],
    [
      "a uuid tag on a posting",
      { ...order, postings: [{ ...shopping, tags: [{ key: "uuid", value: "x" }] }, card] },
      'The key "uuid" of tag 1 of posting 1 is one ledger reads as a uuid for that posting alone',
    ],
    [
      "a tag in a posting's note",
      { ...order, postings: [{ ...shopping, note: "item: cup" }, card] },
      'The note of "Expenses:Shopping" would not read back as given',
    ],
    ["a tag in a note", { ...order, note: "item: cup" }, "The note would not read back as given"],
  ])("refuses %s, and writes nothing", async (_name, transaction, words) => {
    const { orchestrator, text } = setup(opening);
    const response = await orchestrator.appendTransaction({ journals: focus, transaction });
    expect(codesOf(response)).toEqual(["request/invalid"]);
    expect(messagesOf(response)[0]).toContain(words);
    expect(await text()).toBe(opening);
  });

  it.each([
    ["a cost that is not an object", withCost("@@ SGD 18.90")],
    ["a cost amount that is not an amount", withCost({ total: "SGD 18.90" })],
    ["tags that are not a list", { ...order, tags: { item: "mug" } }],
    ["a tag that is not an object", { ...order, tags: ["item: mug"] }],
    ["a tag value that is not text", { ...order, tags: [{ key: "item", value: 7 }] }],
    ["posting tags that are not a list", { ...order, postings: [{ ...shopping, tags: 7 }, card] }],
    ["tags with a gap", { ...order, tags: withGap(order.tags!) }],
    ["tags that are only a gap", { ...order, tags: withGap([undefined]).slice(0, 1) }],
    [
      "posting tags with a gap",
      { ...order, postings: [{ ...shopping, tags: withGap(shopping.tags!) }, card] },
    ],
    ["postings with a gap", { ...order, postings: withGap(order.postings) }],
  ])("answers request/invalid for %s, not a TypeError", async (_name, transaction) => {
    const { orchestrator, text } = setup(opening);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: transaction as unknown as TransactionFields,
    });
    expect(codesOf(response)).toEqual(["request/invalid"]);
    expect(messagesOf(response)[0]).toContain("tags");
    expect(await text()).toBe(opening);
  });
});

/** A tag whose value is so many bytes long, most of them in characters of two. */
function tagOf(bytes: number): readonly [TagFields] {
  return [{ key: "item", value: "é".repeat(Math.floor(bytes / 2)) + "a".repeat(bytes % 2) }];
}

// ledger refuses a whole journal over one line longer than 4,096 bytes with its line ending.
describe("a write whose line would be longer than ledger reads", () => {
  // "    ; item: " is 12 bytes, and the line ending is one more, or two.
  const longestTag = 4096 - 12;

  describe.each([
    ["line feeds", "\n", longestTag - 1],
    ["carriage returns and line feeds", "\r\n", longestTag - 2],
  ])("in a journal with %s", (_name, ending, longest) => {
    const journal = `${opening}\n${written}\n`.replaceAll("\n", ending);

    it("writes the longest tag ledger reads", async () => {
      const { orchestrator, text } = setup(journal);
      const response = await orchestrator.appendTransaction({
        journals: focus,
        transaction: { ...order, tags: tagOf(longest) },
      });
      expect(response.diagnostics).toEqual([]);
      expect(await text()).toContain(`; item: ${tagOf(longest)[0].value}${ending}`);
    });

    it.each<[string, TransactionFields]>([
      ["a tag", { ...order, tags: tagOf(longest + 1) }],
      [
        "a tag on a posting",
        { ...order, postings: [{ ...shopping, tags: tagOf(longest + 1) }, card] },
      ],
      [
        "a posting with a cost",
        { ...order, postings: [{ ...shopping, account: `Expenses:${"a".repeat(4060)}` }, card] },
      ],
      ["a note", { ...order, note: "a".repeat(4096) }],
      ["a payee", { ...order, payee: "a".repeat(4096) }],
    ])(
      "refuses %s one line too long, appended or replaced, and writes nothing",
      async (_what, transaction) => {
        const { orchestrator, text } = setup(journal);
        for (const response of [
          await orchestrator.appendTransaction({ journals: focus, transaction }),
          await orchestrator.replaceTransaction({ journals: focus, uuid, transaction }),
        ]) {
          expect(response.ok).toBe(false);
          expect(codesOf(response)).toEqual(["request/invalid"]);
          expect(messagesOf(response)[0]).toContain("ledger refuses a journal with a line longer");
          expect(await text()).toBe(journal);
        }
      },
    );
  });

  it("refuses a declaration one line too long, and writes nothing", async () => {
    const { orchestrator, text } = setup(opening);
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: `Assets:${"a".repeat(4096)}`,
    });
    expect(codesOf(response)).toEqual(["request/invalid"]);
    expect(await text()).toBe(opening);
  });

  it.each(["\n", "\r\n"])(
    "refuses uuids assigned on a line one too long, ended by %j, and writes nothing",
    async (ending) => {
      const journal = opening.replaceAll("\n", ending);
      const longest = 4096 - "    ; UUID: ".length - ending.length;
      for (const [length, ok] of [
        [longest + 1, false],
        [longest, true],
      ] as const) {
        const store = createMemoryStore({ [address]: journal });
        const orchestrator = createOrchestrator({
          store,
          config: builtinConfig,
          now: () => new Date(2026, 11, 31),
          newUuid: () => "u".repeat(length),
        });
        const response = await orchestrator.assignUuids({ journals: focus });
        expect(response.ok).toBe(ok);
        expect(codesOf(response)).toEqual(ok ? [] : ["request/invalid"]);
        expect((await store.read(address)).text === journal).toBe(!ok);
      }
    },
  );
});

// ledger reads at most 255 bytes of a commodity and 255 characters of a number, and refuses the whole journal over the rest.
describe("a write whose amount would be longer than ledger reads", () => {
  it.each<[string, TransactionFields, TransactionFields, string]>([
    [
      "a cost's commodity",
      withCost({ total: { quantity: "18.90", commodity: `${"é".repeat(127)}S` } }),
      withCost({ total: { quantity: "18.90", commodity: "é".repeat(128) } }),
      'The commodity of the cost of "Expenses:Shopping" is 256 bytes long',
    ],
    [
      "an amount's commodity",
      {
        ...order,
        postings: [
          { ...shopping, amount: { quantity: "1", commodity: "C".repeat(255) } },
          { account: card.account },
        ],
      },
      {
        ...order,
        postings: [
          { ...shopping, amount: { quantity: "1", commodity: "C".repeat(256) } },
          { account: card.account },
        ],
      },
      'The commodity of the amount of "Expenses:Shopping" is 256 bytes long',
    ],
    [
      "a cost's number",
      withCost({ total: { quantity: `1.${"0".repeat(253)}`, commodity: "USD" } }),
      withCost({ total: { quantity: `1.${"0".repeat(254)}`, commodity: "USD" } }),
      'The number of the cost of "Expenses:Shopping" would be 256 characters long',
    ],
    [
      "a unit cost's number",
      withCost({ unit: { quantity: `1.${"0".repeat(253)}`, commodity: "USD" } }),
      withCost({ unit: { quantity: `1.${"0".repeat(254)}`, commodity: "USD" } }),
      'The number of the cost of "Expenses:Shopping" would be 256 characters long',
    ],
    [
      "a cost's number once its group marks are written",
      withCost({ total: sgd(`1000.${"0".repeat(249)}`) }),
      withCost({ total: sgd(`1000.${"0".repeat(250)}`) }),
      'The number of the cost of "Expenses:Shopping" would be 256 characters long',
    ],
  ])("takes %s of 255 and refuses 256, writing nothing", async (_what, longest, longer, words) => {
    const { orchestrator, text } = setup(opening);
    const refused = await orchestrator.appendTransaction({ journals: focus, transaction: longer });
    expect(codesOf(refused)).toEqual(["request/invalid"]);
    expect(messagesOf(refused)[0]).toContain(words);
    expect(await text()).toBe(opening);
    const taken = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...longest,
        postings: [longest.postings[0], { account: "Liabilities:Card" }],
      },
    });
    expect(taken.diagnostics).toEqual([]);
    expect(taken.ok).toBe(true);
  });
});
