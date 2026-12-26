import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { createRunResultCache, type CachedRun, type RunKey } from "./run-result-cache.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import type { JournalIdentity } from "./read-journals.js";

/** A journal of one part, as every journal was before include lines were followed. */
const one = (identity: JournalIdentity): RunKey["journals"][number] => ({
  name: "personal",
  identity,
  readings: [identity],
  outcomes: [],
});

const key: RunKey = {
  decimalMark: ".",
  journals: [one({ kind: "stored", address: "personal.journal", version: "1" })],
};

function missingAt(address: string): RunKey {
  return { decimalMark: ".", journals: [one({ kind: "missing", address })] };
}

async function emptyRun(): Promise<CachedRun> {
  const parsed = parse("; empty\n");
  const { tables, diagnostics } = parsed;
  const result = await createHost({ plugins: [] }).run(
    journalSetOf(new Map([["personal", parsed]])),
  );
  return {
    parsed: [
      {
        name: "personal",
        address: "personal.journal",
        text: "; empty\n",
        tables,
        parseDiagnostics: diagnostics,
      },
    ],
    result,
  };
}

describe("run result cache", () => {
  it("misses when a part is added, a part's version changes, or an include line resolves differently", async () => {
    const cache = createRunResultCache();
    const top: JournalIdentity = { kind: "stored", address: "main.journal", version: "1" };
    const part: JournalIdentity = { kind: "stored", address: "parts/a.journal", version: "1" };
    const keyed = (readings: readonly JournalIdentity[], outcomes: readonly string[]): RunKey => ({
      decimalMark: ".",
      journals: [{ name: "personal", identity: top, readings, outcomes }],
    });
    const run = await emptyRun();
    cache.replace(keyed([top, part], ["a"]), run);
    expect(cache.find(keyed([top, part], ["a"]))).toBe(run);
    expect(cache.find(keyed([top, part, part], ["a"]))).toBeUndefined();
    expect(cache.find(keyed([top, { ...part, version: "2" }], ["a"]))).toBeUndefined();
    expect(cache.find(keyed([top, part], ["b"]))).toBeUndefined();
    expect(cache.find(keyed([top, part], ["a", "b"]))).toBeUndefined();
  });

  it("answers the same key with the run it was given", async () => {
    const cache = createRunResultCache();
    const run = await emptyRun();
    cache.replace(key, run);
    expect(cache.find({ decimalMark: ".", journals: [...key.journals] })).toBe(run);
  });

  it("forgets the run once cleared, so a miss never holds two run results", async () => {
    const cache = createRunResultCache();
    cache.replace(key, await emptyRun());
    cache.clear();
    expect(cache.find(key)).toBeUndefined();
  });

  it("misses when a journal's identity changes", async () => {
    const cache = createRunResultCache();
    cache.replace(key, await emptyRun());
    expect(
      cache.find({
        decimalMark: ".",
        journals: [one({ kind: "stored", address: "personal.journal", version: "2" })],
      }),
    ).toBeUndefined();
  });

  it("misses when the journals that declare no number format are read with another decimal mark", async () => {
    const cache = createRunResultCache();
    cache.replace(key, await emptyRun());
    expect(cache.find({ ...key, decimalMark: "," })).toBeUndefined();
    expect(cache.find({ ...key, decimalMarkFrom: "flag" })).toBeUndefined();
    expect(cache.find({ ...key })).toBeDefined();
  });

  it("misses when the same version is read from another address", async () => {
    const cache = createRunResultCache();
    cache.replace(key, await emptyRun());
    expect(
      cache.find({
        decimalMark: ".",
        journals: [one({ kind: "stored", address: "other.journal", version: "1" })],
      }),
    ).toBeUndefined();
  });

  it("answers a missing journal at the same address, and misses at another", async () => {
    const cache = createRunResultCache();
    const run = await emptyRun();
    cache.replace(missingAt("personal.journal"), run);
    expect(cache.find(missingAt("personal.journal"))).toBe(run);
    expect(cache.find(missingAt("other.journal"))).toBeUndefined();
  });

  it("never answers an inline journal from a changed stored journal holding the same text", async () => {
    const cache = createRunResultCache();
    const changed: RunKey = {
      decimalMark: ".",
      journals: [one({ kind: "changed", address: "personal.journal", text: "; empty\n" })],
    };
    const inline: RunKey = {
      decimalMark: ".",
      journals: [one({ kind: "inline", text: "; empty\n" })],
    };
    const run = await emptyRun();
    cache.replace(changed, run);
    expect(cache.find(changed)).toBe(run);
    expect(cache.find(inline)).toBeUndefined();
  });

  it("never answers a missing journal from an empty inline journal", async () => {
    const cache = createRunResultCache();
    cache.replace(
      {
        decimalMark: ".",
        journals: [one({ kind: "missing", address: "personal.journal" })],
      },
      await emptyRun(),
    );
    expect(
      cache.find({ decimalMark: ".", journals: [one({ kind: "inline", text: "" })] }),
    ).toBeUndefined();
  });
});
