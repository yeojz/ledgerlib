import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  entryPoints,
  listingOf,
  listingPath,
  movedEntries,
  readSurface,
  stableInternalEntries,
} from "./public-surface.ts";

// The packages' surface is read from their built declarations and dist/*.js, so these tests need
// `pnpm build` first, as `pnpm check` runs it.
describe("the public surface", () => {
  it("is the committed listing of every entry point's exports", async () => {
    const { exports } = await readSurface();
    expect(
      listingOf(exports),
      "The exports changed: review the change, then run node scripts/public-surface.ts --write",
    ).toBe(readFileSync(listingPath, "utf8"));
  });

  it("names no type a consumer cannot import", async () => {
    const { unnameable } = await readSurface();
    expect(unnameable).toEqual([]);
  });

  it("has every package's internal entry, and no stable entry naming a type only an internal one exports", async () => {
    const internal = Object.keys(entryPoints).filter((entry) => entry.endsWith("/internal"));
    expect(internal).toEqual([
      "@ledgerlib/plugins/internal",
      "@ledgerlib/orchestrator/internal",
      "@ledgerlib/fs-node/internal",
    ]);
    expect(stableInternalEntries(entryPoints)).toEqual([]);
    const { exports, unnameable } = await readSurface();
    const internalNames = new Set(
      exports.filter(({ entry }) => internal.includes(entry)).map(({ name }) => name),
    );
    expect(
      unnameable.filter(
        ({ entry, type }) => entryPoints[entry]?.stable === true && internalNames.has(type),
      ),
    ).toEqual([]);
  });

  it("exports no name from both a package's stable entry and its unstable one", async () => {
    const { doubled } = await readSurface();
    expect(doubled).toEqual([]);
  });
});

// Planted packages, so the check is shown to fail where it should and never passes vacuously.
describe("the surface check", () => {
  const root = join(import.meta.dirname, "fixtures/surface");

  it("reports a type a signature names but no entry point exports, and the types it names", async () => {
    const surface = await readSurface({
      root,
      entryPoints: {
        "@example.com/demo": { folder: "demo", path: "packages/demo/lib/index", stable: true },
      },
    });
    expect(surface.exports).toEqual([
      { entry: "@example.com/demo", name: "Shown", kind: "type" },
      { entry: "@example.com/demo", name: "visible", kind: "function" },
    ]);
    expect(surface.unnameable.map(({ via, type }) => [via, type])).toEqual([
      ["visible", "Hidden"],
      ["Hidden", "Inner"],
    ]);
  });

  // U+0130 lower-cases to two characters in JavaScript and to one, or not at all, elsewhere.
  it("reports them in a folder whose name TypeScript lower-cases unlike JavaScript", async () => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-surface-\u0130-")));
    try {
      cpSync(root, scratch, { recursive: true });
      const { unnameable } = await readSurface({
        root: scratch,
        entryPoints: {
          "@example.com/demo": { folder: "demo", path: "packages/demo/lib/index", stable: true },
        },
      });
      expect(unnameable.map(({ via, type, declaredIn }) => [via, type, declaredIn])).toEqual([
        ["visible", "Hidden", "packages/demo/lib/hidden.d.ts"],
        ["Hidden", "Inner", "packages/demo/lib/hidden.d.ts"],
      ]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("refuses an entry point outside the packages folder, whose types it would not report", async () => {
    await expect(
      readSurface({
        root: join(root, ".."),
        entryPoints: {
          "@example.com/demo": {
            folder: "demo",
            path: "surface/packages/demo/lib/index",
            stable: true,
          },
        },
      }),
    ).rejects.toThrow("is not in the packages folder");
  });

  it("refuses a name TypeScript cannot resolve rather than skipping it", async () => {
    await expect(
      readSurface({
        root,
        entryPoints: {
          "@example.com/unresolved": {
            folder: "unresolved",
            path: "packages/unresolved/lib/index",
            stable: true,
          },
        },
      }),
    ).rejects.toThrow("names a type TypeScript cannot resolve");
  });

  const split = {
    "@example.com/split": { folder: "split", path: "packages/split/lib/index", stable: true },
    "@example.com/split/internal": {
      folder: "split",
      path: "packages/split/lib/internal",
      stable: false,
    },
    "@example.com/base/internal": {
      folder: "base",
      path: "packages/base/lib/internal",
      stable: false,
    },
  };

  it("refuses a name that a package's stable entry and its unstable entry both export", async () => {
    const { doubled } = await readSurface({ root, entryPoints: split });
    expect(doubled).toEqual([
      { name: "both", stable: "@example.com/split", unstable: "@example.com/split/internal" },
    ]);
  });

  it("reports a type a stable entry names that only an unstable entry exports", async () => {
    const { unnameable } = await readSurface({ root, entryPoints: split });
    expect(unnameable.map(({ entry, via, type }) => [entry, via, type])).toEqual([
      ["@example.com/split", "leaks", "Secret"],
    ]);
  });

  it("lets an unstable entry name what its dependencies' unstable entries export", async () => {
    const { unnameable } = await readSurface({ root, entryPoints: split });
    expect(unnameable.filter(({ entry }) => entry === "@example.com/split/internal")).toEqual([]);
  });

  it("asks for a build when an entry point's built files are missing", async () => {
    await expect(
      readSurface({
        root,
        entryPoints: {
          "@example.com/demo": { folder: "demo", path: "packages/demo/lib/absent", stable: true },
        },
      }),
    ).rejects.toThrow("run pnpm build first");
  });
});

describe("an export moved between a stable entry and an unstable one", () => {
  const points = {
    "@example.com/demo": { folder: "demo", path: "packages/demo/lib/index", stable: true },
    "@example.com/demo/internal": {
      folder: "demo",
      path: "packages/demo/lib/internal",
      stable: false,
    },
    "@example.com/other": { folder: "other", path: "packages/other/lib/index", stable: true },
  };

  it("is reported against the committed listing, both ways", () => {
    const listed = [
      { entry: "@example.com/demo", name: "madeInternal", kind: "function" },
      { entry: "@example.com/demo/internal", name: "madePublic", kind: "function" },
      { entry: "@example.com/demo", name: "kept", kind: "type" },
    ];
    const current = [
      { entry: "@example.com/demo/internal", name: "madeInternal", kind: "function" },
      { entry: "@example.com/demo", name: "madePublic", kind: "function" },
      { entry: "@example.com/demo", name: "kept", kind: "type" },
    ];
    expect(movedEntries(listed, current, points)).toEqual([
      { name: "madeInternal", from: "@example.com/demo", to: "@example.com/demo/internal" },
      { name: "madePublic", from: "@example.com/demo/internal", to: "@example.com/demo" },
    ]);
  });

  it("is not reported for a name another package exports", () => {
    const listed = [{ entry: "@example.com/demo/internal", name: "shared", kind: "type" }];
    const current = [
      { entry: "@example.com/demo/internal", name: "shared", kind: "type" },
      { entry: "@example.com/other", name: "shared", kind: "type" },
    ];
    expect(movedEntries(listed, current, points)).toEqual([]);
  });
});

describe("an internal entry point", () => {
  it("is refused when it is marked stable", () => {
    expect(
      stableInternalEntries({
        "@example.com/demo": { folder: "demo", path: "packages/demo/lib/index", stable: true },
        "@example.com/demo/internal": {
          folder: "demo",
          path: "packages/demo/lib/internal",
          stable: true,
        },
        "@example.com/other/internal": {
          folder: "other",
          path: "packages/other/lib/internal",
          stable: false,
        },
      }),
    ).toEqual(["@example.com/demo/internal"]);
  });
});
