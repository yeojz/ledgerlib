import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { savedOutputs } from "../../core/test-support/saved-outputs.js";
import { builtinPlugins } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import type { Orchestrator, JournalInput, LoadedConfig, TransactionFields } from "./types.js";

/*
 * Every write tool and read method that reaches the uuid plugin gives the responses and leaves
 * the journal text saved on main while the orchestrator ran beside the uuid plugin's frozen tree-based
 * reference. Each scenario runs a sequence of calls on one orchestrator, so a
 * write that moves offsets or rows is followed by calls that find transactions by uuid in the
 * changed journal, through the run cache as well as a fresh run.
 */

const moved: LoadedConfig = {
  source: { kind: "built-in" },
  config: { plugins: [...builtinPlugins.values()] },
};

function newUuidFor(): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
  };
}

const address = "main.journal";
const otherPath = "other.journal";

type Call = (
  orchestrator: Orchestrator,
  journals: readonly [JournalInput, ...JournalInput[]],
  store: JournalStore,
) => Promise<unknown>;

const replacement: TransactionFields = {
  date: "2026-02-01",
  payee: "Replaced",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "20", commodity: "SGD" } },
    { account: "Assets:Bank:Checking" },
  ],
};

const appended: TransactionFields = { ...replacement, payee: "Appended" };

const replace =
  (uuid: string): Call =>
  (orchestrator, journals) =>
    orchestrator.replaceTransaction({ journals, uuid, transaction: replacement });

/** An edit made outside the orchestrator: a transaction put above every other, so every row moves. */
const insertAbove =
  (uuid: string): Call =>
  async (_service, _journals, store) => {
    const { text, version } = await store.read(address);
    const ending = text.includes("\r\n") ? "\r\n" : "\n";
    const at = text.search(/^\d{4}-/mu);
    const inserted = [
      "2026-01-01 Inserted",
      `    ; UUID: ${uuid}`,
      "    Expenses:Food  1.00 SGD",
      "    Assets:Bank:Checking",
      "",
    ].join(ending);
    const next =
      at === -1
        ? `${text}${ending}${inserted}`
        : `${text.slice(0, at)}${inserted}${ending}${text.slice(at)}`;
    return store.write({ address, text: next, expectedVersion: version });
  };

const calls = {
  transactions: ((orchestrator, journals) => orchestrator.transactions({ journals })) as Call,
  assign: ((orchestrator, journals) => orchestrator.assignUuids({ journals })) as Call,
  append: ((orchestrator, journals) =>
    orchestrator.appendTransaction({ journals, transaction: appended })) as Call,
};

async function runSequence(
  loaded: LoadedConfig,
  sources: Readonly<Record<string, string>>,
  sequence: readonly Call[],
): Promise<unknown> {
  const store = createMemoryStore(sources);
  const orchestrator = createOrchestrator({
    store,
    config: loaded,
    now: () => new Date(2026, 0, 2),
    newUuid: newUuidFor(),
  });
  const journals: [JournalInput, ...JournalInput[]] = [{ name: "main", address }];
  if (otherPath in sources) {
    journals.push({ name: "other", address: otherPath });
  }
  const answers: unknown[] = [];
  for (const call of sequence) {
    try {
      answers.push(await call(orchestrator, journals, store));
    } catch (error) {
      answers.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    }
    answers.push(
      await store.read(address).then(
        (read) => read.text,
        () => "no journal",
      ),
    );
  }
  return answers;
}

/*
 * What every sequence gives on main, the orchestrator's own write plans included, is saved, and
 * every sequence must still give it.
 */
const saved = savedOutputs(join(import.meta.dirname, "../test-support/saved"), "uuid-views");

async function expectSaved(
  sources: Readonly<Record<string, string>>,
  sequence: readonly Call[],
): Promise<unknown> {
  const actual = await runSequence(moved, sources, sequence);
  saved.expect(actual);
  return actual;
}

const declarations = [
  "account Assets:Bank:Checking",
  "account Expenses:Food",
  "commodity SGD",
  "",
].join("\n");

