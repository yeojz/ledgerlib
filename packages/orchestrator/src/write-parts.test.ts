import { describe, expect, it } from "vitest";
import { definePlugin } from "@ledgerlib/core";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import {
  createMemoryStore,
  versionOfText,
  movedVersionMessage,
  type JournalStore,
} from "@ledgerlib/store";
import type {
  Orchestrator,
  Response,
  JournalInput,
  LineIssue,
  LoadedConfig,
  TransactionFields,
} from "./types.js";
import { lineIssuesOf, requestIssuesOf } from "./diagnostics.js";

// A write to a journal with parts changes exactly one address, the part it writes, and
// its check reads the whole journal with that change, in every journal of the request.

const first = "00000000-0000-4000-8000-000000000001";
const kept = "00000000-0000-4000-8000-000000000007";

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

function grocer(date: string, uuid?: string): string {
  const note = uuid === undefined ? "" : `    ; UUID: ${uuid}\n`;
  return `${date} Example Grocer\n${note}    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n`;
}

const lunch: TransactionFields = {
  date: "2024-03-01",
  payee: "Example Cafe",
  postings: [
    {
      account: "Expenses:Food",
      amount: { quantity: "15.00", commodity: "SGD" },
    },
    { account: "Assets:Bank:Checking" },
  ],
};

/** The text an append writes for `lunch` under `uuid`, with `ending` as its line ending. */
function lunchText(uuid: string, ending = "\n"): string {
  return [
    "2024-03-01 Example Cafe",
    `    ; UUID: ${uuid}`,
    "    Expenses:Food  15.00 SGD",
    "    Assets:Bank:Checking",
  ].join(ending);
}

const household: readonly [JournalInput] = [{ name: "household", address: "household.journal" }];

function orchestratorOver(store: JournalStore, newUuid: () => string = () => first): Orchestrator {
  return createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid,
  });
}

/** A memory store whose read also takes `./` before an address, as a store with more than one spelling does. */
function spellingStore(journals: Readonly<Record<string, string>>): JournalStore {
  const inner = createMemoryStore(journals);
  return {
    ...inner,
    read: (address) => inner.read(address.startsWith("./") ? address.slice(2) : address),
  };
}

/** The error line issues; a uuid two journals of the request share, as a journal and its part do, is only a warning. */
function errorsOf(response: Response): readonly LineIssue[] {
  return lineIssuesOf(response.diagnostics).filter(({ severity }) => severity === "error");
}

async function textOf(store: JournalStore, address: string): Promise<string> {
  return (await store.read(address)).text;
}

describe("replace_transaction in a journal with parts", () => {
  const top = `${opening}\ninclude parts/2024.journal\n`;
  const part = `${grocer("2024-02-01", kept)}\n${grocer("2024-02-03")}`;
  const replaced = `${lunchText(kept)}\n\n${grocer("2024-02-03")}`;

  it("writes the part that holds the uuid, and nothing else", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "parts/2024.journal",
      version: versionOfText(replaced),
      changed: true,
    });
    expect(response.rows?.[0]).toMatchObject({
      address: "parts/2024.journal",
      line: 1,
    });
    expect(await textOf(store, "parts/2024.journal")).toBe(replaced);
    expect(await textOf(store, "household.journal")).toBe(top);
  });

  it("checks the part's version, not the top part's, against expectedVersion", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
    });
    const orchestrator = orchestratorOver(store);
    const stale = await orchestrator.replaceTransaction({
      journals: household,
      uuid: kept,
      expectedVersion: versionOfText(top),
      transaction: lunch,
    });
    expect(requestIssuesOf(stale.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/moved",
        subject: "parts/2024.journal",
        message: `parts/2024.journal is at version ${versionOfText(part)}, not the expected version ${versionOfText(top)}, so something changed it after it was read. Read it again, then send the write with its new version.`,
      },
    ]);
    expect(await textOf(store, "parts/2024.journal")).toBe(part);
    const current = await orchestrator.replaceTransaction({
      journals: household,
      uuid: kept,
      expectedVersion: versionOfText(part),
      transaction: lunch,
    });
    expect(current.written?.changed).toBe(true);
  });

  it("names the part, at its version, when the fields are already there", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": replaced,
    });
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(response.written).toEqual({
      address: "parts/2024.journal",
      version: versionOfText(replaced),
      changed: false,
    });
  });

  it("refuses a uuid in a part the journal reads twice, as several transactions hold it", async () => {
    const twice = `${top}include parts/2024.journal\n`;
    const store = createMemoryStore({
      "household.journal": twice,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/shared-uuid",
    ]);
    expect(await textOf(store, "parts/2024.journal")).toBe(part);
  });

  it("refuses a uuid two parts hold", async () => {
    const store = createMemoryStore({
      "household.journal": `${top}include parts/2025.journal\n`,
      "parts/2024.journal": part,
      "parts/2025.journal": grocer("2025-01-01", kept),
    });
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/shared-uuid",
    ]);
  });

  it("replaces the last transaction of a part with no final line ending, joining no lines", async () => {
    const unended = `${grocer("2024-02-01")}\n${grocer("2024-02-03", kept).slice(0, -1)}`;
    const store = createMemoryStore({
      "household.journal": `${top}\n${grocer("2024-04-01")}`,
      "parts/2024.journal": unended,
    });
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "parts/2024.journal")).toBe(
      `${grocer("2024-02-01")}\n${lunchText(kept)}`,
    );
    expect(await textOf(store, "household.journal")).toBe(`${top}\n${grocer("2024-04-01")}`);
  });
});

