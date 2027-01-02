import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { parse } from "@ledgerlib/core";
import { formatJournal, readFormatStyle } from "@ledgerlib/plugins";
import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "../src/index.js";
import type { Orchestrator, Response, TransactionFields } from "../src/index.js";
import { requestIssuesOf } from "../src/diagnostics.js";

const fixtures = join(import.meta.dirname, "fixtures");
const householdPath = "household.journal";
const untaggedPath = "untagged.journal";
const styledPath = "styled.journal";
const reportCommands = ["bal", "reg"] as const;
// ledger's `xact.beg_line` is the transaction's first line, as in the plugins' uuid conformance test.
const uuidByTransactionLine = '%(xact.beg_line) %(tag("uuid"))\n';

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

function fixture(name: string): string {
  return readFileSync(join(fixtures, name), "utf8");
}

function sequenceOfUuids(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
  };
}

function withTemporaryJournals(
  journals: Readonly<Record<string, string>>,
  body: (paths: Readonly<Record<string, string>>) => void,
): void {
  const directory = mkdtempSync(join(tmpdir(), "ledgerlib-write-"));
  try {
    const paths: Record<string, string> = {};
    for (const [name, text] of Object.entries(journals)) {
      paths[name] = join(directory, name);
      writeFileSync(paths[name], text);
    }
    body(paths);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

function focus(address: string): {
  readonly journals: readonly [{ name: string; address: string }];
} {
  return { journals: [{ name: address, address }] };
}

async function textOf(store: JournalStore, address: string): Promise<string> {
  return (await store.read(address)).text;
}

async function expectOk(answer: Promise<Response>): Promise<void> {
  const response = await answer;
  expect({
    ok: response.ok,
    issues: requestIssuesOf(response.diagnostics),
    diagnostics: response.diagnostics,
  }).toEqual({
    ok: true,
    issues: [],
    diagnostics: [],
  });
}

function travel(quantity: string): TransactionFields {
  return {
    date: "2026-02-10",
    payee: "Example Airline",
    postings: [
      { account: "Expenses:Travel", amount: { quantity, commodity: "EUR" } },
      { account: "Assets:Bank:Checking", amount: { quantity: `-${quantity}`, commodity: "EUR" } },
    ],
  };
}

async function writeHousehold(orchestrator: Orchestrator): Promise<void> {
  const household = focus(householdPath);
  await expectOk(orchestrator.declareCommodity({ ...household, commodity: "EUR" }));
  await expectOk(orchestrator.declareAccount({ ...household, account: "Expenses:Food" }));
  await expectOk(orchestrator.declareAccount({ ...household, account: "Expenses:Travel" }));
  await expectOk(
    orchestrator.appendTransaction({
      ...household,
      transaction: {
        date: "2026-02-01",
        status: "cleared",
        code: "1001",
        payee: "Example Grocer",
        note: "weekly shop",
        postings: [
          {
            account: "Expenses:Food",
            amount: { quantity: "50.00", commodity: "USD" },
            note: "fresh produce",
          },
          { account: "Assets:Bank:Checking" },
        ],
      },
    }),
  );
  await expectOk(orchestrator.appendTransaction({ ...household, transaction: travel("200") }));
  await expectOk(
    orchestrator.replaceTransaction({
      ...household,
      uuid: "00000000-0000-4000-8000-000000000002",
      transaction: travel("250"),
    }),
  );
  await expectOk(orchestrator.assignUuids(focus(untaggedPath)));
}

function ledgerUuids(path: string): ReadonlyMap<number, string> {
  const output = runCommand("ledger", ["-f", path, "reg", "--format", uuidByTransactionLine]);
  const uuids = new Map<number, string>();
  for (const row of output.split("\n")) {
    const separator = row.indexOf(" ");
    if (separator > 0) {
      uuids.set(Number(row.slice(0, separator)), row.slice(separator + 1));
    }
  }
  return uuids;
}

describe("the text the write tools produce", () => {
  it("is exactly the pinned fixtures", async () => {
    const store = createMemoryStore({
      [householdPath]: fixture("starting.journal"),
      [untaggedPath]: fixture("untagged-starting.journal"),
    });
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date("2026-03-01T00:00:00Z"),
      newUuid: sequenceOfUuids(),
    });
    await writeHousehold(orchestrator);
    expect(await textOf(store, householdPath)).toBe(fixture("household-written.journal"));
    expect(await textOf(store, untaggedPath)).toBe(fixture("untagged-written.journal"));
  });
});

