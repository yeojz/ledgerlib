import { describe, expect, it } from "vitest";
import { createLotsPages, reportsKept } from "./lots-pages.js";
import type { KeptLotsReport } from "./lots-pages.js";

const empty = (): KeptLotsReport => ({ report: { lots: [], disposals: [] }, shown: new Map() });

describe("the lots reports a journal keeps for its pages", () => {
  it("makes a report once for its patterns and answers it again from what it keeps", () => {
    const pages = createLotsPages();
    let made = 0;
    const make = () => {
      made += 1;
      return empty();
    };
    const first = pages.reportFor(["Fifo"], make);
    expect(pages.reportFor(["Fifo"], make)).toBe(first);
    expect(made).toBe(1);
    pages.reportFor(["Fifo", "Lifo"], make);
    pages.reportFor([], make);
    expect(made).toBe(3);
  });

  it(`keeps the ${String(reportsKept)} asked for last, asking again counting as a use`, () => {
    const pages = createLotsPages();
    const made: string[] = [];
    const ask = (pattern: string) =>
      pages.reportFor([pattern], () => {
        made.push(pattern);
        return empty();
      });
    for (const pattern of ["a", "b", "c", "d"]) {
      ask(pattern);
    }
    ask("a");
    ask("e");
    expect(made).toEqual(["a", "b", "c", "d", "e"]);
    ask("a");
    ask("c");
    ask("d");
    ask("e");
    expect(made).toEqual(["a", "b", "c", "d", "e"]);
    ask("b");
    expect(made).toEqual(["a", "b", "c", "d", "e", "b"]);
  });
});