describe("append_transaction with a part", () => {
  const top = `${opening}\ninclude parts/*.journal\n`;
  const part = grocer("2024-02-01");

  it("appends to the end of that part, named in any spelling the store reads", async () => {
    const store = spellingStore({
      "household.journal": `${top}\n${grocer("2024-12-01")}`,
      "parts/2024.journal": part,
      "parts/2025.journal": grocer("2025-01-01"),
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "./parts/2024.journal",
      transaction: lunch,
    });
    const written = `${part}\n${lunchText(first)}\n`;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "parts/2024.journal",
      version: versionOfText(written),
      changed: true,
    });
    expect(response.rows?.[0]).toMatchObject({
      address: "parts/2024.journal",
      line: 5,
    });
    expect(await textOf(store, "parts/2024.journal")).toBe(written);
    expect(await textOf(store, "parts/2025.journal")).toBe(grocer("2025-01-01"));
  });

  it("appends to the top part when part names it", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "household.journal",
      transaction: lunch,
    });
    expect(response.written?.address).toBe("household.journal");
    expect(await textOf(store, "household.journal")).toBe(`${top}\n${lunchText(first)}\n`);
  });

  it("ends a part's last line first when it has none, so no lines join", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part.slice(0, -1),
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "parts/2024.journal")).toBe(`${part}\n${lunchText(first)}\n`);
  });

  it("writes the part's own line ending, not the top part's", async () => {
    const crlf = part.replaceAll("\n", "\r\n");
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": crlf,
    });
    await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(await textOf(store, "parts/2024.journal")).toBe(
      `${crlf}\r\n${lunchText(first, "\r\n")}\r\n`,
    );
  });

  it("refuses a journal the focus journal does not read, writing nothing", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
      "other.journal": opening,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "other.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/not-a-part",
        subject: "other.journal",
        message:
          "other.journal is not a part of household.journal: no include line of the journal reads it. Name a part the journal reads, as the answer's parts list them, or one that an include line of household.journal would read once it exists.",
      },
    ]);
    expect(response.written).toBeUndefined();
    expect(await textOf(store, "other.journal")).toBe(opening);
  });

  it("creates a part one include line would read, its first bytes the entry and the line ending of the part holding that line", async () => {
    const crlfTop = top.replaceAll("\n", "\r\n");
    const store = createMemoryStore({
      "household.journal": crlfTop,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2025.journal",
      transaction: lunch,
    });
    const created = `${lunchText(first, "\r\n")}\r\n`;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "parts/2025.journal",
      version: versionOfText(created),
      changed: true,
    });
    expect(response.rows?.[0]).toMatchObject({
      address: "parts/2025.journal",
      line: 1,
    });
    expect(await textOf(store, "parts/2025.journal")).toBe(created);
    // The answer lists the parts as they were read, before the write created one.
    expect(response.journals[0]?.parts).toEqual([
      { address: "parts/2024.journal", version: versionOfText(part) },
    ]);
  });

  it("creates the part a plain include line names, curing its missing part", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/2025.journal\n`,
      "parts/notes.txt": "",
    });
    const before = await orchestratorOver(store).validate({ journals: household });
    expect(before.diagnostics.map(({ code }) => code)).toEqual(["include/missing"]);
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2025.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "parts/2025.journal")).toBe(`${lunchText(first)}\n`);
  });

  it.each([
    {
      case: "no include line would read it",
      journals: { "household.journal": top, "parts/2024.journal": part },
      named: "elsewhere/2025.journal",
      why: "nothing is there, and no include line of the journal would read it",
    },
    {
      case: "its folder does not exist",
      journals: {
        "household.journal": `${opening}\ninclude parts/2025/*.journal\n`,
      },
      named: "parts/2025/01.journal",
      why: "nothing is there, and no include line of the journal would read it",
    },
    {
      case: "two include lines would read it",
      journals: {
        "household.journal": `${top}include parts/2*.journal\n`,
        "parts/2024.journal": part,
      },
      named: "parts/2025.journal",
      why: "nothing is there, and the journal's include lines would read it 2 times",
    },
  ])("refuses to create a part when $case", async ({ journals, named, why }) => {
    const store = createMemoryStore(journals);
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: named,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/not-a-part",
        subject: named,
        message: `${named} is not a part of household.journal: ${why}. Name a part the journal reads, as the answer's parts list them, or one that an include line of household.journal would read once it exists.`,
      },
    ]);
    await expect(store.read(named)).rejects.toMatchObject({
      code: "journal/missing",
    });
  });

  it("answers a replay whose uuid is already in another part as done, naming that part", async () => {
    const held = `${grocer("2024-02-01")}\n${lunchText(kept)}\n`;
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": held,
      "parts/2025.journal": grocer("2025-01-01"),
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2025.journal",
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "parts/2024.journal",
      version: versionOfText(held),
      changed: false,
    });
    expect(response.rows?.[0]).toMatchObject({
      address: "parts/2024.journal",
      line: 5,
    });
    expect(await textOf(store, "parts/2025.journal")).toBe(grocer("2025-01-01"));
  });

  it("refuses an expected version for a part it would create", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2025.journal",
      expectedVersion: versionOfText(top),
      transaction: lunch,
    });
    expect(
      requestIssuesOf(response.diagnostics).map(({ code, subject }) => ({ code, subject })),
    ).toEqual([{ code: "journal/missing", subject: "parts/2025.journal" }]);
  });
});

describe("append_transaction with no part, in a journal with parts", () => {
  const part = grocer("2024-02-01");

  it("appends to the end of the top part, after every part, whatever its include lines read", async () => {
    const top = `${opening}\ninclude parts/*.journal\n`;
    const store = createMemoryStore({ "household.journal": top, "parts/2024.journal": part });
    const orchestrator = orchestratorOver(store);
    const response = await orchestrator.appendTransaction({
      journals: household,
      expectedVersion: versionOfText(top),
      transaction: lunch,
    });
    const written = `${top}\n${lunchText(first)}\n`;
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "household.journal",
      version: versionOfText(written),
      changed: true,
    });
    expect(await textOf(store, "household.journal")).toBe(written);
    expect(await textOf(store, "parts/2024.journal")).toBe(part);
    const listed = await orchestrator.transactions({ journals: household });
    expect(listed.rows?.map((row) => [row["address"], row["line"]])).toEqual([
      ["household.journal", 1],
      ["parts/2024.journal", 1],
      ["household.journal", 7],
    ]);
  });

  it("ends a last include line that has no line ending, so the entry is read after the parts", async () => {
    const top = `${opening}\ninclude parts/*.journal`;
    const store = createMemoryStore({ "household.journal": top, "parts/2024.journal": part });
    const orchestrator = orchestratorOver(store);
    const response = await orchestrator.appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "household.journal")).toBe(`${top}\n\n${lunchText(first)}\n`);
    const listed = await orchestrator.transactions({ journals: household });
    expect(listed.rows?.at(-1)).toMatchObject({ address: "household.journal", line: 7 });
  });

  it("refuses when the top part ends inside a comment block left open, writing nothing", async () => {
    const top = `${opening}\ninclude parts/*.journal\n\ncomment\nnotes for later\n`;
    const store = createMemoryStore({ "household.journal": top, "parts/2024.journal": part });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(
      requestIssuesOf(response.diagnostics).map(({ code, subject }) => ({ code, subject })),
    ).toEqual([{ code: "journal/entry-not-read", subject: "household.journal" }]);
    expect(await textOf(store, "household.journal")).toBe(top);
  });
});

describe("declare_account in a journal with parts", () => {
  it("goes after the last declaration of its kind, in the part that holds it", async () => {
    const store = createMemoryStore({
      "household.journal": `include accounts.journal\n\n${opening}\ninclude parts/*.journal\n`,
      "accounts.journal": "account Assets:Bank:Checking\naccount Equity:Opening\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("accounts.journal");
    expect(await textOf(store, "accounts.journal")).toBe(
      "account Assets:Bank:Checking\naccount Equity:Opening\naccount Expenses:Food\n",
    );
  });

  it("goes at the start of a part when its first entry is the first transaction, not in the part holding its include line", async () => {
    const store = createMemoryStore({
      "household.journal": "include parts/*.journal\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("parts/2024.journal");
    expect(await textOf(store, "parts/2024.journal")).toBe(
      `account Expenses:Food\n\n${grocer("2024-02-01")}`,
    );
    expect(await textOf(store, "household.journal")).toBe("include parts/*.journal\n");
  });

  it("takes no comment lines from the part before as its own, writing the transaction's part", async () => {
    const store = createMemoryStore({
      "household.journal": "include parts/*.journal\n",
      "parts/2023.journal": "; notes for the year\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(response.written?.address).toBe("parts/2024.journal");
    expect(await textOf(store, "parts/2023.journal")).toBe("; notes for the year\n");
  });

  it("goes at the end of the top part when the journal has no transaction and no declaration of its kind", async () => {
    const store = createMemoryStore({
      "household.journal": "commodity SGD\ninclude parts/*.journal\n",
      "parts/2024.journal": "commodity USD\n",
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(response.written?.address).toBe("household.journal");
    expect(await textOf(store, "household.journal")).toBe(
      "commodity SGD\ninclude parts/*.journal\n\naccount Expenses:Food\n",
    );
  });

  it("with part, goes where the rule puts it within that part", async () => {
    const store = createMemoryStore({
      "household.journal": `include accounts.journal\n\n${opening}\ninclude parts/*.journal\n`,
      "accounts.journal": "account Assets:Bank:Checking\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      part: "parts/2024.journal",
      account: "Expenses:Cafe",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("parts/2024.journal");
    expect(await textOf(store, "parts/2024.journal")).toBe(
      `account Expenses:Cafe\n\n${grocer("2024-02-01")}`,
    );
  });

  it("with part, creates a part one include line would read, holding the declaration alone", async () => {
    const store = createMemoryStore({
      "household.journal": `include accounts/*.journal\n\n${opening}`,
      "accounts/bank.journal": "account Assets:Bank:Checking\n",
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      part: "accounts/food.journal",
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "accounts/food.journal")).toBe("account Expenses:Food\n");
  });

  it("with part, creates a part with the line ending of the part holding its include line", async () => {
    const store = createMemoryStore({
      "household.journal": `include accounts/*.journal\r\n\r\n${opening.replaceAll("\n", "\r\n")}`,
      "accounts/bank.journal": "account Assets:Bank:Checking\n",
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      part: "accounts/food.journal",
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "accounts/food.journal")).toBe("account Expenses:Food\r\n");
  });

  // A use in a part the named part reads in turn is read inside the named part, so the declaration
  // must come before the include line that leads to it.
  it.each([
    {
      case: "after its own declarations, when the use is in a part it includes",
      journals: {
        "household.journal":
          "commodity SGD\naccount Assets:Bank:Checking\ntag UUID\n\ninclude a.journal\n\naccount Expenses:Other\n",
        "a.journal": "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
      },
      part: "household.journal",
      address: "household.journal",
      written:
        "commodity SGD\naccount Assets:Bank:Checking\naccount Expenses:New\ntag UUID\n\ninclude a.journal\n\naccount Expenses:Other\n",
    },
    {
      case: "above the include line, when nothing of its own comes before the use",
      journals: {
        "household.journal":
          "commodity SGD\n\ninclude a.journal\n\n2024-01-03 Later\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
        "a.journal": "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
      },
      part: "household.journal",
      address: "household.journal",
      written:
        "commodity SGD\n\naccount Expenses:New\n\ninclude a.journal\n\n2024-01-03 Later\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
    },
    {
      case: "above the comment lines written directly above that include line",
      journals: {
        "household.journal": "include a.journal\n",
        "a.journal": "; about the parts below\ninclude c.journal\n",
        "c.journal": "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
      },
      part: "a.journal",
      address: "a.journal",
      written: "account Expenses:New\n\n; about the parts below\ninclude c.journal\n",
    },
    {
      case: "below ledgerlib lines directly above that include line",
      journals: {
        "household.journal":
          "#ledgerlib plugin uses format\n#ledgerlib option format indent 4\ninclude a.journal\n",
        "a.journal": "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
      },
      part: "household.journal",
      address: "household.journal",
      written:
        "#ledgerlib plugin uses format\n#ledgerlib option format indent 4\naccount Expenses:New\n\ninclude a.journal\n",
    },
    {
      case: "above the include line of a part that includes the part using it",
      journals: {
        "household.journal": "include a.journal\n",
        "a.journal": "include c.journal\n",
        "c.journal": "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n",
      },
      part: "a.journal",
      address: "a.journal",
      written: "account Expenses:New\n\ninclude c.journal\n",
    },
  ])("with part, goes $case", async ({ journals, part, address, written }) => {
    const store = createMemoryStore(journals);
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      part,
      account: "Expenses:New",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe(address);
    expect(await textOf(store, address)).toBe(written);
  });

  it("with part, refuses a part ledger reads after the name's first use, writing nothing", async () => {
    const top = `${opening}\ninclude parts/*.journal\n`;
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: household,
      part: "parts/2024.journal",
      account: "Assets:Bank:Checking",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/part-after-use",
        subject: "parts/2024.journal",
        message:
          "No place in parts/2024.journal can declare account Assets:Bank:Checking: the journal uses it first at household.journal line 1, which ledger reads before that part, and ledger --pedantic refuses a declaration read after a use. Name a part read before that line, or send the declaration with no part.",
      },
    ]);
    expect(await textOf(store, "parts/2024.journal")).toBe(grocer("2024-02-01"));
  });
});

/** The uuids assign_uuids gives, in order, from ...0101. */
function assignedUuids(): () => string {
  let next = 0;
  return () => `00000000-0000-4000-8000-0000000001${String((next += 1)).padStart(2, "0")}`;
}

describe("assign_uuids in a journal with parts", () => {
  const top = `${opening.replace("\n", `\n    ; UUID: ${kept}\n`)}\ninclude parts/*.journal\n`;

  it("writes the one part with transactions that have no uuid", async () => {
    const store = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": grocer("2024-02-01"),
      "parts/2025.journal": grocer("2025-01-01", first),
    });
    const response = await orchestratorOver(store, assignedUuids()).assignUuids({
      journals: household,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("parts/2024.journal");
    expect(await textOf(store, "parts/2024.journal")).toBe(
      grocer("2024-02-01", "00000000-0000-4000-8000-000000000101"),
    );
    expect(await textOf(store, "household.journal")).toBe(top);
  });

  it("with part, writes that part alone", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/*.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store, assignedUuids()).assignUuids({
      journals: household,
      part: "parts/2024.journal",
    });
    expect(response.written?.address).toBe("parts/2024.journal");
    expect(await textOf(store, "household.journal")).toBe(`${opening}\ninclude parts/*.journal\n`);
  });

  it("with part naming nothing there, refuses as not a part, creating nothing", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/*.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store, assignedUuids()).assignUuids({
      journals: household,
      part: "parts/2025.journal",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/not-a-part",
        subject: "parts/2025.journal",
        message:
          "parts/2025.journal is not a part of household.journal: nothing is there, and assign_uuids creates nothing. Name a part the journal reads, as the answer's parts list them.",
      },
    ]);
    expect(response.written).toBeUndefined();
    await expect(store.read("parts/2025.journal")).rejects.toMatchObject({
      code: "journal/missing",
    });
  });

  it("gives every part its uuids when called once for the top part and once for each part listed", async () => {
    const store = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/*.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
      "parts/2025.journal": grocer("2025-01-01", first),
    });
    const orchestrator = orchestratorOver(store, assignedUuids());
    const read = await orchestrator.validate({ journals: household });
    const addresses = [
      "household.journal",
      ...(read.journals[0]?.parts ?? []).map(({ address }) => address),
    ];
    const answers = [];
    for (const part of addresses) {
      answers.push(await orchestrator.assignUuids({ journals: household, part }));
    }
    expect(
      answers.map(({ diagnostics, written }) => ({
        issues: requestIssuesOf(diagnostics),
        written: written?.address,
        changed: written?.changed,
      })),
    ).toEqual([
      { issues: [], written: "household.journal", changed: true },
      { issues: [], written: "parts/2024.journal", changed: true },
      { issues: [], written: "parts/2025.journal", changed: false },
    ]);
    const again = await orchestrator.assignUuids({ journals: household });
    expect(requestIssuesOf(again.diagnostics)).toEqual([]);
    expect(again.written?.changed).toBe(false);
  });
});

describe("a write to a part the journal reads twice", () => {
  const top = "include parts/2024.journal\ninclude parts/2024.journal\n";
  const part = grocer("2024-02-01", kept);

  it("refuses an append named to it, which ledger would read twice, writing nothing", async () => {
    const store = createMemoryStore({ "household.journal": top, "parts/2024.journal": part });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
    expect(errorsOf(response).map(({ code }) => code)).toContain("uuid/duplicate-uuid");
    expect(await textOf(store, "parts/2024.journal")).toBe(part);
  });

  it("refuses a declaration placed in it, saying to name a part read once, writing nothing", async () => {
    // A part with no uuid, so reading it twice repeats no uuid, which no config may let pass.
    const untagged = grocer("2024-02-01");
    const store = createMemoryStore({ "household.journal": top, "parts/2024.journal": untagged });
    const orchestrator = createOrchestrator({
      store,
      config: builtinConfig,
      now: () => new Date(2025, 0, 2),
      newUuid: () => first,
    });
    const response = await orchestrator.declareAccount({
      journals: household,
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/entry-not-read",
        subject: "parts/2024.journal",
        message:
          "The new entry would be read more than once, because the journal reads parts/2024.journal more than once. Name a part the journal reads once, or the top part, with part, then send the write again.",
      },
    ]);
    expect(await textOf(store, "parts/2024.journal")).toBe(untagged);
  });
});

describe("a write into an open comment block of a journal of one file", () => {
  it("keeps the wording it had before journals had parts", async () => {
    const text = `${opening}\ncomment\nnotes\n`;
    const store = createMemoryStore({ "household.journal": text });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/entry-not-read",
        subject: "household.journal",
        message:
          "The new entry would not be read as an entry of household.journal, because it falls inside other text such as a comment block that is never closed. Close or remove that text first, then send the write again.",
      },
    ]);
  });
});

describe("a write checked in every journal of the request that reads the changed address", () => {
  // The top part's frontmatter makes an undeclared account an error in household alone.
  const strict =
    "#ledgerlib rule accounts/undeclared-account error\n\naccount Assets:Bank:Checking\naccount Equity:Opening\naccount Expenses:Food\n\n";
  const cafe: TransactionFields = {
    ...lunch,
    postings: [
      {
        account: "Expenses:Cafe",
        amount: { quantity: "15.00", commodity: "SGD" },
      },
      { account: "Assets:Bank:Checking" },
    ],
  };

  it.each([
    {
      held: "as a part",
      second: { name: "household", address: "household.journal" },
    },
  ])(
    "refuses a change another journal reading the focus journal $held would have an error over",
    async ({ second }) => {
      const store = spellingStore({
        "household.journal": `${strict}include year.journal\n`,
        "year.journal": grocer("2024-02-01"),
      });
      const response = await orchestratorOver(store).appendTransaction({
        journals: [{ name: "year", address: "year.journal" }, second],
        transaction: cafe,
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "journal/has-errors",
      ]);
      expect(
        errorsOf(response).map(({ journal, code, address, line }) => ({
          journal,
          code,
          address,
          line,
        })),
      ).toEqual([
        {
          journal: "household",
          code: "accounts/undeclared-account",
          address: "year.journal",
          line: 7,
        },
      ]);
      expect(await textOf(store, "year.journal")).toBe(grocer("2024-02-01"));
    },
  );

  it("writes a journal another journal of the request reads as its top part, checking both with the change", async () => {
    const store = spellingStore({ "year.journal": grocer("2024-02-01") });
    const response = await orchestratorOver(store).appendTransaction({
      journals: [
        { name: "year", address: "year.journal" },
        { name: "again", address: "./year.journal" },
      ],
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("year.journal");
  });

  it("checks another journal whose wildcard would read the part a write creates", async () => {
    const store = createMemoryStore({
      "household.journal": `${strict}include parts/*.journal\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: [{ name: "next", address: "parts/2025.journal" }, ...household],
      transaction: cafe,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
    expect(
      errorsOf(response).map(({ journal, code, address }) => ({
        journal,
        code,
        address,
      })),
    ).toEqual([
      {
        journal: "household",
        code: "accounts/undeclared-account",
        address: "parts/2025.journal",
      },
    ]);
    await expect(store.read("parts/2025.journal")).rejects.toMatchObject({
      code: "journal/missing",
    });
  });

  it("declares a name in a journal another journal reads as a part, its last line lacking a line ending", async () => {
    const store = createMemoryStore({
      "household.journal": "include accounts.journal\n",
      "accounts.journal": "account Assets:Bank:Checking",
    });
    const response = await orchestratorOver(store).declareAccount({
      journals: [{ name: "accounts", address: "accounts.journal" }, ...household],
      account: "Expenses:Food",
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "accounts.journal")).toBe(
      "account Assets:Bank:Checking\naccount Expenses:Food\n",
    );
  });
});

describe("writes to a journal with parts through one orchestrator", () => {
  const top = `${opening}\ninclude parts/*.journal\n`;

  function twoParts(): JournalStore {
    return createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": grocer("2024-02-01"),
      "parts/2025.journal": grocer("2025-01-01"),
    });
  }

  it("lands two appends to two parts of one journal", async () => {
    const store = twoParts();
    const orchestrator = orchestratorOver(store, assignedUuids());
    const answers = await Promise.all(
      ["parts/2024.journal", "parts/2025.journal"].map((part) =>
        orchestrator.appendTransaction({
          journals: household,
          part,
          transaction: lunch,
        }),
      ),
    );
    expect(answers.map(({ ok }) => ok)).toEqual([true, true]);
    expect(await textOf(store, "parts/2024.journal")).toContain("Example Cafe");
    expect(await textOf(store, "parts/2025.journal")).toContain("Example Cafe");
  });

  it("lands two appends to one part, the second after the first", async () => {
    const store = twoParts();
    const orchestrator = orchestratorOver(store, assignedUuids());
    const answers = await Promise.all(
      [lunch, { ...lunch, payee: "Example Bakery" }].map((transaction) =>
        orchestrator.appendTransaction({
          journals: household,
          part: "parts/2024.journal",
          transaction,
        }),
      ),
    );
    expect(answers.map(({ ok }) => ok)).toEqual([true, true]);
    const text = await textOf(store, "parts/2024.journal");
    expect(text.indexOf("Example Bakery")).toBeGreaterThan(text.indexOf("Example Cafe"));
  });

  it("lands one uuid sent to two parts once, answering the second as done in the first part", async () => {
    const store = twoParts();
    const orchestrator = orchestratorOver(store);
    const [one, two] = await Promise.all(
      ["parts/2024.journal", "parts/2025.journal"].map((part) =>
        orchestrator.appendTransaction({
          journals: household,
          part,
          uuid: kept,
          transaction: lunch,
        }),
      ),
    );
    expect(one?.written).toMatchObject({
      address: "parts/2024.journal",
      changed: true,
    });
    expect(two?.written).toMatchObject({
      address: "parts/2024.journal",
      changed: false,
    });
    expect(await textOf(store, "parts/2025.journal")).toBe(grocer("2025-01-01"));
  });
});

describe("a part that moves between the read and the write", () => {
  const top = `${opening}\ninclude parts/2024.journal\n`;
  const part = grocer("2024-02-01", kept);

  /** A memory store whose first write to the part finds it changed by someone else first. */
  function movingStore(): JournalStore {
    const inner = createMemoryStore({
      "household.journal": top,
      "parts/2024.journal": part,
    });
    let moved = false;
    return {
      ...inner,
      async write(write) {
        if (!moved && write.address === "parts/2024.journal") {
          moved = true;
          await inner.write({
            address: write.address,
            text: `${part}\n${grocer("2024-02-09")}`,
            expectedVersion: versionOfText(part),
          });
        }
        return inner.write(write);
      },
    };
  }

  it("is planned again from a fresh read when the caller named no version", async () => {
    const store = movingStore();
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(await textOf(store, "parts/2024.journal")).toBe(
      `${lunchText(kept)}\n\n${grocer("2024-02-09")}`,
    );
  });

  it("answers journal/moved naming the part, with its version now, when the caller named one", async () => {
    const store = movingStore();
    const response = await orchestratorOver(store).replaceTransaction({
      journals: household,
      uuid: kept,
      expectedVersion: versionOfText(part),
      transaction: lunch,
    });
    const now = `${part}\n${grocer("2024-02-09")}`;
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "journal",
        code: "journal/moved",
        subject: "parts/2024.journal",
        message: movedVersionMessage({
          address: "parts/2024.journal",
          cause: "changed",
        }),
      },
    ]);
    expect(response.journals).toEqual([
      {
        name: "household",
        address: "household.journal",
        version: versionOfText(top),
        parts: [{ address: "parts/2024.journal", version: versionOfText(now) }],
      },
    ]);
  });
});

