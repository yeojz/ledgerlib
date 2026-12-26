import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { versionOfText, type IncludeRefusalReason } from "@ledgerlib/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileStore } from "./file-store.js";

// Read, write and include lines each follow an address by the same walk, so each kind of address below is answered
// alike by all three, on every system.

const journalText =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";

let sandbox: string;
let root: string;

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-addresses-"));
  root = join(sandbox, "books");
  mkdirSync(join(root, "sub"), { recursive: true });
  mkdirSync(join(sandbox, "elsewhere"));
  for (const file of ["books/main.journal", "books/other.journal", "elsewhere/secret.journal"]) {
    writeFileSync(join(sandbox, file), journalText);
  }
  symlinkSync(join(sandbox, "elsewhere"), join(root, "out"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

const store = () => createFileStore(root, [".journal"]);

const nothingOnDisk = (path: string): string =>
  `${path} leads to a file by its names but to nothing on the disk, because a .. follows a folder that is not there. Give the path without that folder.`;

const outside = (path: string): string =>
  `${path} is outside the folder this server reads, ${root}. Give a path inside it.`;

const noFolder = (path: string): string =>
  `Cannot write ${path}. Check that its folder exists inside ${root} and can be written, then try again. Folders are not created.`;

type Refused = { readonly code: string; readonly message: (path: string) => string };

type AddressCase = {
  readonly what: string;
  readonly path: string;
  readonly read: Refused;
  readonly write: Refused;
  readonly expectedVersion: string | null;
  readonly include: IncludeRefusalReason;
};

const refusedCases: readonly AddressCase[] = [
  {
    what: "a missing folder before ..",
    path: "missing/../other.journal",
    read: { code: "journal/address-refused", message: nothingOnDisk },
    write: { code: "journal/address-refused", message: nothingOnDisk },
    expectedVersion: versionOfText(journalText),
    include: "missing",
  },
  {
    what: "a file before ..",
    path: "main.journal/../other.journal",
    read: { code: "journal/address-refused", message: nothingOnDisk },
    write: { code: "journal/address-refused", message: nothingOnDisk },
    expectedVersion: versionOfText(journalText),
    include: "missing",
  },
  {
    what: "a link out of the folder",
    path: "out/secret.journal",
    read: { code: "journal/address-refused", message: outside },
    write: { code: "journal/address-refused", message: outside },
    expectedVersion: versionOfText(journalText),
    include: "not-allowed",
  },
  {
    what: "a new file in a folder that does not exist",
    path: "missing/new.journal",
    read: {
      code: "journal/missing",
      message: (path) =>
        `Cannot read ${path}. Check that the file exists inside ${root} and can be read, then try again.`,
    },
    write: { code: "journal/address-refused", message: noFolder },
    expectedVersion: null,
    include: "missing",
  },
];

describe.each(refusedCases)("an address through $what", (each) => {
  it("is refused by read", async () => {
    await expect(store().read(each.path)).rejects.toMatchObject({
      name: "JournalStoreError",
      code: each.read.code,
      message: each.read.message(each.path),
    });
  });

  it("is refused by write, which changes and creates nothing", async () => {
    await expect(
      store().write({ address: each.path, text: "mine\n", expectedVersion: each.expectedVersion }),
    ).rejects.toMatchObject({
      name: "JournalStoreError",
      code: each.write.code,
      message: each.write.message(each.path),
    });
    for (const file of ["books/main.journal", "books/other.journal", "elsewhere/secret.journal"]) {
      expect(readFileSync(join(sandbox, file), "utf8")).toBe(journalText);
    }
    expect(existsSync(join(root, "missing"))).toBe(false);
    expect(existsSync(join(sandbox, "elsewhere", "new.journal"))).toBe(false);
  });

  it("is refused as an include line, and as a part a write would create", async () => {
    await expect(
      store().resolveInclude({ from: "main.journal", path: each.path }),
    ).resolves.toMatchObject({ kind: "refused", reason: each.include });
    await expect(
      store().resolveInclude({ from: "main.journal", path: each.path, assumePresent: each.path }),
    ).resolves.toMatchObject({ kind: "refused", reason: each.include });
  });
});

describe("an address through a .. after a folder that exists", () => {
  it("is read, written and included as the file it names", async () => {
    expect((await store().read("sub/../other.journal")).address).toBe("other.journal");
    await expect(
      store().resolveInclude({ from: "main.journal", path: "sub/../other.journal" }),
    ).resolves.toEqual({ kind: "parts", addresses: ["other.journal"] });
    await store().write({
      address: "sub/../other.journal",
      text: "mine\n",
      expectedVersion: versionOfText(journalText),
    });
    expect(readFileSync(join(root, "other.journal"), "utf8")).toBe("mine\n");
  });

  it("creates a new file there", async () => {
    await store().write({ address: "sub/../new.journal", text: "mine\n", expectedVersion: null });
    expect(readFileSync(join(root, "new.journal"), "utf8")).toBe("mine\n");
  });
});
