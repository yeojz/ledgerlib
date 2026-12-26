import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import type { ParseResult } from "../parser/parser.js";
import { journalTablesKey } from "../tables/journal-tables.js";
import type { JournalTables } from "../tables/journal-tables.js";
import type { DirectiveView, PostingView, TransactionView } from "../tables/views.js";
import { journalSetOf } from "../../test-support/journal-set.js";
import { definePlugin } from "./define-plugin.js";
import { createHost } from "./host.js";
import { defineColumn } from "./keys.js";
import type { AnnotationTarget, JournalSet } from "./types.js";

const source = [
  "account Assets:Bank:Checking",
  "",
  "2024-01-15 Grocer",
  "    Expenses:Food    $20.00",
  "    Assets:Bank:Checking",
  "",
].join("\n");

const parsed = (text: string = source): ParseResult => parse(text);

/** A new view of the journal's first transaction on every call. */
function transactionOf(tables: JournalTables): TransactionView {
  const found = tables.transactions[0];
  if (found === undefined) {
    throw new Error("expected a transaction");
  }
  return found;
}

function directiveOf(tables: JournalTables): DirectiveView {
  const found = tables.directives("account")[0];
  if (found === undefined) {
    throw new Error("expected a directive");
  }
  return found;
}

const postingOf = (tables: JournalTables, index: number): PostingView => {
  const posting = transactionOf(tables).postings[index];
  if (posting === undefined) {
    throw new Error("expected a posting");
  }
  return posting;
};

/** The view, typed as a view of any annotated table, as a helper over every table returns it. */
const anyAnnotatedView = (view: AnnotationTarget): AnnotationTarget => view;

describe("defineColumn", () => {
  it("makes a key bound to its table, compared by identity", () => {
    const key = defineColumn("posting")<string>("test/label");
    expect(key).toEqual({ kind: "column", name: "test/label", table: "posting" });
    expect(defineColumn("posting")<string>("test/label")).not.toBe(key);
  });

  it("refuses a label that is not qualified by its plugin", () => {
    for (const label of ["label", "a/b/c", "/label", "test/", "test/a b"]) {
      expect(() => defineColumn("posting")(label)).toThrow(/<plugin>\/<column>/);
    }
  });

  it("refuses a table that takes no plugin columns", () => {
    expect(() => defineColumn("amount" as never)).toThrow(/transaction, posting/);
  });

  it("refuses an unknown table from JavaScript with its own message, before any label", () => {
    // A JavaScript caller, or one past a cast, can name any table.
    const unknownTables: readonly unknown[] = ["tree", "postings", "", undefined, 7];
    for (const table of unknownTables) {
      expect(() => defineColumn(table as never)).toThrow(TypeError);
      expect(() => defineColumn(table as never)).toThrow(
        `A plugin column belongs to the transaction, posting or directive table, not ${JSON.stringify(table)}`,
      );
    }
  });

  it("makes every key of one table from one definer, each its own column", () => {
    const postingColumn = defineColumn("posting");
    const first = postingColumn<string>("test/first");
    const second = postingColumn<number>("test/second");
    expect(first).toEqual({ kind: "column", name: "test/first", table: "posting" });
    expect(second).toEqual({ kind: "column", name: "test/second", table: "posting" });
    expect(postingColumn<string>("test/first")).not.toBe(first);
  });
});

