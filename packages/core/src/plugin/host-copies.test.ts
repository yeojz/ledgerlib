import { describe, expect, it } from "vitest";
import { registerCopy, type CopyRecord } from "../one-copy.js";
import { parse } from "../parser/parser.js";
import { columnsOf, periodicTransactionsOf, type JournalTables } from "../tables/journal-tables.js";
import { viewsOf } from "../tables/views-of.js";
import { journalSetOf } from "../../test-support/journal-set.js";
import { definePlugin } from "./define-plugin.js";
import { createHost, readJournalOptions } from "./host.js";
import { defineColumn, defineService } from "./keys.js";
import type { ColumnKey, Plugin, ServiceKey } from "./types.js";

// Another copy of the core is stood in for by a record in this realm's list of copies and the
// objects that carry its brand, as a second installed copy would add and make. The realm keeps the
// record once it is added, so the tests that need one copy alone come first.
const source = [
  "2024-01-15 Grocer",
  "    Expenses:Food    $20.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");
const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";
const other: CopyRecord = Object.freeze({ version: "9.0.0", brand: Symbol("other copy") });

function madeByOther<T extends object>(value: T): T {
  return Object.defineProperty(value, other.brand, { value: true });
}

function crossing(what: string): { code: string; name: string; message: string } {
  return {
    name: "CoreCopiesError",
    code: "core/second-copy",
    message: `Two copies of @ledgerlib/core are loaded, source and 9.0.0, and ${what} made by 9.0.0 reached source. ${advice}`,
  };
}

const copiesWarning = {
  code: "core/copies-loaded",
  severity: "warning",
  journal: "main",
  span: { start: 0, end: 0 },
  message: `More than one copy of @ledgerlib/core is loaded: source and 9.0.0. A plugin, key, table or view made by one copy must not reach another: where it does, the run fails with core/second-copy. ${advice}`,
};

const codesOf = (diagnostics: readonly { code: string }[]): string[] =>
  diagnostics.map(({ code }) => code);

const hostBeforeOtherCopy = createHost({ plugins: [] });

describe("a host with one copy of the core loaded", () => {
  it("runs without the copies warning", async () => {
    const result = await createHost({ plugins: [] }).run(journalSetOf(parse(source)));
    expect(codesOf(result.diagnostics)).not.toContain("core/copies-loaded");
  });
});

