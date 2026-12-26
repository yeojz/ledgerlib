import { createHost, HostConfigError, journalTablesKey, locate, parse } from "@ledgerlib/core";
import type { JournalSpanIssue, JournalTables, TransactionView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { tagsPlugin } from "../tags/tags.js";
import { isUuidTag, transactionUuidsKey, uuidPlugin } from "./uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

const first = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const second = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

type RuleSettings = Parameters<typeof createHost>[0]["rules"];
type Sources = Readonly<Record<string, string>>;

function runSet(sources: Sources, focus: string, rules?: RuleSettings) {
  const set = journalSetOf(
    new Map(Object.entries(sources).map(([name, source]) => [name, parse(source)])),
    focus,
  );
  const host = createHost({ plugins: [tagsPlugin, uuidPlugin], ...(rules ? { rules } : {}) });
  return host.run(set);
}

function run(source: string, rules?: RuleSettings) {
  return runSet({ main: source }, "main", rules);
}

async function serviceOf(source: string) {
  const parsed = parse(source);
  const { tables } = parsed;
  const host = createHost({ plugins: [tagsPlugin, uuidPlugin] });
  const result = await host.run(journalSetOf(parsed));
  // The tables' own views, the ones lookup gives, so a lookup compares by identity.
  return {
    uuids: result.use(transactionUuidsKey),
    tables,
    views: result.use(journalTablesKey).transactions,
  };
}

/** The journal's transactions from its entries, a list apart from the one the plugin service's lookup gives. */
function transactionsOf(tables: JournalTables): readonly TransactionView[] {
  return tables.entries.filter((each): each is TransactionView => each.kind === "transaction");
}

function entry(payee: string, ...tagLines: readonly string[]): string {
  return [
    `2024-01-01 ${payee}`,
    ...tagLines.map((line) => `    ; ${line}`),
    "    Expenses:Food  10 USD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

const uuidDiagnostics = (diagnostics: readonly JournalSpanIssue[]) =>
  diagnostics.filter((found) => found.code.startsWith("uuid/"));

function summary(source: string, diagnostics: readonly JournalSpanIssue[]) {
  return uuidDiagnostics(diagnostics).map((found) => ({
    code: found.code,
    severity: found.severity,
    line: locate(source, found.span.start).line,
  }));
}

const repeatedMessage =
  "ledger reads only the last uuid line of a transaction and ignores this one. Remove this line.";
const duplicateMessage =
  'Another transaction earlier in this journal has the same uuid. ledger refuses a journal where the two transactions differ and counts only one where they match. To give this transaction its own uuid, remove this line and run "ledgerlib uuid". If it was entered twice, remove the transaction.';
const sharedMessage = (other: string): string =>
  `Another transaction in journal "${other}" has the same uuid. Remove this line and run "ledgerlib uuid" to give this transaction its own.`;
const postingMessage =
  "A uuid names a transaction, so it is ignored on a posting. Move the line under the transaction's date line, above the first posting.";
const expressionMessage =
  'ledger reads the value after "::" as an expression, and ledgerlib reads only one quoted string there. Write it as "; UUID: <value>" with one colon.';
const flagMessage =
  'Some versions of ledger may fail to load a journal where a transaction carries a uuid tag with no value. Remove the tag, or write it as "; UUID: <value>".';

describe("transaction uuids service", () => {
  it("reads a uuid from the header line note", async () => {
    const source = `2024-01-01 Example Grocer  ; uuid: ${first}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const { uuids, tables } = await serviceOf(source);
    expect(uuids.uuidOf(transactionsOf(tables)[0]!)).toBe(first);
  });

  it("reads a uuid from its own line under the date line", async () => {
    const source = entry("Example Grocer", `uuid: ${first}`);
    const { uuids, tables } = await serviceOf(source);
    expect(uuids.uuidOf(transactionsOf(tables)[0]!)).toBe(first);
  });

  it("has no uuid for a transaction without one, and the last for one with several", async () => {
    const source = [
      entry("Plain"),
      entry("Repeated", `uuid: ${first}`, `uuid: ${second}`),
      entry("Mixed repeated", `UUID: ${second}`, `uuid: ${first}`),
    ].join("\n");
    const { uuids, tables } = await serviceOf(source);
    expect(transactionsOf(tables).map((transaction) => uuids.uuidOf(transaction))).toEqual([
      undefined,
      second,
      first,
    ]);
  });

  it("reads the key in any casing", async () => {
    const source = [entry("Upper", `UUID: ${first}`), entry("Title", `Uuid: ${second}`)].join("\n");
    const { uuids, views } = await serviceOf(source);
    const [upper, title] = views;
    expect(uuids.uuidOf(upper!)).toBe(first);
    expect(uuids.uuidOf(title!)).toBe(second);
    expect(uuids.lookup(first)).toStrictEqual({ kind: "one", transaction: upper });
    expect(uuids.lookup(second)).toStrictEqual({ kind: "one", transaction: title });
  });

  it("reads a convert checksum and an arbitrary value as identities", async () => {
    const checksum = "0123456789abcdef0123456789abcdef01234567";
    const source = [
      entry("Converted", `UUID: ${checksum}`),
      entry("Receipt", "uuid: receipt-0042"),
    ].join("\n");
    const { uuids, views } = await serviceOf(source);
    const [converted, receipt] = views;
    expect(uuids.uuidOf(converted!)).toBe(checksum);
    expect(uuids.uuidOf(receipt!)).toBe("receipt-0042");
    expect(uuids.lookup(checksum)).toStrictEqual({ kind: "one", transaction: converted });
    expect(uuids.lookup("receipt-0042")).toStrictEqual({ kind: "one", transaction: receipt });
  });

  it("compares values exactly, so a differing case is another uuid", async () => {
    const source = [
      entry("Lower", `uuid: ${first}`),
      entry("Upper", `uuid: ${first.toUpperCase()}`),
    ].join("\n");
    const { uuids, views } = await serviceOf(source);
    const [lower, upper] = views;
    expect(uuids.lookup(first)).toStrictEqual({ kind: "one", transaction: lower });
    expect(uuids.lookup(first.toUpperCase())).toStrictEqual({ kind: "one", transaction: upper });
  });

  it("finds the exact transaction holding a unique uuid", async () => {
    const source = [entry("One", `uuid: ${first}`), entry("Two", `uuid: ${second}`)].join("\n");
    const { uuids, views } = await serviceOf(source);
    const [one, two] = views;
    expect(uuids.lookup(first)).toStrictEqual({ kind: "one", transaction: one });
    expect(uuids.lookup(second)).toStrictEqual({ kind: "one", transaction: two });
  });

  it("tells an unknown uuid from one several transactions hold", async () => {
    const source = [entry("One", `uuid: ${first}`), entry("Two", `UUID: ${first}`)].join("\n");
    const { uuids } = await serviceOf(source);
    expect(uuids.lookup(second)).toStrictEqual({ kind: "none" });
    expect(uuids.lookup(first)).toStrictEqual({ kind: "several" });
  });

  it("looks a transaction up by its last uuid tag, the one ledger reads", async () => {
    const source = `2024-01-01 Example Grocer\n    ; uuid: ${first}\n    ; uuid: ${second}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const { uuids, views } = await serviceOf(source);
    const [repeated] = views;
    expect(uuids.lookup(second)).toStrictEqual({ kind: "one", transaction: repeated });
    expect(uuids.lookup(first)).toStrictEqual({ kind: "none" });
  });

  it.each([
    [`uuid:: "${first}"`, first],
    [`UUID:: '${first}'`, first],
    ['Uuid:: "receipt \\"42\\""', 'receipt "42"'],
  ])("reads the typed tag %s as the uuid", async (line, uuid) => {
    const { uuids, views } = await serviceOf(entry("Example Grocer", line));
    const [transaction] = views;
    expect(uuids.uuidOf(transaction!)).toBe(uuid);
    expect(uuids.lookup(uuid)).toStrictEqual({ kind: "one", transaction });
  });

  it.each([
    [`UUID: ${first}`, `UUID: ${first}`],
    ['UUID:: "  receipt-42  "', 'UUID:: "  receipt-42  "'],
  ])("gives the comment holding the uuid %s as written", async (line, body) => {
    const { uuids, tables } = await serviceOf(entry("Example Grocer", "weekly shop", line));
    expect(uuids.identityCommentOf(transactionsOf(tables)[0]!)?.body).toBe(body);
  });

  it("gives the very comment holding the uuid, by either list's view, among its neighbours", async () => {
    const source = [
      "2024-01-01 Example Grocer  ; note: header",
      "    ; weekly shop",
      `    ; uuid: ${first}`,
      "    ; after the uuid",
      "    Expenses:Food  10 USD",
      "        ; posting note",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    const { uuids, tables, views } = await serviceOf(source);
    const [view] = views;
    const holding = view?.comments[2];
    expect(holding?.body).toBe(`uuid: ${first}`);
    for (const transaction of [view!, transactionsOf(tables)[0]!]) {
      const found = uuids.identityCommentOf(transaction);
      expect(found?.row).toBe(holding?.row);
      expect(found?.tables).toBe(holding?.tables);
      expect([found?.start, found?.end, found?.text]).toEqual([
        holding?.start,
        holding?.end,
        holding?.text,
      ]);
    }
  });

  it("gives the comment of the last uuid tag, and none without a uuid", async () => {
    const { uuids, tables } = await serviceOf(
      entry("Repeated", `uuid: ${first}`, `uuid: ${second}`) + entry("Plain"),
    );
    const [repeated, plain] = transactionsOf(tables);
    expect(uuids.identityCommentOf(repeated!)?.body).toBe(`uuid: ${second}`);
    expect(uuids.identityCommentOf(plain!)).toBeUndefined();
  });

  it("reads a typed tag in the header line note as the uuid", async () => {
    const source = `2024-01-01 Example Grocer  ; uuid:: "${first}"\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const { uuids, tables } = await serviceOf(source);
    expect(uuids.uuidOf(transactionsOf(tables)[0]!)).toBe(first);
  });

  it.each(["uuid:: abc", 'uuid:: "a" + "b"', "uuid:: 42", "uuid::", ":uuid:"])(
    "has no uuid for a transaction whose only uuid tag is %s",
    async (line) => {
      const { uuids, tables } = await serviceOf(entry("Example Grocer", line));
      expect(uuids.uuidOf(transactionsOf(tables)[0]!)).toBeUndefined();
    },
  );

  // ledger 3.4.1's tag("uuid") gives the last of a value tag and a typed tag, in either order.
  it.each([
    [`uuid: ${first}`, `uuid:: "${second}"`, second],
    [`uuid:: "${second}"`, `uuid: ${first}`, first],
  ])("reads the last of %s and %s as the uuid", async (earlier, later, uuid) => {
    const { uuids, views } = await serviceOf(entry("Mixed", earlier, later));
    const [transaction] = views;
    expect(uuids.uuidOf(transaction!)).toBe(uuid);
    expect(uuids.lookup(uuid)).toStrictEqual({ kind: "one", transaction });
  });

  it("does not take a posting tag as the transaction's uuid", async () => {
    const source = `2024-01-01 Example Grocer\n    Expenses:Food  10 USD\n    ; uuid: ${first}\n    Assets:Bank:Checking\n`;
    const { uuids, tables } = await serviceOf(source);
    expect(uuids.uuidOf(transactionsOf(tables)[0]!)).toBeUndefined();
    expect(uuids.lookup(first)).toStrictEqual({ kind: "none" });
  });
});

describe("uuid rules", () => {
  it("reports nothing for a journal without uuids", async () => {
    const result = await run(entry("Plain") + "\n" + entry("Also plain"));
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("reports nothing for well formed, distinct uuids", async () => {
    const result = await run(
      [entry("One", `uuid: ${first}`), entry("Two", `uuid: ${second}`)].join("\n"),
    );
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("reports nothing for a convert checksum, an arbitrary value or any key casing", async () => {
    const result = await run(
      [
        entry("Converted", "UUID: 0123456789abcdef0123456789abcdef01234567"),
        entry("Receipt", "Uuid: receipt-0042"),
        entry("Odd", "uuid: 1234"),
        entry("Shouting", `uuid: ${first.toUpperCase()}`),
        entry("Lower", `uuid: ${first}`),
      ].join("\n"),
    );
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("reports a header line note carrying a uuid as an identity", async () => {
    const source = [
      `2024-01-01 One  ; UUID: ${first}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`,
      `2024-01-01 Two  ; uuid: ${first}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`,
    ].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/duplicate-uuid", severity: "error", line: 5 },
    ]);
  });

  it("reports every uuid tag of a transaction except the last", async () => {
    const third = "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
    const source = entry("Many", `uuid: ${first}`, `uuid: ${second}`, `uuid: ${third}`);
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 2 },
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 3 },
    ]);
    expect(uuidDiagnostics(result.diagnostics)[0]!.message).toBe(repeatedMessage);
  });

  it("counts repeated tags in any casing", async () => {
    const source = entry("Many", `uuid: ${first}`, `UUID: ${first}`, `Uuid: ${second}`);
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 2 },
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 3 },
    ]);
  });

  it("reports a duplicate across key casings", async () => {
    const source = [entry("One", `UUID: ${first}`), entry("Two", `uuid: ${first}`)].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/duplicate-uuid", severity: "error", line: 7 },
    ]);
  });

  it("does not call values differing only in case duplicates", async () => {
    const source = [
      entry("One", `uuid: ${first}`),
      entry("Two", `uuid: ${first.toUpperCase()}`),
    ].join("\n");
    const result = await run(source);
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("reports a duplicate on every holder after the first", async () => {
    const source = [
      entry("One", `uuid: ${first}`),
      entry("Two", `uuid: ${second}`),
      entry("Three", `uuid: ${first}`),
      entry("Four", `uuid: ${first}`),
    ].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/duplicate-uuid", severity: "error", line: 12 },
      { code: "uuid/duplicate-uuid", severity: "error", line: 17 },
    ]);
    expect(uuidDiagnostics(result.diagnostics)[0]!.message).toBe(duplicateMessage);
  });

  it("does not call a transaction with a repeated tag a duplicate holder", async () => {
    const source = [
      entry("One", `uuid: ${first}`),
      entry("Many", `uuid: ${first}`, `uuid: ${second}`),
    ].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics).map((found) => found.code)).toEqual([
      "uuid/repeated-uuid-tag",
    ]);
  });

  it("takes the last uuid tag as the identity of a transaction with several", async () => {
    const source = [
      entry("One", `uuid: ${first}`),
      entry("Many", `uuid: ${second}`, `uuid: ${first}`),
    ].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 7 },
      { code: "uuid/duplicate-uuid", severity: "error", line: 8 },
    ]);
  });

  it("reports a duplicate between a typed tag and a value tag", async () => {
    const source = [entry("One", `uuid:: "${first}"`), entry("Two", `UUID: ${first}`)].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/duplicate-uuid", severity: "error", line: 7 },
    ]);
  });

  it("reports a duplicate between two typed tags with different quotes", async () => {
    const source = [entry("One", `uuid:: "${first}"`), entry("Two", `UUID:: '${first}'`)].join(
      "\n",
    );
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/duplicate-uuid", severity: "error", line: 7 },
    ]);
  });

  it("takes the last tag as the identity whatever its form, and reports the earlier one", async () => {
    const source = [
      entry("One", `uuid: ${first}`, `uuid:: "${second}"`),
      entry("Two", `uuid:: "${first}"`, `uuid: ${second}`),
    ].join("\n");
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 2 },
      { code: "uuid/repeated-uuid-tag", severity: "error", line: 8 },
      { code: "uuid/duplicate-uuid", severity: "error", line: 9 },
    ]);
  });

  it("reports a typed uuid on a posting as a warning", async () => {
    const source = `2024-01-01 Example Grocer\n    Expenses:Food  10 USD\n    ; uuid:: "${first}"\n    Assets:Bank:Checking\n`;
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/posting-uuid", severity: "warning", line: 3 },
    ]);
  });

  it("reports a uuid on a posting as a warning, in any key casing", async () => {
    const source = `2024-01-01 Example Grocer\n    Expenses:Food  10 USD  ; UUID: ${first}\n    Assets:Bank:Checking\n    ; uuid: ${second}\n`;
    const result = await run(source);
    expect(summary(source, result.diagnostics)).toEqual([
      { code: "uuid/posting-uuid", severity: "warning", line: 2 },
      { code: "uuid/posting-uuid", severity: "warning", line: 4 },
    ]);
    expect(uuidDiagnostics(result.diagnostics)[0]!.message).toBe(postingMessage);
  });

  // Ledger reads two transactions of one uuid as one, so that rule's floor is error.
  it("lets each rule without a floor be turned off, and refuses turning off duplicate-uuid", async () => {
    const source = [
      entry("Many", `uuid: ${first}`, `uuid: ${second}`),
      entry("Again", `uuid: ${first}`),
      entry("Again too", `uuid: ${first}`),
      `2024-01-01 Posting\n    Expenses:Food  10 USD  ; uuid: ${first}\n    Assets:Bank:Checking\n`,
    ].join("\n");
    const codes = async (rules: RuleSettings) =>
      uuidDiagnostics((await run(source, rules)).diagnostics).map((found) => found.code);
    expect(await codes({})).toEqual([
      "uuid/repeated-uuid-tag",
      "uuid/duplicate-uuid",
      "uuid/posting-uuid",
    ]);
    expect(await codes({ "uuid/repeated-uuid-tag": "off" })).toEqual([
      "uuid/duplicate-uuid",
      "uuid/posting-uuid",
    ]);
    await expect(codes({ "uuid/duplicate-uuid": "off" })).rejects.toThrow(HostConfigError);
    expect(await codes({ "uuid/posting-uuid": "off" })).toEqual([
      "uuid/repeated-uuid-tag",
      "uuid/duplicate-uuid",
    ]);
  });
});

describe("uuid plugin requirements", () => {
  it("requires the tags plugin", () => {
    expect(uuidPlugin.requires).toEqual(["tags"]);
  });

  it("is refused by a host built without tags", () => {
    expect(() => createHost({ plugins: [uuidPlugin] })).toThrow(HostConfigError);
    expect(() => createHost({ plugins: [uuidPlugin] })).toThrow(
      'plugin "uuid" requires "tags", which is not loaded',
    );
  });
});

async function unreadTagDiagnostics(source: string, rules?: RuleSettings) {
  return uuidDiagnostics((await run(source, rules)).diagnostics).filter(
    (one) => one.code === "uuid/unread-uuid-tag",
  );
}

describe("unread-uuid-tag rule", () => {
  it.each([
    ["uuid:: abc", expressionMessage],
    ["UUID:: abc", expressionMessage],
    ["Uuid::   abc", expressionMessage],
    ['uuid:: "a" + "b"', expressionMessage],
    ["uuid:: 42", expressionMessage],
    [`uuid:: ${first}`, expressionMessage],
    ['uuid:: ""', flagMessage],
    [":uuid:", flagMessage],
    [":UUID:", flagMessage],
    [":trip:uuid:", flagMessage],
    [":uuid:trip:", flagMessage],
    ["note :uuid: abc", flagMessage],
    ["uuid:", flagMessage],
    ["UUID:", flagMessage],
    ["uuid::", flagMessage],
    [":uuid: :a:", flagMessage],
  ])("reports %s on its own line, as an error on the tag", async (line, message) => {
    const source = entry("Example Grocer", line);
    const result = await unreadTagDiagnostics(source);
    expect(result).toHaveLength(1);
    expect(result[0]!.severity).toBe("error");
    expect(result[0]!.message).toBe(message);
    expect(locate(source, result[0]!.span.start).line).toBe(2);
    expect(source.slice(result[0]!.span.start, result[0]!.span.end)).toMatch(/uuid/i);
  });

  it.each([
    ["; uuid:: abc", expressionMessage],
    ["; :uuid:", flagMessage],
    ["; uuid:", flagMessage],
  ])("reports %s on the header line", async (note, message) => {
    const source = `2024-01-01 Example Grocer  ${note}\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n`;
    const result = await unreadTagDiagnostics(source);
    expect(result.map((one) => one.message)).toEqual([message]);
    expect(locate(source, result[0]!.span.start).line).toBe(1);
  });

  it.each([
    "uuid: abc",
    'uuid:: "abc"',
    "UUID:: 'abc'",
    ":trip:",
    "myuuid:: abc",
    "note uuid: abc",
    ":a: :uuid:",
  ])("reports nothing for %s", async (line) => {
    expect(await unreadTagDiagnostics(entry("Example Grocer", line))).toEqual([]);
  });

  it("reports nothing for a value-form uuid tag", async () => {
    expect(await unreadTagDiagnostics(entry("Example Grocer", `uuid: ${first}`))).toEqual([]);
  });

  it("leaves a posting's colon tag to the posting rule", async () => {
    const source = `2024-01-01 Example Grocer\n    Expenses:Food  10 USD\n    ; :uuid:\n    Assets:Bank:Checking\n`;
    expect(await unreadTagDiagnostics(source)).toEqual([]);
  });

  // Ledger evaluates a typed uuid tag and reads the uuid ledgerlib does not, so the floor is error.
  it("refuses a config that turns it off or lowers it", async () => {
    const source = entry("Example Grocer", "uuid:: abc");
    for (const setting of ["off", "warning"] as const) {
      await expect(
        unreadTagDiagnostics(source, { "uuid/unread-uuid-tag": setting }),
      ).rejects.toThrow(HostConfigError);
    }
  });
});

const tag = (key: string) => ({ key, value: first, span: { start: 0, end: 0 } });

describe("isUuidTag", () => {
  it("accepts the key in any casing and nothing else", () => {
    expect(["uuid", "UUID", "Uuid"].map((key) => isUuidTag(tag(key)))).toEqual([true, true, true]);
    expect(["uuids", "id", "uuid "].map((key) => isUuidTag(tag(key)))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("shared uuid across a journal set", () => {
  const personal =
    entry("Example Grocer", `uuid: ${first}`) + "\n" + entry("Lone", `uuid: ${second}`);
  const household = entry("Example Landlord", `uuid: ${first}`);

  it("reports on both sides, in each journal", async () => {
    const result = await runSet({ personal, household }, "personal");
    const found = uuidDiagnostics(result.diagnostics);
    expect(
      found.map((one) => ({
        journal: one.journal,
        code: one.code,
        severity: one.severity,
        message: one.message,
      })),
    ).toEqual([
      {
        journal: "personal",
        code: "uuid/shared-uuid",
        severity: "warning",
        message: sharedMessage("household"),
      },
      {
        journal: "household",
        code: "uuid/shared-uuid",
        severity: "warning",
        message: sharedMessage("personal"),
      },
    ]);
    expect(locate(personal, found[0]!.span.start).line).toBe(2);
    expect(locate(household, found[1]!.span.start).line).toBe(2);
  });

  it("reports a uuid held twice in the other journal, and only a duplicate there for the second holder", async () => {
    const crowded =
      entry("Example Landlord", `uuid: ${first}`) +
      "\n" +
      entry("Example Plumber", `uuid: ${first}`);
    const result = await runSet({ personal, household: crowded }, "personal");
    const byJournal = (name: string) =>
      uuidDiagnostics(result.diagnostics)
        .filter((one) => one.journal === name)
        .map((one) => ({ code: one.code, message: one.message }));
    expect(byJournal("personal")).toEqual([
      { code: "uuid/shared-uuid", message: sharedMessage("household") },
    ]);
    expect(byJournal("household")).toEqual([
      { code: "uuid/shared-uuid", message: sharedMessage("personal") },
      { code: "uuid/duplicate-uuid", message: duplicateMessage },
    ]);
  });

  it("never reports it for a set of one journal", async () => {
    const result = await runSet({ personal }, "personal");
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });

  it("can be turned off", async () => {
    const result = await runSet({ personal, household }, "personal", {
      "uuid/shared-uuid": "off",
    });
    expect(uuidDiagnostics(result.diagnostics)).toEqual([]);
  });
});