// Measured on ledger 3.4.1: these directives, which ledgerlib does not read, change how
// ledger reads a transaction written after them, so a write refuses whatever plugin claims them and
// whatever its rules say. The built-in rules that raise them cannot be lowered, so a
// plugin that claims every such directive and raises nothing, as one a config imports may, stands
// in for every way the run could be left without an error.
describe("a write after a directive that changes how ledger reads later entries", () => {
  const claimsQuietly = definePlugin({
    name: "claims-quietly",
    directives: Object.fromEntries(
      [
        "alias",
        "apply",
        "end",
        "C",
        "value",
        "payee",
        "account",
        "commodity",
        "tag",
        "year",
        "Y",
        "bucket",
        "A",
        "D",
      ].map((keyword) => [keyword, () => undefined]),
    ),
  });
  const lenient: LoadedConfig = { ...builtinConfig, config: { plugins: [claimsQuietly] } };

  function lenientOrchestrator(store: JournalStore): Orchestrator {
    return createOrchestrator({
      store,
      config: lenient,
      now: () => new Date(2025, 0, 2),
      newUuid: () => first,
    });
  }

  it.each([
    ["alias Food=Expenses:Food", "alias"],
    ["apply account Personal", "apply"],
    ["apply tag trip", "apply"],
    ["apply fixed SGD 2 USD", "apply"],
    ["apply account Personal\nend apply account", "apply"],
    ["C 1.00 SGD = 100 cents", "C"],
    ["value 1", "value"],
    ["payee Example Coffee\n    alias Example Cafe", "payee"],
    [`payee Example Coffee\n    uuid ${first}`, "payee"],
    ["apply rate SGD 2.00 USD", "apply"],
  ])(
    "refuses an append after %s, in a journal of one file, whatever plugin claims it",
    async (line, keyword) => {
      const text = `${line}\n\n${opening}`;
      const store = createMemoryStore({ "household.journal": text });
      const response = await lenientOrchestrator(store).appendTransaction({
        journals: household,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics)).toEqual([
        {
          on: "request",
          kind: "journal",
          code: "journal/unwritable",
          subject: "household.journal",
          message: `ledgerlib cannot be sure ledger would read the new entry as written: the ${keyword} directive at household.journal line 1 changes how ledger reads the entries after it, and ledgerlib does not read it. Remove that line or write the entry above it, or make this change with an editor.`,
        },
      ]);
      expect(await textOf(store, "household.journal")).toBe(text);
    },
  );

  // The lines below a declaration are the accounts, commodities and tags plugins' to refuse; claimed
  // by a plugin that raises nothing, the write still refuses, since ledger applies each line.
  const pluginsOff = lenient;

  it.each([
    [
      "account Expenses:Food\n    alias Food",
      "the alias line of the account directive at household.journal line 2",
    ],
    [
      "account Expenses:Food\n    payee Example Cafe",
      "the payee line of the account directive at household.journal line 2",
    ],
    [
      "account Expenses:Food\n    value 2 USD",
      "the value line of the account directive at household.journal line 2",
    ],
    [
      "commodity SGD\n    alias UNIT",
      "the alias line of the commodity directive at household.journal line 2",
    ],
    [
      "commodity SGD\n    value 2",
      "the value line of the commodity directive at household.journal line 2",
    ],
    [
      "account Expenses:Food\n    assert false",
      "the assert line of the account directive at household.journal line 2",
    ],
    [
      "tag UUID\n    assert false",
      "the assert line of the tag directive at household.journal line 2",
    ],
  ])(
    "refuses an append after a declaration holding %s, claimed by a plugin that raises nothing",
    async (lines, named) => {
      const text = `${lines}\n\n${opening}`;
      const store = createMemoryStore({ "household.journal": text });
      const orchestrator = createOrchestrator({
        store,
        config: pluginsOff,
        now: () => new Date(2025, 0, 2),
        newUuid: () => first,
      });
      const response = await orchestrator.appendTransaction({
        journals: household,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "journal/unwritable",
      ]);
      expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(named);
      expect(await textOf(store, "household.journal")).toBe(text);
    },
  );

  it.each([
    ["alias UNIT", "alias", "which ledger refuses the journal over"],
    ["value 2", "value", "which ledger values the entry by under -V"],
  ])("refuses an append before a commodity's %s line too, %s", async (line, keyword) => {
    const store = createMemoryStore({
      "household.journal": `include parts/*.journal\n\ncommodity SGD\n    ${line}\n`,
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const orchestrator = createOrchestrator({
      store,
      config: pluginsOff,
      now: () => new Date(2025, 0, 2),
      newUuid: () => first,
    });
    const response = await orchestrator.appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "journal/unwritable",
    ]);
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(
      `the ${keyword} line of the commodity directive at household.journal line 4`,
    );
  });

  it("writes after an account declaration whose lines change nothing ledger reads, and before one that changes later entries", async () => {
    const store = createMemoryStore({
      "household.journal":
        "account Expenses:Food\n    note groceries\n    check true\n\ninclude parts/*.journal\n\naccount Expenses:Cafe\n    alias Cafe\n    assert true\n\napply rate SGD 2.00 USD\nend apply rate\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const orchestrator = createOrchestrator({
      store,
      config: pluginsOff,
      now: () => new Date(2025, 0, 2),
      newUuid: () => first,
    });
    const response = await orchestrator.appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
  });

  it("names the part holding the directive when it is read before the part written", async () => {
    const store = createMemoryStore({
      "household.journal": "apply account Personal\ninclude parts/*.journal\nend apply account\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await lenientOrchestrator(store).appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(
      requestIssuesOf(response.diagnostics).map(({ code, subject }) => ({ code, subject })),
    ).toEqual([{ code: "journal/unwritable", subject: "parts/2024.journal" }]);
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(
      "the apply directive at household.journal line 1",
    );
  });

  it("writes an entry the directive is read after, as ledger reads it in file order", async () => {
    const store = createMemoryStore({
      "household.journal": "include parts/*.journal\n\nalias Food=Expenses:Food\n",
      "parts/2024.journal": grocer("2024-02-01"),
    });
    const response = await lenientOrchestrator(store).appendTransaction({
      journals: household,
      part: "parts/2024.journal",
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
  });

  it.each([
    "year 2023",
    "Y 2023",
    "apply year 2023\nend apply year",
    "bucket Equity:Opening",
    "A Equity:Opening",
    "D 1,000.00 SGD",
    "payee Example Coffee",
  ])("writes after %s, which ledger reads a written transaction the same with", async (line) => {
    const store = createMemoryStore({ "household.journal": `${line}\n\n${opening}` });
    const response = await lenientOrchestrator(store).appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
  });
});