describe("a host while another copy of the core is loaded", () => {
  it("is created, and runs, once the other copy has registered", async () => {
    registerCopy(globalThis, other);
    const result = await createHost({ plugins: [] }).run(journalSetOf(parse(source)));
    expect(result.diagnostics).toContainEqual(copiesWarning);
  });

  it("warns once a run, on the focus journal alone", async () => {
    const set = journalSetOf(
      new Map([
        ["first", parse(source)],
        ["second", parse(source)],
      ]),
      "second",
    );
    const result = await createHost({ plugins: [] }).run(set);
    const warnings = result.diagnostics.filter(({ code }) => code === "core/copies-loaded");
    expect(warnings).toEqual([{ ...copiesWarning, journal: "second" }]);
  });

  it("takes the warning's severity from the config, as a core rule", async () => {
    const off = await createHost({ plugins: [], rules: { "core/copies-loaded": "off" } }).run(
      journalSetOf(parse(source)),
    );
    expect(codesOf(off.diagnostics)).not.toContain("core/copies-loaded");
    const error = await createHost({ plugins: [], rules: { "core/copies-loaded": "error" } }).run(
      journalSetOf(parse(source)),
    );
    expect(error.diagnostics).toContainEqual({ ...copiesWarning, severity: "error" });
  });

  it("does not warn in a host created while one copy was loaded", async () => {
    const result = await hostBeforeOtherCopy.run(journalSetOf(parse(source)));
    expect(codesOf(result.diagnostics)).not.toContain("core/copies-loaded");
  });

  it("refuses a plugin that the other copy defined", () => {
    const plugin = madeByOther({ ...definePlugin({ name: "probe" }) });
    expect(() => createHost({ plugins: [plugin] })).toThrow(
      expect.objectContaining(crossing('the plugin "probe"')),
    );
  });

  it("takes a plugin no copy defined, as one written by hand or spread from another", async () => {
    const plugin: Plugin = { ...definePlugin({ name: "by-hand" }) };
    const result = await createHost({ plugins: [plugin] }).run(journalSetOf(parse(source)));
    expect(codesOf(result.diagnostics)).toEqual(["core/copies-loaded"]);
  });

  it("refuses tables the other copy parsed", async () => {
    const tables = madeByOther({}) as JournalTables;
    await expect(
      createHost({ plugins: [] }).run({ focus: "main", journals: new Map([["main", tables]]) }),
    ).rejects.toMatchObject(crossing('the tables of journal "main"'));
  });

  it("keeps its message for a value no copy of the core made", async () => {
    const tables = {} as JournalTables;
    await expect(
      createHost({ plugins: [] }).run({ focus: "main", journals: new Map([["main", tables]]) }),
    ).rejects.toThrow('The journal set\'s value for "main" is not the tables of a parsed journal');
  });

  it("refuses a view the other copy made, written or read", async () => {
    const seen = defineColumn("transaction")<boolean>("probe/seen");
    const view = madeByOther({ kind: "transaction", tables: {}, row: 0 });
    const writes = definePlugin({
      name: "probe",
      annotate: (context) => {
        context.annotate(view as never, seen, true);
      },
    });
    await expect(
      createHost({ plugins: [writes] }).run(journalSetOf(parse(source))),
    ).rejects.toMatchObject(crossing("a view"));
    const result = await createHost({ plugins: [] }).run(journalSetOf(parse(source)));
    expect(() => result.annotation(view as never, seen)).toThrow(
      expect.objectContaining(crossing("a view")),
    );
  });

  it("refuses a column key the other copy made, written or read", async () => {
    const key = madeByOther({
      kind: "column",
      name: "probe/foreign",
      table: "transaction",
    }) as ColumnKey<boolean, "transaction">;
    const writes = definePlugin({
      name: "probe",
      annotate: (context) => {
        const [first] = context.tables.transactions;
        if (first !== undefined) {
          context.annotate(first, key, true);
        }
      },
    });
    await expect(
      createHost({ plugins: [writes] }).run(journalSetOf(parse(source))),
    ).rejects.toMatchObject(crossing('the column key "probe/foreign"'));
    const tables = parse(source).tables;
    const result = await createHost({ plugins: [] }).run({
      focus: "main",
      journals: new Map([["main", tables]]),
    });
    const [first] = tables.transactions;
    expect(() => result.annotation(first as never, key)).toThrow(
      expect.objectContaining(crossing('the column key "probe/foreign"')),
    );
  });

  it("refuses a service key the other copy made, provided, used or read from the run", async () => {
    const key = madeByOther({ kind: "service", name: "probe/thing" }) as ServiceKey<number>;
    const provides = definePlugin({
      name: "probe",
      annotate: (context) => {
        context.provide(key, 1);
      },
    });
    await expect(
      createHost({ plugins: [provides] }).run(journalSetOf(parse(source))),
    ).rejects.toMatchObject(crossing('the service key "probe/thing"'));
    const uses = definePlugin({
      name: "probe",
      validate: (context) => {
        context.use(key);
      },
    });
    await expect(
      createHost({ plugins: [uses] }).run(journalSetOf(parse(source))),
    ).rejects.toMatchObject(crossing('the service key "probe/thing"'));
    const result = await createHost({ plugins: [] }).run(journalSetOf(parse(source)));
    expect(() => result.use(key)).toThrow(
      expect.objectContaining(crossing('the service key "probe/thing"')),
    );
    expect(() => result.useIn("main", key)).toThrow(
      expect.objectContaining(crossing('the service key "probe/thing"')),
    );
  });

  it("refuses a service key the other copy made in a report's useIfProvided", async () => {
    const key = madeByOther({ kind: "service", name: "probe/optional" }) as ServiceKey<number>;
    const reports = definePlugin({
      name: "probe",
      reports: {
        optional: (context) => ({ text: String(context.useIfProvided(key)), rows: [] }),
      },
    });
    const result = await createHost({ plugins: [reports] }).run(journalSetOf(parse(source)));
    expect(() => result.report("optional", [])).toThrow(
      expect.objectContaining(crossing('the service key "probe/optional"')),
    );
    const own = defineService<number>("probe/own-optional");
    const ownReports = definePlugin({
      name: "probe",
      reports: { optional: (context) => ({ text: String(context.useIfProvided(own)), rows: [] }) },
    });
    const ownResult = await createHost({ plugins: [ownReports] }).run(journalSetOf(parse(source)));
    expect(ownResult.report("optional", []).text).toBe("undefined");
  });

  it("keeps its message for a service key no copy made", async () => {
    const result = await createHost({ plugins: [] }).run(journalSetOf(parse(source)));
    expect(() => result.use({ kind: "service", name: "probe/hand-made" })).toThrow(
      'service "probe/hand-made" has not been provided',
    );
    expect(() => result.use(defineService<number>("probe/own"))).toThrow(
      'service "probe/own" has not been provided',
    );
  });

  it("refuses the other copy's tables in columnsOf, viewsOf and periodicTransactionsOf", () => {
    const tables = madeByOther({}) as JournalTables;
    expect(() => columnsOf(tables)).toThrow(expect.objectContaining(crossing("the tables")));
    expect(() => viewsOf(tables)).toThrow(expect.objectContaining(crossing("the tables")));
    expect(() => periodicTransactionsOf(tables)).toThrow(
      expect.objectContaining(crossing("the tables")),
    );
  });

  it("refuses the other copy's plugin, tables or service key in readJournalOptions", () => {
    const plugin = definePlugin({ name: "probe" });
    const key = defineService<number>("probe/options");
    const scope = { journalName: "main", tables: parse(source).tables };
    expect(() =>
      readJournalOptions(scope, madeByOther({ ...definePlugin({ name: "probe" }) }), key),
    ).toThrow(expect.objectContaining(crossing('the plugin "probe"')));
    expect(() =>
      readJournalOptions(
        { journalName: "main", tables: madeByOther({}) as JournalTables },
        plugin,
        key,
      ),
    ).toThrow(expect.objectContaining(crossing('the tables of journal "main"')));
    const foreignKey = madeByOther({
      kind: "service",
      name: "probe/options",
    }) as ServiceKey<number>;
    expect(() => readJournalOptions(scope, plugin, foreignKey)).toThrow(
      expect.objectContaining(crossing('the service key "probe/options"')),
    );
    expect(readJournalOptions(scope, plugin, key).value).toBeUndefined();
  });

  it("lets a journal tighten the warning, as any core rule", async () => {
    const tightened = parse(`#ledgerlib rule core/copies-loaded error\n${source}`);
    const result = await createHost({ plugins: [] }).run(journalSetOf(tightened));
    expect(result.diagnostics.filter(({ code }) => code === "core/copies-loaded")).toEqual([
      { ...copiesWarning, severity: "error" },
    ]);
  });
});