function groceries(quantity: string): TransactionFields {
  return {
    date: "2026-02-01",
    payee: "Example Grocer",
    postings: [
      { account: "Expenses:Food", amount: { quantity, commodity: "USD" }, note: "weekly shop" },
      { account: "Assets:Bank:Checking" },
    ],
  };
}

async function writeStyled(): Promise<string> {
  const store = createMemoryStore({ [styledPath]: fixture("styled-starting.journal") });
  const orchestrator = createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date("2026-03-01T00:00:00Z"),
    newUuid: sequenceOfUuids(),
  });
  await expectOk(
    orchestrator.appendTransaction({ ...focus(styledPath), transaction: groceries("1250") }),
  );
  await expectOk(
    orchestrator.replaceTransaction({
      ...focus(styledPath),
      uuid: "00000000-0000-4000-8000-000000000001",
      transaction: groceries("1300"),
    }),
  );
  return textOf(store, styledPath);
}

describe("the text the write tools produce in a journal with a formatter style", () => {
  it("is exactly the pinned fixture, already formatted in the journal's style", async () => {
    const written = await writeStyled();
    expect(written).toBe(fixture("styled-written.journal"));
    const { tables } = parse(written);
    const { style } = readFormatStyle(tables, "styled");
    expect(style).toEqual({ indent: 2, amountColumn: 40 });
    expect(formatJournal(tables, style ?? { indent: 4 })).toBe(written);
  });
});

const commaPath = "comma.journal";

function euroGroceries(quantity: string): TransactionFields {
  return {
    date: "2026-02-01",
    payee: "Example Grocer",
    postings: [
      { account: "Expenses:Food", amount: { quantity, commodity: "EUR" }, note: "weekly shop" },
      { account: "Assets:Bank:Checking" },
    ],
  };
}

// A journal read with a decimal comma: a commodity with a style, one declared with none, and a replace.
async function writeComma(): Promise<string> {
  const store = createMemoryStore({ [commaPath]: fixture("comma-starting.journal") });
  const orchestrator = createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date("2026-03-01T00:00:00Z"),
    newUuid: sequenceOfUuids(),
  });
  const comma = focus(commaPath);
  await expectOk(orchestrator.declareCommodity({ ...comma, commodity: "USD" }));
  await expectOk(
    orchestrator.appendTransaction({ ...comma, transaction: euroGroceries("1250.5") }),
  );
  await expectOk(
    orchestrator.appendTransaction({
      ...comma,
      transaction: {
        date: "2026-02-10",
        payee: "Example Airline",
        postings: [
          { account: "Expenses:Travel", amount: { quantity: "1200.75", commodity: "USD" } },
          { account: "Assets:Bank:Checking", amount: { quantity: "-1200.75", commodity: "USD" } },
        ],
      },
    }),
  );
  await expectOk(
    orchestrator.replaceTransaction({
      ...comma,
      uuid: "00000000-0000-4000-8000-000000000001",
      transaction: euroGroceries("1300"),
    }),
  );
  return textOf(store, commaPath);
}

describe("the text the write tools produce in a journal read with a decimal comma", () => {
  it("is exactly the pinned fixture, with every amount in the journal's marks", async () => {
    expect(await writeComma()).toBe(fixture("comma-written.journal"));
  });
});

const costsPath = "costs-and-tags.journal";

function shopping(tags: TransactionFields["tags"]): TransactionFields {
  return {
    date: "2026-12-30",
    payee: "Example Shop",
    ...(tags === undefined ? {} : { tags }),
    postings: [
      {
        account: "Expenses:Shopping",
        amount: { quantity: "100.00", commodity: "CNY" },
        cost: { total: { quantity: "1018.9", commodity: "SGD" } },
        note: "boxed",
        tags: [{ key: "colour", value: "blue" }],
      },
      { account: "Liabilities:Card", amount: { quantity: "-1018.9", commodity: "SGD" } },
    ],
  };
}

