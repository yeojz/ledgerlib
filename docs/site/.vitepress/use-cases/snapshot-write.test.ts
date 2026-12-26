import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { formatSnapshot, readSnapshot, snapshotFile, type SnapshotRun } from "./snapshot.ts";
import { formatterAccepts, writeSnapshots } from "./snapshot-write.ts";

const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-snapshot-"));

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

describe("writeSnapshots", () => {
  it("writes each snapshot in the form the formatter keeps, a long array of numbers included", () => {
    const decoration = Array.from({ length: 20 }, (_, index) => index + 1);
    const runs: readonly SnapshotRun[] = [
      {
        id: "a",
        command: "ledgerlib balance a.journal",
        status: 0,
        stdout: ["x", ""],
        stderr: [],
        lines: [{ file: "a.journal", from: 1, to: 3 }],
        rows: [{ output: { from: 1, to: 1 }, lines: [{ file: "a.journal", from: 1, to: 3 }] }],
        decoration,
      },
    ];
    const [written] = writeSnapshots([{ folder: scratch, runs }]);
    expect(written).toBe(join(scratch, snapshotFile));
    expect(formatterAccepts([written ?? ""])).toBe(true);
    expect(readSnapshot(scratch).runs).toEqual(runs);
    expect(readFileSync(written ?? "", "utf8").endsWith("}\n")).toBe(true);
  });

  it("finds a snapshot the formatter would change", () => {
    const raw = join(scratch, "raw.json");
    const decoration = Array.from({ length: 20 }, (_, index) => index + 1);
    writeFileSync(
      raw,
      formatSnapshot([
        {
          id: "a",
          command: "x",
          status: 0,
          stdout: [],
          stderr: [],
          lines: [],
          rows: [],
          decoration,
        },
      ]),
    );
    expect(formatterAccepts([raw])).toBe(false);
  });
});
