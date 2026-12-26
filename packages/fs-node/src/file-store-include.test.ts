import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { runStoreContract } from "@ledgerlib/store/contract";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "./file-store.js";

const entry = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";

let scratch: string;
let root: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "ledgerlib-include-"));
  root = join(scratch, "books");
  mkdirSync(root);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function layOut(folder: string, journals: Readonly<Record<string, string>>): void {
  for (const [place, text] of Object.entries(journals)) {
    const path = join(folder, ...place.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

describe("the file store keeps the store contract", () => {
  it("passes every case of the shared contract", async () => {
    let count = 0;
    const failures = await runStoreContract({
      createStore: (journals) => {
        count += 1;
        const folder = join(scratch, `case-${count}`);
        mkdirSync(folder);
        layOut(folder, journals);
        return createFileStore(folder, [".journal"]);
      },
    });
    expect(failures).toEqual([]);
  });
});

describe("the file store resolves include lines by real path", () => {
  it("names a part reached through a link to a file in the same folder by that file, as read does", async () => {
    layOut(root, { "main.journal": entry, "parts/2024.journal": entry });
    symlinkSync(join(root, "parts", "2024.journal"), join(root, "parts", "current.journal"));
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "main.journal", path: "parts/current.journal" }),
    ).toEqual({ kind: "parts", addresses: ["parts/2024.journal"] });
    expect((await store.read("parts/current.journal")).address).toBe("parts/2024.journal");
    expect((await store.read("./parts/../main.journal")).address).toBe("main.journal");
  });

  it("refuses as ambiguous a part that is a link to a file in another folder", async () => {
    // Ledger reads the linked part's own include lines from the link's folder: here b.journal, not parts/b.journal.
    layOut(root, {
      "main.journal": entry,
      "b.journal": entry,
      "parts/a.journal": "include b.journal\n",
      "parts/b.journal": entry,
    });
    symlinkSync(join(root, "parts", "a.journal"), join(root, "link.journal"));
    const store = createFileStore(root, [".journal"]);
    for (const path of ["link.journal", "l*.journal"]) {
      expect(await store.resolveInclude({ from: "main.journal", path })).toMatchObject({
        kind: "refused",
        reason: "ambiguous",
      });
    }
  });

  it("resolves a top part named through a link against the link's folder, as ledger does", async () => {
    layOut(root, {
      "b.journal": entry,
      "parts/a.journal": "include b.journal\n",
      "parts/b.journal": entry,
    });
    symlinkSync(join(root, "parts", "a.journal"), join(root, "link.journal"));
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "link.journal", path: "b.journal" })).toEqual({
      kind: "parts",
      addresses: ["b.journal"],
    });
  });

  it("refuses as ambiguous a wildcard matching the file of a top part reached through a link to another folder", async () => {
    // ledger -f link.journal reads A, A, Z, Q: the file is read again, since only the spelling it was reached by is skipped.
    layOut(root, {
      "parts/a.journal": `${entry}include parts/*.journal\n`,
      "parts/q.journal": entry,
      "parts/parts/z.journal": entry,
    });
    symlinkSync(join(root, "parts", "a.journal"), join(root, "link.journal"));
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "link.journal", path: "parts/*.journal" }),
    ).toMatchObject({
      kind: "refused",
      reason: "ambiguous",
    });
  });

  it("answers missing for a .. after a folder that does not exist, as ledger does", async () => {
    layOut(root, { "main.journal": entry, "x.journal": entry });
    const store = createFileStore(root, [".journal"]);
    for (const path of ["nowhere/../x.journal", "x.journal/../x.journal"]) {
      expect(await store.resolveInclude({ from: "main.journal", path })).toMatchObject({
        kind: "refused",
        reason: "missing",
      });
    }
  });

  it("refuses to read an address whose .. follows a folder that is not there, saying so", async () => {
    layOut(root, { "x.journal": entry });
    const store = createFileStore(root, [".journal"]);
    for (const address of ["nowhere/../x.journal", "x.journal/../x.journal"]) {
      await expect(store.read(address)).rejects.toMatchObject({
        name: "JournalStoreError",
        code: "journal/address-refused",
        message: expect.stringContaining("because a .. follows a folder that is not there"),
      });
    }
  });

  it("refuses to read an address whose .. follows a linked folder, which the system reads elsewhere", async () => {
    layOut(root, { "x.journal": entry, "deep/x.journal": entry });
    mkdirSync(join(root, "deep", "inner"));
    symlinkSync(join(root, "deep", "inner"), join(root, "sub"));
    const store = createFileStore(root, [".journal"]);
    await expect(store.read("sub/../x.journal")).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "journal/address-refused",
    });
    expect((await store.read("deep/inner/../x.journal")).address).toBe("deep/x.journal");
  });

  it("refuses as ambiguous a .. that follows a linked folder, which ledger follows on the disk", async () => {
    layOut(root, { "main.journal": entry, "x.journal": entry, "deep/x.journal": entry });
    mkdirSync(join(root, "deep", "inner"));
    symlinkSync(join(root, "deep", "inner"), join(root, "sub"));
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "main.journal", path: "sub/../x.journal" }),
    ).toMatchObject({
      kind: "refused",
      reason: "ambiguous",
    });
  });

  it("reads a .. from a top part inside a linked folder on the disk, as ledger does", async () => {
    layOut(root, { "x.journal": entry, "deep/x.journal": entry, "deep/inner/main.journal": entry });
    symlinkSync(join(root, "deep", "inner"), join(root, "sub"));
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "sub/main.journal", path: "../x.journal" })).toEqual({
      kind: "parts",
      addresses: ["deep/x.journal"],
    });
    expect(
      await store.resolveInclude({ from: "deep/inner/main.journal", path: "../x.journal" }),
    ).toEqual({ kind: "parts", addresses: ["deep/x.journal"] });
  });

  it("skips the part holding the line when a wildcard reaches it through a link", async () => {
    layOut(root, { "real/main.journal": entry, "real/2024.journal": entry });
    symlinkSync(join(root, "real"), join(root, "linked"));
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "real/main.journal", path: "../linked/*.journal" }),
    ).toEqual({
      kind: "parts",
      addresses: ["real/2024.journal"],
    });
  });

  it("refuses a link that leads outside its folder, matched plainly or by a wildcard", async () => {
    layOut(scratch, { "outside.journal": entry });
    layOut(root, { "main.journal": entry, "parts/a.journal": entry });
    symlinkSync(join(scratch, "outside.journal"), join(root, "parts", "leak.journal"));
    symlinkSync(scratch, join(root, "up"));
    const store = createFileStore(root, [".journal"]);
    for (const path of ["parts/leak.journal", "parts/*.journal", "up/outside.journal"]) {
      expect(await store.resolveInclude({ from: "main.journal", path })).toMatchObject({
        kind: "refused",
        reason: "not-allowed",
      });
    }
  });

  it("refuses a linked folder outside its folder even where nothing there matches", async () => {
    layOut(scratch, { "outside.journal": entry });
    layOut(root, { "main.journal": entry });
    symlinkSync(scratch, join(root, "up"));
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "main.journal", path: "up/*.ledger" })).toMatchObject(
      {
        kind: "refused",
        reason: "not-allowed",
      },
    );
  });

  it("refuses a path that climbs out of its folder, even to a folder that exists", async () => {
    layOut(scratch, { "outside.journal": entry });
    layOut(root, { "main.journal": entry });
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "main.journal", path: "../outside.journal" }),
    ).toMatchObject({
      kind: "refused",
      reason: "not-allowed",
    });
  });

  it("matches hidden names, which its listing skips", async () => {
    layOut(root, {
      "main.journal": entry,
      "parts/.hidden.journal": entry,
      "parts/a.journal": entry,
    });
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "main.journal", path: "parts/*.journal" })).toEqual({
      kind: "parts",
      addresses: ["parts/.hidden.journal", "parts/a.journal"],
    });
    expect(await store.list()).toEqual(["main.journal", "parts/a.journal"]);
  });

  it("skips its own temporary files, which exist only during a write", async () => {
    layOut(root, {
      "main.journal": entry,
      "parts/a.journal": entry,
      "parts/.a.journal.3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b.tmp": entry,
    });
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "main.journal", path: "parts/*" })).toEqual({
      kind: "parts",
      addresses: ["parts/a.journal"],
    });
  });

  it("leaves out a link that leads nowhere", async () => {
    layOut(root, { "main.journal": entry, "parts/a.journal": entry });
    symlinkSync(join(root, "parts", "gone.journal"), join(root, "parts", "dangling.journal"));
    const store = createFileStore(root, [".journal"]);
    expect(await store.resolveInclude({ from: "main.journal", path: "parts/*.journal" })).toEqual({
      kind: "parts",
      addresses: ["parts/a.journal"],
    });
    expect(
      await store.resolveInclude({ from: "main.journal", path: "parts/dangling.journal" }),
    ).toMatchObject({
      kind: "refused",
      reason: "missing",
    });
  });

  it("answers missing for a path into a file as if it were a folder", async () => {
    layOut(root, { "main.journal": entry });
    const store = createFileStore(root, [".journal"]);
    expect(
      await store.resolveInclude({ from: "main.journal", path: "main.journal/a.journal" }),
    ).toMatchObject({
      kind: "refused",
      reason: "missing",
    });
  });

  it("reads an absolute address inside its folder, and its include lines from that address's folder", async () => {
    layOut(root, { "main.journal": "include parts/2024.journal\n", "parts/2024.journal": entry });
    const store = createFileStore(root, [".journal"]);
    const main = join(root, "main.journal");
    expect((await store.read(main)).address).toBe("main.journal");
    expect(await store.resolveInclude({ from: main, path: "parts/2024.journal" })).toEqual({
      kind: "parts",
      addresses: ["parts/2024.journal"],
    });
  });

  it("reads an absolute address with a .. inside its folder, as the system follows it", async () => {
    layOut(root, { "main.journal": entry, "parts/2024.journal": entry });
    const store = createFileStore(root, [".journal"]);
    // Written out by hand, since join folds the .. away.
    const main = [root, "parts", "..", "main.journal"].join(sep);
    expect((await store.read(main)).address).toBe("main.journal");
    expect(await store.resolveInclude({ from: main, path: "parts/2024.journal" })).toEqual({
      kind: "parts",
      addresses: ["parts/2024.journal"],
    });
  });

  it("rejects with store/failed when its own folder is gone", async () => {
    const store = createFileStore(join(scratch, "gone"), [".journal"]);
    await expect(
      store.resolveInclude({ from: "main.journal", path: "a.journal" }),
    ).rejects.toMatchObject({
      name: "JournalStoreError",
      code: "store/failed",
    });
  });
});