// A total and a unit cost, a key given twice, a tag value holding a date, and a replace that adds tags.
async function writeCostsAndTags(): Promise<string> {
  const store = createMemoryStore({ [costsPath]: fixture("costs-and-tags-starting.journal") });
  const orchestrator = createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date("2027-01-01T00:00:00Z"),
    newUuid: sequenceOfUuids(),
  });
  const costs = focus(costsPath);
  await expectOk(orchestrator.appendTransaction({ ...costs, transaction: shopping(undefined) }));
  await expectOk(
    orchestrator.appendTransaction({
      ...costs,
      transaction: {
        date: "2026-12-31",
        status: "cleared",
        payee: "Example Shop",
        tags: [{ key: "order", value: "refund" }],
        postings: [
          { account: "Liabilities:Card", amount: { quantity: "9.45", commodity: "SGD" } },
          {
            account: "Expenses:Shopping",
            amount: { quantity: "-50.00", commodity: "CNY" },
            cost: { unit: { quantity: "0.189", commodity: "SGD" } },
          },
        ],
      },
    }),
  );
  await expectOk(
    orchestrator.replaceTransaction({
      ...costs,
      uuid: "00000000-0000-4000-8000-000000000001",
      transaction: shopping([
        { key: "item", value: "kettle" },
        { key: "order", value: "due [2026-01-05]" },
        { key: "item", value: "mug" },
      ]),
    }),
  );
  return textOf(store, costsPath);
}

describe("the text the write tools produce with costs and tags", () => {
  it("is exactly the pinned fixture, already formatted", async () => {
    const written = await writeCostsAndTags();
    expect(written).toBe(fixture("costs-and-tags-written.journal"));
    expect(formatJournal(parse(written).tables, { indent: 4 })).toBe(written);
  });
});

