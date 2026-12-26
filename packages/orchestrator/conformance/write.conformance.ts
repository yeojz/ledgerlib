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

describe.skipIf(detection.status === "absent")("what the write tools write, against ledger", () => {
  const written = {
    household: fixture("household-written.journal"),
    untagged: fixture("untagged-written.journal"),
    styled: fixture("styled-written.journal"),
    comma: fixture("comma-written.journal"),
  };

  it.each(["household", "untagged", "styled", "comma"] as const)(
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
