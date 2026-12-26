import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import { describe, expect, it, vi } from "vitest";
import { createOneAtATime } from "./one-at-a-time.js";
import { onePartOf, type ReadSet } from "./read-journals.js";
import { runJournals } from "./run-journals.js";
import { createRunResultCache } from "./run-result-cache.js";

const inline = (name: string, text: string): ReadSet[number] => ({
  name,
  address: undefined,
  text,
  identity: { kind: "inline", text },
  expectedVersion: null,
  expansion: onePartOf({ address: undefined, text, identity: { kind: "inline", text } }),
});

describe("running a journal set", () => {
  it("runs the host on the very tables the run result cache keeps, parsed once", async () => {
    const read: ReadSet = [
      inline("personal", "2026-01-01 Opening\n    Assets:Cash  10 SGD\n    Equity:Opening\n"),
      inline("household", "; nothing yet\n"),
    ];
    const attempt = await runJournals(
      {
        host: createHost({ plugins: [] }),
        cache: createRunResultCache(),
        configSource: { kind: "built-in" },
        oneAtATime: createOneAtATime(),
        decimalMark: ".",
      },
      "personal",
      read,
    );
    if (!attempt.ok) {
      throw new Error("expected the run to succeed");
    }
    const { parsed, result } = attempt.value;
    expect(result.use(journalTablesKey)).toBe(parsed[0].tables);
    expect(result.useIn("household", journalTablesKey)).toBe(parsed[1]?.tables);
  });
});

describe("the frontmatter check of a journal's parts", () => {
  it("makes no entry view of a journal whose text holds no ledgerlib line", async () => {
    const tablesPrototype: object = Object.getPrototypeOf(parse("").tables);
    const entries = vi.spyOn(tablesPrototype as { readonly entries: unknown }, "entries", "get");
    try {
      const attempt = await runJournals(
        {
          host: createHost({ plugins: [] }),
          cache: createRunResultCache(),
          configSource: { kind: "built-in" },
          oneAtATime: createOneAtATime(),
          decimalMark: ".",
        },
        "personal",
        [
          inline(
            "personal",
            "; a comment\n2026-01-01 Opening\n    Assets:Cash  10 SGD\n    Equity:Opening\n",
          ),
        ],
      );
      expect(attempt.ok).toBe(true);
      expect(entries).not.toHaveBeenCalled();
    } finally {
      entries.mockRestore();
    }
  });
});
