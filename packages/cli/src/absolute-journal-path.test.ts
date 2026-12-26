import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// These tests run the built tool in a working folder of their own, so they need `pnpm build` first, as `pnpm check` runs it.
const bin = resolve(import.meta.dirname, "../dist/bin.js");

let scratch: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-cli-absolute-")));
  mkdirSync(join(scratch, "books"));
  writeFileSync(
    join(scratch, "books/main.journal"),
    "account Assets:Bank:Checking\naccount Expenses:Food\n\ninclude part.journal\n",
  );
  writeFileSync(
    join(scratch, "books/part.journal"),
    "2026-01-10 In part\n    Expenses:Food  2.50 SGD\n    Assets:Bank:Checking\n",
  );
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("a journal named by its absolute path", () => {
  it.each([
    ["the folder above the journal", "a file", ""],
    ["the journal's own folder", "a file", "books"],
    ["the folder above the journal", "--journal", ""],
    ["the journal's own folder", "--journal", "books"],
  ])("has its include lines read from %s, named as %s", (_, form, where) => {
    const main = join(scratch, "books/main.journal");
    const argv = form === "a file" ? ["register", main] : ["register", "-j", `main=${main}`];
    const ran = spawnSync(process.execPath, [bin, ...argv], {
      cwd: join(scratch, where),
      encoding: "utf8",
    });
    expect({ status: ran.status, stderr: ran.stderr }).toEqual({
      status: 0,
      stderr: "",
    });
    expect(ran.stdout).toContain("In part");
  });
});
