import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createFileStore } from "@ledgerlib/fs-node";
import { versionOfText } from "@ledgerlib/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// These tests run only where the temporary folder ignores letter case, as APFS on macOS and NTFS on Windows do by
// default; elsewhere they are skipped. The last one runs the built tool, so they need `pnpm build` first.
const bin = resolve(import.meta.dirname, "../dist/bin.js");

function ignoresCase(): boolean {
  const probe = mkdtempSync(join(tmpdir(), "ledgerlib-case-probe-"));
  try {
    writeFileSync(join(probe, "probe.txt"), "");
    return existsSync(join(probe, "PROBE.TXT"));
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}

const mainText =
  "include *.journal\n\n2024-01-02 Opening\n    Assets:Bank:Checking  10.00 USD\n    Equity:Opening\n";
const otherText = "2024-01-03 Gift\n    Assets:Bank:Checking  5.00 USD\n    Income:Gifts\n";

let scratch: string;
let root: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-case-")));
  root = join(scratch, "books");
  mkdirSync(join(root, "parts"), { recursive: true });
  writeFileSync(join(root, "main.journal"), mainText);
  writeFileSync(join(root, "other.journal"), otherText);
  writeFileSync(join(root, "parts", "a.journal"), "; a\n");
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe.runIf(ignoresCase())("journals on a disk that ignores letter case", () => {
  it("(a) reads an address spelled in another case as the address the disk stores", async () => {
    await expect(createFileStore(root, [".journal"]).read("Main.journal")).resolves.toMatchObject({
      address: "main.journal",
    });
  });

  it("(b) replaces the stored file when written through another case, keeping its name", async () => {
    await createFileStore(root, [".journal"]).write({
      address: "Main.journal",
      text: mainText.replace("10.00", "20.00"),
      expectedVersion: versionOfText(mainText),
    });
    expect(readdirSync(root).toSorted()).toEqual(["main.journal", "other.journal", "parts"]);
    expect(readFileSync(join(root, "main.journal"), "utf8")).toContain("20.00 USD");
  });

  it("(c) resolves an include line whose folder is spelled in another case to the stored folder", async () => {
    await expect(
      createFileStore(root, [".journal"]).resolveInclude({
        from: "main.journal",
        path: "Parts/a.journal",
      }),
    ).resolves.toEqual({ kind: "parts", addresses: ["parts/a.journal"] });
  });

  it("(d) counts each transaction once when the tool is given the journal in another case", () => {
    const ran = spawnSync(process.execPath, [bin, "balance", "Main.journal"], {
      cwd: root,
      encoding: "utf8",
    });
    expect({ status: ran.status, stderr: ran.stderr }).toEqual({ status: 0, stderr: "" });
    expect(ran.stdout).toMatch(/15\.00 USD\s+Assets:Bank:Checking/u);
  });

  it("(e) still refuses an include line whose own name is spelled in another case, as ledger would read it", async () => {
    await expect(
      createFileStore(root, [".journal"]).resolveInclude({
        from: "other.journal",
        path: "Main.journal",
      }),
    ).resolves.toMatchObject({ kind: "refused", reason: "ambiguous" });
  });
});
