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
      expect.objectContaining({ tags: order.tags, postings: [shopping, card], beyondFields: [] }),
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
    expect(response.rows).toEqual([expect.objectContaining({ note: "gift", beyondFields: [] })]);
  });

  // A no-break space, a colon inside and a date in brackets all stay part of the tag, as ledger reads them.
  it.each([
    ["no-break\u00a0space", "x"],
    ["a:b", "c: d"],
    ["K", ":a:b:"],
    ["due", "[2026-01-05]"],
    ["size", '"20 cm"; blue'],
  ])("writes the tag %j with the value %j, and its row gives it back", async (key, value) => {
    const { orchestrator, text } = setup(opening);
    const tags = [{ key, value }];
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: { ...order, tags },
    });
    expect(response.diagnostics).toEqual([]);
    expect(response.rows).toEqual([expect.objectContaining({ tags, beyondFields: [] })]);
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
    ["an empty tag value", withTags({ key: "item", value: " " }), "The value of tag 1 is empty"],
    [
      "a tag value with a line break",
      withTags({ key: "item", value: "a\nb" }),
      "The value of tag 1 has a line break",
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