describe.skipIf(detection.status === "absent")("what the write tools write, against ledger", () => {
  const written = {
    household: fixture("household-written.journal"),
    untagged: fixture("untagged-written.journal"),
    styled: fixture("styled-written.journal"),
    comma: fixture("comma-written.journal"),
    "costs-and-tags": fixture("costs-and-tags-written.journal"),
  };

  it.each(["household", "untagged", "styled", "comma", "costs-and-tags"] as const)(
    "passes ledger --pedantic and answers bal and reg for the %s journal",
    (name) => {
      withTemporaryJournals({ [`${name}.journal`]: written[name] }, (paths) => {
        const path = paths[`${name}.journal`] ?? "";
        for (const command of ["print", ...reportCommands]) {
          const { status, stderr } = runProcess("ledger", ["--pedantic", "-f", path, command]);
          expect({ command, status, stderr }).toEqual({ command, status: 0, stderr: "" });
        }
      });
    },
  );

  it("reads as the same journal as an equivalent layout of the same entries", () => {
    withTemporaryJournals(
      {
        "written.journal": written.household,
        "equivalent.journal": fixture("household-equivalent.journal"),
      },
      (paths) => {
        const writtenPath = paths["written.journal"] ?? "";
        const equivalentPath = paths["equivalent.journal"] ?? "";
        for (const command of ["print", ...reportCommands]) {
          expect(runCommand("ledger", ["-f", writtenPath, command])).toBe(
            runCommand("ledger", ["-f", equivalentPath, command]),
          );
        }
      },
    );
  });

  it("reads a journal written with a decimal comma as the same entries with their numerals spelled otherwise", () => {
    withTemporaryJournals(
      {
        "written.journal": written.comma,
        "equivalent.journal": fixture("comma-equivalent.journal"),
      },
      (paths) => {
        const writtenPath = paths["written.journal"] ?? "";
        const equivalentPath = paths["equivalent.journal"] ?? "";
        for (const command of ["print", ...reportCommands]) {
          expect(runCommand("ledger", ["-f", writtenPath, command])).toBe(
            runCommand("ledger", ["-f", equivalentPath, command]),
          );
        }
      },
    );
  });

  it("gives ledger the quantities the requests asked for in a journal written with a decimal comma", () => {
    withTemporaryJournals({ "comma.journal": written.comma }, (paths) => {
      const quantities = runCommand("ledger", [
        "-f",
        paths["comma.journal"] ?? "",
        "reg",
        "--format",
        "%(account) %(quantity(amount)) %(commodity(amount))\n",
      ]);
      expect(quantities.split("\n").filter((line) => line !== "")).toEqual([
        "Assets:Bank:Checking 3000 EUR",
        "Income:Salary -3000 EUR",
        "Expenses:Food 1300 EUR",
        "Assets:Bank:Checking -1300 EUR",
        "Expenses:Travel 1200,75 USD",
        "Assets:Bank:Checking -1200,75 USD",
      ]);
    });
  });

  it("reads costs and tags as an equivalent layout of the same entries", () => {
    withTemporaryJournals(
      {
        "written.journal": written["costs-and-tags"],
        "equivalent.journal": fixture("costs-and-tags-equivalent.journal"),
      },
      (paths) => {
        const writtenPath = paths["written.journal"] ?? "";
        const equivalentPath = paths["equivalent.journal"] ?? "";
        for (const report of [["print"], ["bal"], ["bal", "-B"], ["reg"], ["reg", "-B"]]) {
          expect(runCommand("ledger", ["-f", writtenPath, ...report])).toBe(
            runCommand("ledger", ["-f", equivalentPath, ...report]),
          );
        }
      },
    );
  });

  it("gives ledger the costs and tags the requests asked for", () => {
    withTemporaryJournals({ "costs.journal": written["costs-and-tags"] }, (paths) => {
      const read = runCommand("ledger", [
        "-f",
        paths["costs.journal"] ?? "",
        "reg",
        "--format",
        '%(date)|%(payee)|%(account)|%(quantity(cost))|%(tag("item"))|%(tag("order"))|%(tag("colour"))\n',
      ]);
      expect(read.split("\n").filter((line) => line.startsWith("2026/12/3"))).toEqual([
        "2026/12/30|Example Shop|Expenses:Shopping|1018.9|mug|due [2026-01-05]|blue",
        "2026/12/30|Example Shop|Liabilities:Card|-1018.9|mug|due [2026-01-05]|",
        "2026/12/31|Example Shop|Liabilities:Card|9.45||refund|",
        "2026/12/31|Example Shop|Expenses:Shopping|-9.45||refund|",
      ]);
    });
  });

  // The longest tag a write takes is the longest ledger reads, and a byte more is refused by both.
  it.each([
    ["line feeds", "\n", 4083],
    ["carriage returns and line feeds", "\r\n", 4082],
  ])("takes the longest line ledger reads in a journal with %s", async (_name, ending, longest) => {
    const start = fixture("costs-and-tags-starting.journal").replaceAll(/\r?\n/g, ending);
    const store = createMemoryStore({ [costsPath]: start });
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date("2027-01-01T00:00:00Z"),
      newUuid: sequenceOfUuids(),
    });
    const value = `é${"a".repeat(longest - 2)}`;
    const append = (item: string) =>
      orchestrator.appendTransaction({
        ...focus(costsPath),
        transaction: shopping([{ key: "item", value: item }]),
      });
    expect((await append(`${value}a`)).ok).toBe(false);
    expect(await textOf(store, costsPath)).toBe(start);
    await expectOk(append(value));
    const after = await textOf(store, costsPath);
    withTemporaryJournals(
      { "longest.journal": after, "longer.journal": after.replace(value, `${value}a`) },
      (paths) => {
        const tag = ["reg", "Shopping", "--format", '%(tag("item"))\n'];
        expect(runCommand("ledger", ["-f", paths["longest.journal"] ?? "", ...tag])).toBe(
          `${value}\n`,
        );
        expect(() => runCommand("ledger", ["-f", paths["longer.journal"] ?? "", ...tag])).toThrow(
          "Line exceeds 4096 characters",
        );
      },
    );
  });

  it.each(["\u00a0", "\u2003kettle\u00a0", "\u0085", "\u2028"])(
    "gives ledger the tag value %j, which only ASCII whitespace could leave empty",
    async (value) => {
      const store = createMemoryStore({ [costsPath]: fixture("costs-and-tags-starting.journal") });
      const orchestrator = createOrchestrator({
        store,
        config: builtinConfig,
        now: () => new Date("2027-01-01T00:00:00Z"),
        newUuid: sequenceOfUuids(),
      });
      await expectOk(
        orchestrator.appendTransaction({
          ...focus(costsPath),
          transaction: shopping([{ key: "item", value }]),
        }),
      );
      const after = await textOf(store, costsPath);
      withTemporaryJournals({ "spaces.journal": after }, (paths) => {
        const tag = ["reg", "Shopping", "--format", '<%(tag("item"))>\n'];
        expect(runCommand("ledger", ["-f", paths["spaces.journal"] ?? "", ...tag])).toBe(
          `<${value}>\n`,
        );
      });
    },
  );

  // Why a write refuses a longer commodity or number, in an amount or a cost: ledger refuses the whole journal.
  it.each([
    ["a commodity", (length: number) => `1 ${"C".repeat(length)}`],
    ["a commodity of two-byte characters", (length: number) => `1 ${"é".repeat(length / 2)}`],
    ["a number", (length: number) => `1.${"0".repeat(length - 2)} USD`],
  ])("shows ledger refusing %s of 256 bytes, and reading a shorter one", (_name, amountOf) => {
    const journalOf = (length: number) => {
      const long = amountOf(length);
      return `2026-01-01 A\n    Assets:A  ${long}\n    Assets:B\n\n2026-01-02 B\n    Assets:A  2 ACME @ ${long}\n    Assets:B\n`;
    };
    withTemporaryJournals(
      { "read.journal": journalOf(254), "refused.journal": journalOf(256) },
      (paths) => {
        expect(runCommand("ledger", ["-f", paths["read.journal"] ?? "", "reg"])).not.toBe("");
        expect(() => runCommand("ledger", ["-f", paths["refused.journal"] ?? "", "reg"])).toThrow(
          "Error",
        );
      },
    );
  });

  // Why a row lists such a tag as lost: ledger reads no tag or another key there, and a write would leave the character out.
  it.each([
    ["; item:\u000bkettle", ""],
    ["; \fitem: kettle", ""],
    ["; item: kettle", "kettle"],
  ])("reads the tag in %j as %j", (comment, value) => {
    const text = `2026-01-01 A\n    ${comment}\n    Assets:A  1 USD\n    Assets:B\n`;
    withTemporaryJournals({ "tag.journal": text }, (paths) => {
      const tag = ["reg", "Assets:A", "--format", '%(tag("item"))\n'];
      expect(runCommand("ledger", ["-f", paths["tag.journal"] ?? "", ...tag])).toBe(`${value}\n`);
    });
  });

  // Why a write refuses a payee tag: ledger would show another payee than the field gives.
  it("shows ledger reading a payee tag in place of the payee", () => {
    const tagged = written["costs-and-tags"].replace("; order: refund", "; payee: Example Cafe");
    withTemporaryJournals({ "payee.journal": tagged }, (paths) => {
      const payees = runCommand("ledger", [
        "-f",
        paths["payee.journal"] ?? "",
        "reg",
        "--format",
        "%(payee)\n",
      ]);
      expect(payees).toContain("Example Cafe");
    });
  });

  it("gives ledger the uuids the orchestrator assigned", () => {
    withTemporaryJournals(
      { "household.journal": written.household, "untagged.journal": written.untagged },
      (paths) => {
        const household = [...ledgerUuids(paths["household.journal"] ?? "").values()];
        const untagged = [...ledgerUuids(paths["untagged.journal"] ?? "").values()];
        expect(household).toEqual([
          "00000000-0000-4000-8000-0000000000a1",
          "00000000-0000-4000-8000-000000000001",
          "00000000-0000-4000-8000-000000000002",
        ]);
        expect(untagged).toEqual([
          "00000000-0000-4000-8000-000000000003",
          "00000000-0000-4000-8000-000000000004",
        ]);
      },
    );
  });
});
