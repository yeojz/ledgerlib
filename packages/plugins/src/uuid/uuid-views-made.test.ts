import { createHost, parse } from "@ledgerlib/core";
import type * as Columns from "@ledgerlib/core/columns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tagsPlugin } from "../tags/tags.js";
import { transactionUuidsKey, uuidPlugin } from "./uuid.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

/*
 * The uuid plugin keeps rows, not views: annotate makes a transaction's view only to write the
 * identity of a transaction that has one, as annotate takes a view, and validate makes none.
 * Counted by wrapping the `transaction` of `viewsOf`, which every plugin makes a transaction's view with.
 */

const made = vi.hoisted(() => ({ views: 0 }));

vi.mock("@ledgerlib/core/columns", async (importOriginal) => {
  const columns = await importOriginal<typeof Columns>();
  return {
    ...columns,
    viewsOf: (tables: Parameters<typeof columns.viewsOf>[0]) => {
      const views = columns.viewsOf(tables);
      return {
        ...views,
        transaction: (row: number) => {
          made.views += 1;
          return views.transaction(row);
        },
      };
    },
  };
});

beforeEach(() => {
  made.views = 0;
});

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const third = "00000000-0000-4000-8000-000000000003";

function entry(payee: string, header: readonly string[], posting: readonly string[] = []): string {
  return [
    `2026-01-01 ${payee}`,
    ...header.map((line) => `    ; ${line}`),
    "    Expenses:Food  10 SGD",
    ...posting.map((line) => `    ; ${line}`),
    "    Assets:Bank:Checking  -10 SGD",
    "",
  ].join("\n");
}

const withoutUuids = [
  entry("Groceries", []),
  entry("Rent", ["A note that says uuid but holds no tag"]),
  entry("Fuel", [], ["uuid in a posting's note, not a tag"]),
].join("\n");

// Three transactions hold an identity: Opening, Repeated and Again. The others mention the word.
const withUuids = [
  entry("Opening", [`UUID: ${first}`]),
  entry("Groceries", []),
  entry("Rent", ["A note that says uuid but holds no tag"]),
  entry("On a posting", [], [`uuid: ${second}`]),
  entry("Repeated", [`uuid: ${second}`, `uuid: ${third}`]),
  entry("Unread", ["uuid:: abc"]),
  entry("Again", [`uuid: ${first}`]),
].join("\n");

const plugins = [tagsPlugin, uuidPlugin];

async function runOne(source: string) {
  return createHost({ plugins }).run(journalSetOf(parse(source)));
}

describe("transaction views the uuid plugin makes", () => {
  it("makes none for a journal without uuids", async () => {
    const result = await runOne(withoutUuids);
    expect(result.diagnostics).toEqual([]);
    expect(made.views).toBe(0);
  });

  it("makes one per transaction with an identity, to annotate it, and none to validate", async () => {
    const result = await runOne(withUuids);
    expect(result.diagnostics.map((found) => found.code)).toEqual([
      "uuid/posting-uuid",
      "uuid/repeated-uuid-tag",
      "uuid/unread-uuid-tag",
      "uuid/duplicate-uuid",
    ]);
    expect(made.views).toBe(3);
  });

  it("makes one per identity in each journal, and none to find a uuid another journal holds", async () => {
    const set = journalSetOf(
      new Map([
        ["main", parse(entry("Opening", [`uuid: ${first}`]))],
        [
          "other",
          parse([entry("Copy", [`uuid: ${first}`]), entry("Own", [`uuid: ${second}`])].join("\n")),
        ],
      ]),
      "main",
    );
    const result = await createHost({ plugins }).run(set);
    expect(result.diagnostics.map((found) => [found.journal, found.code])).toEqual([
      ["main", "uuid/shared-uuid"],
      ["other", "uuid/shared-uuid"],
    ]);
    expect(made.views).toBe(3);
  });

  it("makes a view for a lookup that finds its uuid, and none for one that does not", async () => {
    const result = await runOne(withUuids);
    const uuids = result.use(transactionUuidsKey);
    made.views = 0;
    expect(uuids.lookup(third)).toMatchObject({
      kind: "one",
      transaction: { payee: "Repeated" },
    });
    expect(made.views).toBe(1);
    expect(uuids.lookup(first)).toEqual({ kind: "several" });
    expect(uuids.lookup("00000000-0000-4000-8000-000000000009")).toEqual({
      kind: "none",
    });
    expect(made.views).toBe(1);
  });

  it("counts a view made through viewsOf, so a zero above is not a miss", async () => {
    const { columnsOf, viewsOf } = await import("@ledgerlib/core/columns");
    const { tables } = parse(withUuids);
    expect(columnsOf(tables).transactions.count).toBe(7);
    const views = viewsOf(tables);
    expect(views.transaction(6).payee).toBe("Again");
    expect(made.views).toBe(1);
  });
});
