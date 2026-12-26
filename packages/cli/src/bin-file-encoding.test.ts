import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// These tests run the built tool, so they need `pnpm build` first, as `pnpm check` runs it.
const bin = resolve(import.meta.dirname, "../dist/bin.js");

const byteOrderMark = "\u{FEFF}";
const plainJournal = [
  "2024-01-01 * Café opening balance",
  "    ; Receipt in €, filed under Ü",
  "    Assets:Bank:Checking  100.00 USD",
  "    Equity:Opening",
  "",
].join("\n");
const withUuid = plainJournal.replace(
  "balance\n",
  "balance\n    ; UUID: 3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b\n",
);

// "café" saved as Latin-1: the byte 0xE9 begins no UTF-8 sequence.
const latin1Journal = Buffer.concat([
  Buffer.from("2024-01-01 * Opening balance\n    ; caf"),
  Buffer.from([0xe9]),
  Buffer.from(" receipt\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n"),
]);

let scratch: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-cli-encoding-")));
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function run(argv: readonly string[]): { status: number | null; stdout: Buffer; stderr: string } {
  const ran = spawnSync(process.execPath, [bin, ...argv], { cwd: scratch });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr.toString("utf8") };
}

describe("a journal that is not UTF-8 text", () => {
  it.each([
    ["format", ["format"]],
    ["format --check", ["format", "--check"]],
    ["uuid", ["uuid"]],
  ])("is refused by %s, naming the file, with nothing printed", (command, words) => {
    writeFileSync(join(scratch, "latin1.journal"), latin1Journal);
    const ran = run([...words, "latin1.journal"]);
    expect({
      status: ran.status,
      stdout: ran.stdout.toString("latin1"),
      stderr: ran.stderr,
    }).toEqual({
      status: 1,
      stdout: "",
      stderr: `latin1.journal holds bytes that are not UTF-8 text, so ${command.split(" ")[0] ?? ""} would change them. Save it as UTF-8, then try again.\n`,
    });
    expect(readFileSync(join(scratch, "latin1.journal"))).toEqual(latin1Journal);
  });
});

describe("a UTF-8 journal", () => {
  it.each([
    ["with non-ASCII text", plainJournal],
    ["with a byte order mark", `${byteOrderMark}; A marked comment line\n${plainJournal}`],
  ])("%s is printed by format byte for byte", (_, text) => {
    const bytes = Buffer.from(text, "utf8");
    writeFileSync(join(scratch, "plain.journal"), bytes);
    const ran = run(["format", "plain.journal"]);
    expect({ status: ran.status, stderr: ran.stderr }).toEqual({ status: 0, stderr: "" });
    expect(ran.stdout).toEqual(bytes);
  });

  it.each([
    ["with non-ASCII text", plainJournal],
    ["with a byte order mark", `${byteOrderMark}; A marked comment line\n${plainJournal}`],
  ])("%s passes format --check", (_, text) => {
    writeFileSync(join(scratch, "plain.journal"), Buffer.from(text, "utf8"));
    const ran = run(["format", "--check", "plain.journal"]);
    expect({ status: ran.status, stdout: ran.stdout.length, stderr: ran.stderr }).toEqual({
      status: 0,
      stdout: 0,
      stderr: "",
    });
  });

  it.each([
    ["with non-ASCII text", withUuid],
    ["with a byte order mark", `${byteOrderMark}; A marked comment line\n${withUuid}`],
  ])("%s whose transactions have uuids is printed by uuid byte for byte", (_, text) => {
    const bytes = Buffer.from(text, "utf8");
    writeFileSync(join(scratch, "tagged.journal"), bytes);
    const ran = run(["uuid", "tagged.journal"]);
    expect({ status: ran.status, stderr: ran.stderr }).toEqual({ status: 0, stderr: "" });
    expect(ran.stdout).toEqual(bytes);
  });
});