const plain = (date: string, comments: readonly string[]): string =>
  [
    `${date} Item`,
    ...comments.map((comment) => `    ${comment}`),
    "    Expenses:Food  10.00 SGD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

const uuids = ["uuid-aaaa-0001", "uuid-aaaa-0002", "UUID-AAAA-0001", "no-such-uuid", ""];

/** Every uuid the scenarios name, replaced in turn, then the journal listed. */
const everyReplace: readonly Call[] = [
  calls.transactions,
  ...uuids.map(replace),
  calls.transactions,
];

const handCases: readonly (readonly [string, Readonly<Record<string, string>>])[] = [
  [
    "one holder of each uuid",
    {
      [address]: [
        declarations,
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0002"]),
      ].join("\n"),
    },
  ],
  [
    "a duplicate, a repeated tag and casing",
    {
      [address]: [
        declarations,
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-12", ["; uuid: uuid-aaaa-0002", "; UUID: UUID-AAAA-0001"]),
      ].join("\n"),
    },
  ],
  [
    "missing, flag, expression and typed uuids",
    {
      [address]: [
        declarations,
        plain("2026-01-10", []),
        plain("2026-01-11", ["; :uuid:"]),
        plain("2026-01-12", ["; uuid:: uuid-aaaa-0001"]),
        plain("2026-01-13", ['; Uuid:: "uuid-aaaa-0002"']),
      ].join("\n"),
    },
  ],
  [
    "a CRLF journal",
    {
      [address]: [
        declarations,
        plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
        plain("2026-01-11", []),
      ]
        .join("\n")
        .replaceAll("\n", "\r\n"),
    },
  ],
  [
    "a header ending the file with no line ending",
    {
      [address]: [
        declarations,
        plain("2026-01-10", ["; UUID: uuid-aaaa-0002"]),
        "2026-01-11 Item",
      ].join("\n"),
    },
  ],
  [
    "the same uuid in another journal at identical offsets",
    {
      [address]: [declarations, plain("2026-01-10", ["; UUID: uuid-aaaa-0001"])].join("\n"),
      [otherPath]: [declarations, plain("2026-01-10", ["; UUID: uuid-aaaa-0001"])].join("\n"),
    },
  ],
];

describe("the orchestrator's uuid tools over views and columns", () => {
  it.each(handCases)("gives its saved results for %s", async (_, sources) => {
    await expectSaved(sources, everyReplace);
    // Assigning uuids moves every later offset; appending adds a row; replacing finds by uuid after both.
    await expectSaved(sources, [
      calls.assign,
      ...uuids.map(replace),
      calls.append,
      replace("00000000-0000-4000-8000-000000000001"),
      replace("uuid-aaaa-0002"),
      calls.transactions,
    ]);
  });

  it.each(handCases)(
    "finds %s's transactions by uuid through every write tool after inserts above them",
    async (name, sources) => {
      const answers = await expectSaved(sources, [
        calls.append,
        insertAbove("uuid-cccc-0001"),
        replace("uuid-aaaa-0001"),
        calls.assign,
        insertAbove("uuid-cccc-0002"),
        replace("uuid-aaaa-0002"),
        replace("00000000-0000-4000-8000-000000000001"),
        replace("00000000-0000-4000-8000-000000000002"),
        insertAbove("uuid-cccc-0003"),
        replace("uuid-cccc-0001"),
        calls.transactions,
      ]);
      // A journal with uuid errors refuses every write, so only the clean cases must land one.
      if (!/duplicate|missing/u.test(name)) {
        expect(JSON.stringify(answers)).toContain("Replaced");
      }
    },
  );

  it("finds a transaction by uuid after an edit puts a transaction in front", async () => {
    const after = [
      declarations,
      plain("2026-01-09", ["; UUID: uuid-aaaa-0009"]),
      plain("2026-01-10", ["; UUID: uuid-aaaa-0001"]),
      plain("2026-01-11", ["; UUID: uuid-aaaa-0002"]),
    ].join("\n");
    const answers = await expectSaved({ [address]: after }, everyReplace);
    expect(JSON.stringify(answers)).toContain("Replaced");
  });
});
