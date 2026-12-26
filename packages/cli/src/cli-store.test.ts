import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { runStoreContract } from "@ledgerlib/store/contract";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CliIo } from "./cli-io.js";
import { createCliStore } from "./cli-store.js";
import { readingOnce } from "./read-once.js";

const entry = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

let scratch: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-cli-include-")));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

// The tool reads paths as the process does, relative to its working folder.
const io: CliIo = {
  ...createNodeConfigIo(),
  ...createNodeFolderIo(),
  cwd: () => process.cwd(),
  writeStdout: () => undefined,
  writeStderr: () => undefined,
  now: () => new Date(2025, 0, 2),
  newUuid: () => "00000000-0000-4000-8000-000000000001",
  readFileBytes: (path) => readFileSync(path),
};

const fromCwd = (path: string): string =>
  relative(realpathSync(process.cwd()), path).split(sep).join("/");

function layOut(folder: string, journals: Readonly<Record<string, string>>): void {
  for (const [place, text] of Object.entries(journals)) {
    const path = join(folder, ...place.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

describe("the command-line tool's store keeps the store contract", () => {
  it("passes every case of the shared contract, naming every journal of the case", async () => {
    let count = 0;
    let folder = "";
    const failures = await runStoreContract({
      createStore: (journals) => {
        count += 1;
        folder = join(scratch, `case-${count}`);
        mkdirSync(folder);
        layOut(folder, journals);
        const named = Object.keys(journals).map((place) => fromCwd(join(folder, place)));
        return createCliStore({ io, named });
      },
      addressOf: (place) => fromCwd(join(folder, place)),
    });
    expect(failures).toEqual([]);
  });

  it("passes every case of the shared contract read once for a command, as the tool reads it", async () => {
    let count = 0;
    let folder = "";
    const failures = await runStoreContract({
      createStore: (journals) => {
        count += 1;
        folder = join(scratch, `once-${count}`);
        mkdirSync(folder);
        layOut(folder, journals);
        const named = Object.keys(journals).map((place) => fromCwd(join(folder, place)));
        return readingOnce(createCliStore({ io, named }));
      },
      addressOf: (place) => fromCwd(join(folder, place)),
    });
    expect(failures).toEqual([]);
  });
});

describe("the command-line tool's store's space", () => {
  it("is the folder of each journal named, and everything below it", async () => {
    layOut(scratch, {
      "books/main.journal": entry,
      "books/2024/01.journal": entry,
      "prices.journal": entry,
    });
    const main = fromCwd(join(scratch, "books/main.journal"));
    const store = createCliStore({ io, named: [main] });
    expect(await store.resolveInclude({ from: main, path: "2024/*.journal" })).toEqual({
      kind: "parts",
      addresses: [fromCwd(join(scratch, "books/2024/01.journal"))],
    });
    expect(await store.resolveInclude({ from: main, path: "../prices.journal" })).toMatchObject({
      kind: "refused",
      reason: "not-allowed",
    });
  });

  it("is the union of the folders when several journals are named", async () => {
    layOut(scratch, { "books/main.journal": entry, "market/prices.journal": entry });
    const main = fromCwd(join(scratch, "books/main.journal"));
    const market = fromCwd(join(scratch, "market/prices.journal"));
    const store = createCliStore({ io, named: [main, market] });
    expect(await store.resolveInclude({ from: main, path: "../market/prices.journal" })).toEqual({
      kind: "parts",
      addresses: [market],
    });
  });

  it("refuses a link that leads outside the folders named", async () => {
    layOut(scratch, { "books/main.journal": entry, "elsewhere/a.journal": entry });
    symlinkSync(join(scratch, "elsewhere/a.journal"), join(scratch, "books/a.journal"));
    const main = fromCwd(join(scratch, "books/main.journal"));
    const store = createCliStore({ io, named: [main] });
    expect(await store.resolveInclude({ from: main, path: "a.journal" })).toMatchObject({
      kind: "refused",
      reason: "not-allowed",
    });
  });

  it("answers read with the real path relative to the working folder", async () => {
    layOut(scratch, { "books/real.journal": entry });
    symlinkSync(join(scratch, "books/real.journal"), join(scratch, "books/alias.journal"));
    const alias = fromCwd(join(scratch, "books/alias.journal"));
    const store = createCliStore({ io, named: [alias] });
    expect((await store.read(alias)).address).toBe(fromCwd(join(scratch, "books/real.journal")));
  });

  it("refuses as ambiguous a part that is a link to a file in another folder", async () => {
    layOut(scratch, {
      "books/main.journal": entry,
      "books/b.journal": entry,
      "books/parts/a.journal": "include b.journal\n",
      "books/parts/b.journal": entry,
    });
    symlinkSync(join(scratch, "books/parts/a.journal"), join(scratch, "books/link.journal"));
    const main = fromCwd(join(scratch, "books/main.journal"));
    const store = createCliStore({ io, named: [main] });
    expect(await store.resolveInclude({ from: main, path: "link.journal" })).toMatchObject({
      kind: "refused",
      reason: "ambiguous",
    });
  });

  it("refuses as ambiguous a wildcard matching the file of a top part reached through a link to another folder", async () => {
    layOut(scratch, {
      "books/parts/a.journal": `${entry}include parts/*.journal\n`,
      "books/parts/q.journal": entry,
      "books/parts/parts/z.journal": entry,
    });
    symlinkSync(join(scratch, "books/parts/a.journal"), join(scratch, "books/link.journal"));
    const link = fromCwd(join(scratch, "books/link.journal"));
    const store = createCliStore({ io, named: [link] });
    expect(await store.resolveInclude({ from: link, path: "parts/*.journal" })).toMatchObject({
      kind: "refused",
      reason: "ambiguous",
    });
  });

  it("refuses as ambiguous a .. that follows a linked folder", async () => {
    layOut(scratch, {
      "books/main.journal": entry,
      "books/x.journal": entry,
      "books/deep/x.journal": entry,
    });
    mkdirSync(join(scratch, "books/deep/inner"));
    symlinkSync(join(scratch, "books/deep/inner"), join(scratch, "books/sub"));
    const main = fromCwd(join(scratch, "books/main.journal"));
    const store = createCliStore({ io, named: [main] });
    expect(await store.resolveInclude({ from: main, path: "sub/../x.journal" })).toMatchObject({
      kind: "refused",
      reason: "ambiguous",
    });
  });

  it("rejects with store/failed when its disk access throws, as when the working folder is gone", async () => {
    const throwing: CliIo = {
      ...io,
      cwd: () => {
        throw new Error("ENOENT: the working folder was removed");
      },
    };
    const store = createCliStore({ io: throwing, named: ["main.journal"] });
    await expect(
      store.resolveInclude({ from: "main.journal", path: "a.journal" }),
    ).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "store/failed",
    });
  });

  it("passes on a store refusal its disk access throws, read by its shape, from any copy of the class", async () => {
    // Not an instance of the JournalStoreError this package imports, as one from another bundle is not.
    const refusal = Object.assign(new Error("The folder is locked by another program."), {
      name: "JournalStoreError",
      code: "journal/unreadable",
    });
    const throwing: CliIo = {
      ...io,
      realPath: () => {
        throw refusal;
      },
    };
    const store = createCliStore({ io: throwing, named: ["main.journal"] });
    await expect(store.resolveInclude({ from: "main.journal", path: "a.journal" })).rejects.toBe(
      refusal,
    );
  });
});

/** The store of a run started in `cwd`. */
function storeIn(cwd: string, named: readonly string[]) {
  return createCliStore({ io: { ...io, cwd: () => cwd }, named });
}

describe("the command-line tool's store given an absolute path", () => {
  it.each([
    ["another folder", "."],
    ["the journal's own folder", "books"],
  ])(
    "reads the include lines of a journal named by its absolute path from %s",
    async (_, where) => {
      layOut(scratch, {
        "books/main.journal": "include part.journal\n",
        "books/part.journal": entry,
      });
      const main = join(scratch, "books/main.journal");
      const store = storeIn(join(scratch, where), [main]);
      const read = await store.read(main);
      expect(await store.resolveInclude({ from: main, path: "part.journal" })).toEqual({
        kind: "parts",
        addresses: [read.address.replace(/main\.journal$/, "part.journal")],
      });
    },
  );

  it("reads the include lines of a journal outside the working folder", async () => {
    layOut(scratch, {
      "books/main.journal": "include part.journal\n",
      "books/part.journal": entry,
    });
    mkdirSync(join(scratch, "elsewhere"));
    const main = join(scratch, "books/main.journal");
    expect(
      await storeIn(join(scratch, "elsewhere"), [main]).resolveInclude({
        from: main,
        path: "part.journal",
      }),
    ).toEqual({ kind: "parts", addresses: ["../books/part.journal"] });
  });

  it("reads the include lines of a journal named through a linked folder against the link's folder", async () => {
    layOut(scratch, {
      "books/main.journal": "include part.journal\n",
      "books/part.journal": entry,
    });
    symlinkSync(join(scratch, "books"), join(scratch, "linked"));
    const main = join(scratch, "linked/main.journal");
    expect(
      await storeIn(scratch, [main]).resolveInclude({ from: main, path: "part.journal" }),
    ).toEqual({ kind: "parts", addresses: ["books/part.journal"] });
  });

  it("still refuses a line that leaves the folders named", async () => {
    layOut(scratch, { "books/main.journal": entry, "prices.journal": entry });
    const main = join(scratch, "books/main.journal");
    expect(
      await storeIn(join(scratch, "books"), [main]).resolveInclude({
        from: main,
        path: "../prices.journal",
      }),
    ).toMatchObject({ kind: "refused", reason: "not-allowed" });
  });
});
