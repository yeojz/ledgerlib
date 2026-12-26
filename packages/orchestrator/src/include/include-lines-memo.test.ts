import { readIncludeLines, type IncludeLine } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { createIncludeLinesMemo, type IncludeLinesRun } from "./include-lines-memo.js";

function countingFinder(): {
  find: (text: string) => readonly IncludeLine[];
  scanned: string[];
} {
  const scanned: string[] = [];
  return {
    scanned,
    find: (text) => {
      scanned.push(text);
      return readIncludeLines(text);
    },
  };
}

const withInclude = "include parts/2024.journal\n";
const withoutInclude = "; no include here\n";

function storedAt(run: IncludeLinesRun, address: string, version: string, text: string) {
  return run.linesOf({
    text,
    identity: { kind: "stored", address, version },
    canonical: address,
  });
}

/** Runs `reads` as one run of the memo, then finishes it. */
function inRun(
  memo: ReturnType<typeof createIncludeLinesMemo>,
  reads: (run: IncludeLinesRun) => void,
): void {
  const run = memo.forRun();
  reads(run);
  run.finish();
}

describe("createIncludeLinesMemo", () => {
  it("finds a stored part's include lines once while its version stays, within a run and in every run after that reads it", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    const found: (readonly IncludeLine[])[] = [];
    inRun(memo, (run) => {
      found.push(storedAt(run, "main.journal", "v1", withInclude));
      found.push(storedAt(run, "main.journal", "v1", withInclude));
    });
    const readAgain = (run: IncludeLinesRun): void => {
      found.push(storedAt(run, "main.journal", "v1", withInclude));
    };
    inRun(memo, readAgain);
    inRun(memo, readAgain);
    expect(found[1]).toBe(found[0]);
    expect(found[2]).toBe(found[0]);
    expect(found[3]).toBe(found[0]);
    expect(found[0]?.map(({ path }) => path)).toEqual(["parts/2024.journal"]);
    expect(scanned).toEqual([withInclude]);
  });

  it("finds them again when the part's version changes, and keeps the new version's lines", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    inRun(memo, (run) => {
      storedAt(run, "main.journal", "v1", withInclude);
    });
    inRun(memo, (run) => {
      expect(storedAt(run, "main.journal", "v2", withoutInclude)).toEqual([]);
      storedAt(run, "main.journal", "v2", withoutInclude);
    });
    inRun(memo, (run) => {
      expect(storedAt(run, "main.journal", "v2", withoutInclude)).toEqual([]);
    });
    expect(scanned).toEqual([withInclude, withoutInclude]);
  });

  it("keeps each address apart, even at one version", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    inRun(memo, (run) => {
      storedAt(run, "a.journal", "v", withInclude);
      expect(storedAt(run, "b.journal", "v", withoutInclude)).toEqual([]);
    });
    expect(scanned).toEqual([withInclude, withoutInclude]);
  });

  it("keeps only the parts of the last run, so a part read two runs ago and not in the last is scanned again", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    inRun(memo, (run) => {
      storedAt(run, "a.journal", "v", withInclude);
    });
    inRun(memo, (run) => {
      storedAt(run, "b.journal", "v", withoutInclude);
    });
    inRun(memo, (run) => {
      storedAt(run, "a.journal", "v", withInclude);
      storedAt(run, "b.journal", "v", withoutInclude);
    });
    expect(scanned).toEqual([withInclude, withoutInclude, withInclude]);
  });

  it("keys a stored part by its canonical address, so two spellings of one journal share an entry", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    inRun(memo, (run) => {
      for (const spelling of ["main.journal", "./main.journal"]) {
        run.linesOf({
          text: withInclude,
          identity: { kind: "stored", address: spelling, version: "v1" },
          canonical: "main.journal",
        });
      }
    });
    expect(scanned).toEqual([withInclude]);
  });

  it("finds the lines of a journal that is not stored every time", () => {
    const { find, scanned } = countingFinder();
    const memo = createIncludeLinesMemo(find);
    inRun(memo, (run) => {
      for (const identity of [
        { kind: "inline", text: withInclude },
        { kind: "inline", text: withInclude },
        { kind: "changed", address: "main.journal", text: withInclude },
        { kind: "changed", address: "main.journal", text: withInclude },
        { kind: "missing", address: "new.journal" },
      ] as const) {
        run.linesOf({
          text: identity.kind === "missing" ? "" : withInclude,
          identity,
          canonical: undefined,
        });
      }
    });
    expect(scanned).toEqual([withInclude, withInclude, withInclude, withInclude, ""]);
  });
});