describe("plugin columns in a run", () => {
  it("provides the journal's tables, the ones parse() returned", async () => {
    const parsedSource = parse(source);
    const { tables } = parsedSource;
    let seen: unknown;
    let seenIn: unknown;
    const host = createHost({
      plugins: [
        definePlugin({
          name: "reader",
          validate: ({ use, useIn }) => {
            seen = use(journalTablesKey);
            seenIn = useIn("main", journalTablesKey);
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(seen).toBe(tables);
    expect(seenIn).toBe(tables);
  });

  it("writes a column through one view and reads it through another view of the same row", async () => {
    const parsedSource = parsed();
    const { tables } = parsedSource;
    const byView = defineColumn("posting")<string>("test/by-view");
    const byTransaction = defineColumn("transaction")<string>("test/by-transaction");
    const seen: unknown[] = [];
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ use, annotate }) => {
            const [transaction] = use(journalTablesKey).transactions;
            const posting = transaction?.postings[1];
            if (posting !== undefined) {
              annotate(posting, byView, "second posting");
            }
            annotate(transactionOf(tables), byTransaction, "the transaction");
          },
        }),
        definePlugin({
          name: "reader",
          requires: ["writer"],
          validate: ({ use, annotation }) => {
            seen.push(annotation(postingOf(tables, 1), byView));
            seen.push(annotation(postingOf(tables, 0), byView));
            seen.push(annotation(transactionOf(use(journalTablesKey)), byTransaction));
          },
        }),
      ],
    });
    const result = await host.run(journalSetOf(parsedSource));
    expect(seen).toEqual(["second posting", undefined, "the transaction"]);
    expect(result.annotation(postingOf(tables, 1), byView)).toBe("second posting");
  });

  it("throws when a key is used on a row of another table", async () => {
    const parsedSource = parsed();
    const { tables } = parsedSource;
    const postingKey = defineColumn("posting")<string>("test/posting");
    const thrown: string[] = [];
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ use, annotate, annotation }) => {
            const transaction = use(journalTablesKey).transactions[0];
            // Typed as any annotated view, as a helper over every table would return it; a
            // declared type alone would be narrowed to the directive view it is given.
            const anyView = anyAnnotatedView(directiveOf(tables));
            // Each call is refused when compiled, by the key's table, and throws when run.
            for (const attempt of [
              () =>
                transaction === undefined
                  ? undefined
                  : // @ts-expect-error a posting key on a transaction view
                    annotate(transaction, postingKey, "x"),
              // @ts-expect-error a posting key on a transaction view
              () => annotation(transactionOf(tables), postingKey),
              // @ts-expect-error a posting key on a directive view
              () => annotation(directiveOf(tables), postingKey),
              // @ts-expect-error a posting key on a view that may be of any annotated table
              () => annotate(anyView, postingKey, "x"),
            ]) {
              try {
                attempt();
              } catch (error) {
                thrown.push(error instanceof TypeError ? error.message : "not a TypeError");
              }
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(thrown).toHaveLength(4);
    expect(thrown[0]).toMatch(/"test\/posting" belongs to posting rows, not transaction rows/);
    expect(thrown[1]).toMatch(/not transaction rows/);
    expect(thrown[2]).toMatch(/not directive rows/);
    expect(thrown[3]).toMatch(/not directive rows/);
  });

  it("throws a TypeError for a target that is not a view, naming what it was given", async () => {
    const parsedSource = parsed();
    // An object of the shape a parsed transaction once had, which is not a view.
    const notAView = { kind: "transaction", start: 0, end: 10, text: "2024-01-05", postings: [] };
    const key = defineColumn("transaction")<string>("test/label");
    const thrown: unknown[] = [];
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ annotate, annotation }) => {
            for (const attempt of [
              () => annotate(notAView as never, key, "x"),
              () => annotation({ start: 0, end: 1 } as never, key),
              () => annotation(null as never, key),
              () => annotation(undefined as never, key),
              () => annotation([] as never, key),
              () => annotation({ kind: "invalid" } as never, key),
              () => annotation(7 as never, key),
            ]) {
              try {
                attempt();
              } catch (error) {
                thrown.push(error);
              }
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(thrown).toHaveLength(7);
    for (const error of thrown) {
      expect(error).toBeInstanceOf(TypeError);
    }
    expect(thrown.map((error) => (error as Error).message.replace(/^.* view, not /u, ""))).toEqual([
      "a transaction object",
      "an object",
      "null",
      "undefined",
      "an array",
      "an invalid object",
      "a number",
    ]);
    expect((thrown[0] as Error).message).toBe(
      "annotate and annotation take a transaction, posting or directive view, not a transaction object",
    );
  });

  it("throws when a view comes from tables outside the run", async () => {
    const parsedSource = parsed();
    const outside = parse(source).tables.transactions[0];
    const key = defineColumn("transaction")<string>("test/label");
    let message = "";
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ annotate }) => {
            try {
              if (outside !== undefined) {
                annotate(outside, key, "x");
              }
            } catch (error) {
              message = error instanceof Error ? error.message : "";
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(message).toMatch(/not a journal of this run/);
  });

  it("refuses two different keys with the same label in one run", async () => {
    const parsedSource = parsed();
    const { tables } = parsedSource;
    const first = defineColumn("posting")<string>("test/label");
    const second = defineColumn("posting")<string>("test/label");
    let message = "";
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ annotate, annotation }) => {
            annotate(postingOf(tables, 0), first, "x");
            try {
              annotation(postingOf(tables, 0), second);
            } catch (error) {
              message = error instanceof Error ? error.message : "";
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(message).toMatch(/two different columns are labelled "test\/label"/i);
  });

  it("keeps the columns of each journal apart", async () => {
    const main = parsed();
    const other = parsed();
    const key = defineColumn("transaction")<string>("test/label");
    const set = journalSetOf(
      new Map([
        ["main", main],
        ["other", other],
      ]),
    );
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ use, annotate, journalName }) => {
            const transaction = use(journalTablesKey).transactions[0];
            if (transaction !== undefined) {
              annotate(transaction, key, journalName);
            }
          },
        }),
      ],
    });
    const result = await host.run(set);
    expect(result.annotation(transactionOf(main.tables), key)).toBe("main");
    expect(result.annotation(transactionOf(other.tables), key)).toBe("other");
  });

  it("writes a view of another journal of the run and reads it back after the run", async () => {
    const main = parsed();
    const other = parsed();
    const key = defineColumn("transaction")<string>("test/label");
    const set = journalSetOf(
      new Map([
        ["main", main],
        ["other", other],
      ]),
    );
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ useIn, annotate, journalName }) => {
            const transaction = useIn("other", journalTablesKey).transactions[0];
            if (journalName === "main" && transaction !== undefined) {
              annotate(transaction, key, "from main");
            }
          },
        }),
      ],
    });
    const result = await host.run(set);
    expect(result.annotation(transactionOf(other.tables), key)).toBe("from main");
    expect(result.annotation(transactionOf(main.tables), key)).toBeUndefined();
    const reader = createHost({
      plugins: [
        definePlugin({
          name: "reader",
          annotate: ({ use, annotate }) => {
            const transaction = use(journalTablesKey).transactions[0];
            if (transaction !== undefined) {
              annotate(transaction, key, "kept");
            }
          },
        }),
      ],
    });
    const single = parse(source);
    const read = await reader.run(journalSetOf(single));
    expect(read.annotation(transactionOf(single.tables), key)).toBe("kept");
  });

  it("names the kind of a view of this core that takes no columns", async () => {
    const withNote = parsed(source.replace("$20.00", "$20.00  ; note"));
    const key = defineColumn("posting")<number>("test/label");
    const messages: string[] = [];
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ use, annotate }) => {
            const posting = use(journalTablesKey).transactions[0]?.postings[0];
            for (const target of [posting?.amount, posting?.comments[0]]) {
              try {
                annotate(target as never, key, 1);
              } catch (error) {
                messages.push(error instanceof Error ? error.message : "");
              }
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(withNote));
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(
      /takes a transaction, posting or directive view, not this amount view/,
    );
    expect(messages[1]).toMatch(/not this comment view/);
  });

  it("refuses a set value that is not the tables of a parsed journal, naming the journal", async () => {
    const parsedSource = parsed();
    const journalShaped = { kind: "journal", start: 0, end: 0, text: "", entries: [] };
    for (const value of [journalShaped, parsedSource, {}]) {
      const set = {
        focus: "main",
        journals: new Map([
          ["main", parsedSource.tables],
          ["household", value as never],
        ]),
      } satisfies JournalSet;
      const run = createHost({ plugins: [] }).run(set);
      await expect(run).rejects.toThrow(TypeError);
      await expect(run).rejects.toThrow(
        /value for "household" is not the tables of a parsed journal; pass parse\(text\)\.tables/,
      );
    }
  });

  it("refuses one journal's tables under two names", async () => {
    const { tables } = parsed();
    const set: JournalSet = {
      focus: "main",
      journals: new Map([
        ["copy", tables],
        ["main", tables],
      ]),
    };
    await expect(createHost({ plugins: [] }).run(set)).rejects.toThrow(
      /one journal under two names, "copy" and "main"/,
    );
  });

  it("runs two names on two parses of one text, each with its own columns", async () => {
    const key = defineColumn("transaction")<string>("test/label");
    const set: JournalSet = {
      focus: "main",
      journals: new Map([
        ["copy", parse(source).tables],
        ["main", parse(source).tables],
      ]),
    };
    const result = await createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ tables, annotate, journalName }) => {
            annotate(transactionOf(tables), key, journalName);
          },
        }),
      ],
    }).run(set);
    expect(result.annotation(transactionOf(result.use(journalTablesKey)), key)).toBe("main");
    expect(result.annotation(transactionOf(result.useIn("copy", journalTablesKey)), key)).toBe(
      "copy",
    );
  });

  it("names a view from another copy of the core", async () => {
    const parsedSource = parsed();
    const key = defineColumn("transaction")<string>("test/label");
    const view = parse(source).tables.transactions[0];
    const foreign = {
      table: "transaction",
      row: 0,
      tables: {},
      start: view?.start,
      end: view?.end,
    };
    let message = "";
    const host = createHost({
      plugins: [
        definePlugin({
          name: "writer",
          annotate: ({ annotate }) => {
            try {
              annotate(foreign as never, key, "x");
            } catch (error) {
              message = error instanceof Error ? error.message : "";
            }
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(message).toMatch(/view from another copy of @ledgerlib\/core/);
  });

  it("gives directive parsers the directive's view, whose columns they write", async () => {
    const parsedSource = parsed();
    const { tables } = parsedSource;
    const key = defineColumn("directive")<string>("test/declared");
    let view: DirectiveView | undefined;
    let seen: unknown;
    const host = createHost({
      plugins: [
        definePlugin({
          name: "accounts",
          directives: {
            account: (directive, context) => {
              view = directive;
              context.annotate(directive, key, directive.argument);
            },
          },
          validate: ({ annotation }) => {
            seen = annotation(directiveOf(tables), key);
          },
        }),
      ],
    });
    await host.run(journalSetOf(parsedSource));
    expect(view).toMatchObject({ table: "directive", row: 0, keyword: "account" });
    expect(seen).toBe("Assets:Bank:Checking");
  });
});
