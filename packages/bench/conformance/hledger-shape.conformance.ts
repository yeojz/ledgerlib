import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectLedger, runCommand, runProcess } from "../../core/conformance/ledger-runner.js";
import { runCli } from "../../cli/src/main.js";
import { createNodeConfigIo, createNodeFolderIo } from "../../fs-node/src/internal.js";
import { generateHledgerShapeJournal, type LotDensity } from "../src/hledger-shape.js";

const ledger = detectLedger(runCommand);
const hledgerFound = spawnSync("hledger", ["--version"]).error === undefined;

if (ledger.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the hledger-shape corpus's comparison with ledger was skipped. Install ledger to run it.",
  );
}
if (!hledgerFound) {
  console.warn(
    "hledger was not found on PATH: the hledger-shape corpus's comparison with hledger was skipped. Install hledger to run it.",
  );
}

const folder = mkdtempSync(join(tmpdir(), "ledgerlib-hledger-shape-"));
const densities: readonly LotDensity[] = ["many", "few"];
const journalPaths = new Map(
  densities.map((density) => {
    const path = join(folder, `1ktxns-${density}-lots.journal`);
    writeFileSync(path, generateHledgerShapeJournal(1000, 20240601, density));
    return [density, path] as const;
  }),
);

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function ledgerlib(
  journalPath: string,
  words: readonly string[],
): Promise<ReturnType<typeof runProcess>> {
  let stdout = "";
  let stderr = "";
  const status = await runCli([...words, journalPath], {
    ...createNodeConfigIo(),
    ...createNodeFolderIo(),
    cwd: () => folder,
    writeStdout: (text) => {
      stdout += text;
    },
    writeStderr: (text) => {
      stderr += text;
    },
    now: () => new Date("2040-01-01T00:00:00Z"),
    newUuid: () => {
      throw new Error("No report here makes a uuid.");
    },
    readFileBytes: (path) => readFileSync(path),
  });
  return { status, stdout, stderr };
}

/** A tool's standard output, with room for a register of the whole journal; it throws on any failure. */
function outputOf(command: string, args: readonly string[]): string {
  const result = spawnSync(command, [...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (result.error !== undefined || result.status !== 0 || result.stderr !== "") {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

/** Each account's amounts and the grand total of a flat balance report, as numbers to two places. */
function flatBalanceAmounts(text: string): ReadonlyMap<string, readonly string[]> {
  const amounts = new Map<string, readonly string[]>();
  let pending: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || /^-+$/u.test(line.trim())) {
      continue;
    }
    const found = /^\s*(-?[\d,]*\.?\d+) ([A-Z]{3})(?: {2}(\S+))?\s*$/u.exec(line);
    if (found === null) {
      throw new Error(`A flat balance line that is not an amount: ${JSON.stringify(line)}`);
    }
    pending.push(`${Number((found[1] ?? "").replaceAll(",", "")).toFixed(2)} ${found[2] ?? ""}`);
    if (found[3] !== undefined) {
      amounts.set(found[3], pending.toSorted());
      pending = [];
    }
  }
  amounts.set("(total)", pending.toSorted());
  return amounts;
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** ledger's default register date, `%y-%b-%d`, for a `YYYY-MM-DD` date. */
function ledgerDate(isoDate: string): string {
  const [year = "", month = "", day = ""] = isoDate.split("-");
  return `${year.slice(2)}-${months[Number(month) - 1] ?? ""}-${day}`;
}

/** A register row as its date, its payee and the columns from the account on, which start at column 33. */
function registerRow(line: string, dateWidth: number): readonly string[] {
  return [line.slice(0, dateWidth).trim(), line.slice(dateWidth + 1, 32).trim(), line.slice(32)];
}

describe.each(densities)(
  "the hledger-shape corpus with %s lots at 1,000 transactions",
  (density) => {
    const journalPath = journalPaths.get(density) ?? "";

    it("is read by ledgerlib without a diagnostic", async () => {
      expect(await ledgerlib(journalPath, ["balance"])).toMatchObject({ status: 0, stderr: "" });
    });

    it.skipIf(ledger.status === "absent")("is read by ledger --pedantic", () => {
      expect(runProcess("ledger", ["--pedantic", "-f", journalPath, "balance"])).toMatchObject({
        status: 0,
        stderr: "",
      });
    });

    it.skipIf(!hledgerFound)("is read by hledger check", () => {
      expect(runProcess("hledger", ["-f", journalPath, "check"])).toEqual({
        status: 0,
        stdout: "",
        stderr: "",
      });
    });

    it.skipIf(ledger.status === "absent")("prints the flat balance ledger prints", async () => {
      const ours = await ledgerlib(journalPath, ["balance", "--flat"]);
      expect(ours.stdout).toBe(outputOf("ledger", ["-f", journalPath, "balance", "--flat"]));
    });

    it.skipIf(ledger.status === "absent")(
      "prints the register ledger prints, apart from the date format",
      async () => {
        // ledger prints a date as %y-%b-%d and ledgerlib as YYYY-MM-DD, a documented difference.
        const ours = (await ledgerlib(journalPath, ["register"])).stdout.split("\n").map((line) => {
          const [date = "", payee = "", rest = ""] = registerRow(line, 10);
          return [date === "" ? "" : ledgerDate(date), payee, rest];
        });
        const theirs = outputOf("ledger", ["-f", journalPath, "register"])
          .split("\n")
          .map((line) => registerRow(line, 9));
        expect(ours).toEqual(theirs);
      },
    );

    it.skipIf(!hledgerFound)(
      "has the same flat balance amounts and totals as hledger",
      async () => {
        const ours = flatBalanceAmounts(
          (await ledgerlib(journalPath, ["balance", "--flat"])).stdout,
        );
        const theirs = flatBalanceAmounts(outputOf("hledger", ["-f", journalPath, "balance"]));
        expect(ours.size).toBeGreaterThan(800);
        expect(ours).toEqual(theirs);
      },
    );
  },
);
