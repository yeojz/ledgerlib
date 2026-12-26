import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import type { Response, JournalInput, LoadedConfig, TransactionFields } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

// A write into a journal read with a decimal comma writes its amounts in that journal's marks.

const existingUuid = "11111111-1111-4111-8111-111111111111";
const address = "main.journal";
const focus: readonly [JournalInput] = [{ name: "main", address }];

const opening = [
  "2024-01-02 Opening balance",
  `    ; UUID: ${existingUuid}`,
  "    Assets:Bank:Checking  1.000,00 EUR",
  "    Equity:Opening",
  "",
].join("\n");

const declared = `--decimal-comma\n\naccount Assets:Bank:Checking\n\n${opening}`;
const undeclared = `account Assets:Bank:Checking\n\n${opening}`;

// One and a half dollars, written 1.500 in a request, which a decimal comma journal writes 1,500.
const purchase: TransactionFields = {
  date: "2024-01-04",
  payee: "Example Cafe",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "1.500", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

function setup(text: string, config: LoadedConfig = builtinConfig) {
  const store = createMemoryStore({ [address]: text });
  let next = 1;
  const orchestrator = createOrchestrator({
    store,
    config,
    now: () => new Date(2025, 0, 2),
    newUuid: () => {
      const uuid = `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
      next += 1;
      return uuid;
    },
  });
  return { orchestrator, textNow: async () => (await store.read(address)).text };
}

function codesOf(response: Response): readonly string[] {
  return requestIssuesOf(response.diagnostics).map(({ code }) => code);
}

const commaDefault: LoadedConfig = { ...builtinConfig, decimalMark: "," };

describe("a write into a journal read with a decimal comma", () => {
  it.each([
    ["declares it with the line", declared, builtinConfig],
    ["takes it from the config's default", undeclared, commaDefault],
  ])(
    "appends to a journal that %s with a comma before the decimals of a commodity it has no style for",
    async (_, text, config) => {
      const { orchestrator, textNow } = setup(text, config);
      const response = await orchestrator.appendTransaction({
        journals: focus,
        transaction: purchase,
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([]);
      expect(response.ok).toBe(true);
      expect(await textNow()).toContain("    Expenses:Food  1,500 USD\n");
    },
  );

  it("writes a commodity it has a style for in that style's marks", async () => {
    const { orchestrator, textNow } = setup(declared);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        ...purchase,
        postings: [
          { account: "Expenses:Food", amount: { quantity: "1250.5", commodity: "EUR" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textNow()).toContain("    Expenses:Food  1.250,50 EUR\n");
  });

  it("replaces a transaction in the journal's marks", async () => {
    const { orchestrator, textNow } = setup(declared);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: {
        date: "2024-01-02",
        payee: "Opening balance",
        postings: [
          { account: "Assets:Bank:Checking", amount: { quantity: "2000", commodity: "EUR" } },
          { account: "Equity:Opening" },
        ],
      },
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textNow()).toContain("    Assets:Bank:Checking  2.000,00 EUR\n");
  });

  it("still declares an account, which writes no amount", async () => {
    const { orchestrator, textNow } = setup(declared);
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.ok).toBe(true);
    expect(await textNow()).toContain("account Expenses:Food");
  });

  it("still assigns uuids, which writes no amount", async () => {
    const plain =
      "--decimal-comma\n\n2024-01-03 Grocer\n    Expenses:Food  12,50 EUR\n    Assets:Bank:Checking\n";
    const { orchestrator, textNow } = setup(plain);
    const response = await orchestrator.assignUuids({ journals: focus });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.ok).toBe(true);
    expect(await textNow()).toContain("; UUID: 00000000-0000-4000-8000-000000000001");
    expect(await textNow()).toContain("12,50 EUR");
  });

  it("appends to a full-stop journal as before", async () => {
    const { orchestrator, textNow } = setup(
      "account Assets:Bank:Checking\n\n2024-01-02 Opening balance\n    Assets:Bank:Checking  1,000.00 EUR\n    Equity:Opening\n",
    );
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: purchase,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textNow()).toContain("1.500 USD");
  });
});

describe("a write into a decimal comma journal that already holds an error", () => {
  // The declaration after an amount is refused, so the journal reads its EUR in a style the write cannot read back.
  const afterAmount = readFileSync(
    join(import.meta.dirname, "../../core/fixtures/invalid/decimal-comma-after-amount.journal"),
    "utf8",
  );

  it("answers that the journal has errors, not that the request is invalid", async () => {
    const { orchestrator, textNow } = setup(afterAmount);
    const response = await orchestrator.appendTransaction({
      journals: focus,
      transaction: {
        date: "2024-01-03",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "1000", commodity: "EUR" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(codesOf(response)).toEqual(["journal/has-errors"]);
    expect(response.diagnostics.map(({ code }) => code)).toContain(
      "syntax/number-format-after-amount",
    );
    expect(await textNow()).toBe(afterAmount);
  });

  it("answers that the journal has errors for a replace whose amount would not read back", async () => {
    const before = [
      "2024-01-01 Before the line",
      `    ; UUID: ${existingUuid}`,
      "    Expenses:Food    1.000 EUR",
      "    Assets:Bank:Checking",
      "",
      "--decimal-comma",
      "",
    ].join("\n");
    const { orchestrator, textNow } = setup(before);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: {
        date: "2024-01-01",
        payee: "Before the line",
        postings: [
          { account: "Expenses:Food", amount: { quantity: "1000", commodity: "EUR" } },
          { account: "Assets:Bank:Checking" },
        ],
      },
    });
    expect(codesOf(response)).toEqual(["journal/has-errors"]);
    expect(response.diagnostics.map(({ code }) => code)).toContain(
      "syntax/number-format-after-amount",
    );
    expect(await textNow()).toBe(before);
  });
});

// A balanced opening, with a note when one is given.
const balanced = (note?: string): TransactionFields => ({
  date: "2024-01-02",
  payee: "Opening balance",
  ...(note !== undefined && { note }),
  postings: [
    { account: "Assets:Bank:Checking", amount: { quantity: "100.00", commodity: "USD" } },
    { account: "Equity:Opening", amount: { quantity: "-100.00", commodity: "USD" } },
  ],
});

// A field that holds ledger syntax is the request's fault whatever the journal holds: only an
// amount that would not read back may be the journal's, so only that answers that it has errors.
describe("a write whose field would not read back, into a journal that holds an error", () => {
  const unbalanced = [
    "2024-01-02 Opening balance",
    `    ; UUID: ${existingUuid}`,
    "    Assets:Bank:Checking  100.00 USD",
    "    Equity:Opening  -90.00 USD",
    "",
  ].join("\n");

  it("refuses a note that holds a tag as an invalid request, naming the note", async () => {
    const { orchestrator, textNow } = setup(unbalanced);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: balanced("kind: opening"),
    });
    expect(codesOf(response)).toEqual(["request/invalid"]);
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toMatch(
      /^The note would not read back as given/,
    );
    expect(await textNow()).toBe(unbalanced);
  });

  it("writes the same replace without the note, which fixes the journal", async () => {
    const { orchestrator, textNow } = setup(unbalanced);
    const response = await orchestrator.replaceTransaction({
      journals: focus,
      uuid: existingUuid,
      transaction: balanced(),
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textNow()).toContain("    Equity:Opening  -100.00 USD");
  });
});

describe("a request's decimal mark", () => {
  it.each([";", "comma", 1, ""])(
    "refuses %j, which is neither a full stop nor a comma, as request/invalid",
    async (decimalMark) => {
      const { orchestrator } = setup(undeclared);
      const response = await orchestrator.balance({
        journals: focus,
        decimalMark: decimalMark as never,
      });
      expect(codesOf(response)).toEqual(["request/invalid"]);
      expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain('"." or ","');
    },
  );

  it("is refused on a write, which reads its journals with the config's default", async () => {
    const { orchestrator, textNow } = setup(undeclared);
    const response = await orchestrator.declareAccount({
      journals: focus,
      account: "Expenses:Food",
      ...({ decimalMark: "," } as object),
    });
    expect(codesOf(response)).toEqual(["request/invalid"]);
    expect(await textNow()).toBe(undeclared);
  });
});
