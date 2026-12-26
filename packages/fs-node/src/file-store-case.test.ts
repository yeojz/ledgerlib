import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { versionOfText } from "@ledgerlib/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { caseInsensitiveDisk } from "../test-support/case-insensitive-disk.js";
import { createFileStoreOn } from "./file-store.js";

// On a disk that ignores letter case, an address names the file however it is spelled, and the store answers the
// spelling the disk stores, so one file has one address whichever way a request or an include line writes it.

const mainText =
  "include *.journal\n\n2024-01-02 Opening\n    Assets:Bank:Checking  10.00 USD\n    Equity:Opening\n";

let sandbox: string;
let root: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-case-"));
  root = join(sandbox, "books");
  mkdirSync(join(root, "parts"), { recursive: true });
  writeFileSync(join(root, "main.journal"), mainText);
  writeFileSync(join(root, "other.journal"), "; other\n");
  writeFileSync(join(root, "parts", "a.journal"), "; a\n");
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

const storeAt = (folder: string) =>
  createFileStoreOn({ disk: caseInsensitiveDisk, root: folder, extensions: [".journal"] });

describe("createFileStore on a disk that ignores letter case", () => {
  it("reads an address spelled in another case as the address the disk stores", async () => {
    const stored = await storeAt(root).read("Main.journal");
    expect(stored).toMatchObject({ address: "main.journal", text: mainText });
  });

  it("resolves an include line whose folder is spelled in another case to the stored folder", async () => {
    await expect(
      storeAt(root).resolveInclude({ from: "main.journal", path: "Parts/a.journal" }),
    ).resolves.toEqual({ kind: "parts", addresses: ["parts/a.journal"] });
  });

  it("skips the journal holding a wildcard line when it was asked for in another case", async () => {
    await expect(
      storeAt(root).resolveInclude({ from: "Main.journal", path: "*.journal" }),
    ).resolves.toEqual({ kind: "parts", addresses: ["other.journal"] });
  });

  it("replaces the stored file when written through another case, keeping its name", async () => {
    await storeAt(root).write({
      address: "Main.journal",
      text: "mine\n",
      expectedVersion: versionOfText(mainText),
    });
    expect(readdirSync(root).toSorted()).toEqual(["main.journal", "other.journal", "parts"]);
    expect(readFileSync(join(root, "main.journal"), "utf8")).toBe("mine\n");
  });

  it("keeps a link inside the folder inside it when the folder itself is given in another case", async () => {
    symlinkSync(join(root, "other.journal"), join(root, "current.journal"));
    const store = storeAt(join(sandbox, "BOOKS"));
    await expect(store.read("current.journal")).resolves.toMatchObject({
      address: "other.journal",
    });
    await expect(store.list()).resolves.toEqual([
      "current.journal",
      "main.journal",
      "other.journal",
      "parts/a.journal",
    ]);
  });
});
