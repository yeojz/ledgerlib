import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createNodeConfigIo, createNodeFolderIo } from "@ledgerlib/fs-node/internal";
import { afterAll, describe, expect, it } from "vitest";
import { detectLedger, runCommand, runProcess } from "../../core/conformance/ledger-runner.js";
import { runCli } from "../src/main.js";

// A rule whose loosening would let ledgerlib read a journal otherwise than ledger has a
// floor no config may set it below. Each case is the journal the audit measured on ledger 3.4.1:
// ledger reads what `ledger` names, and ledgerlib raises the rule at its floor or above.

const detection = detectLedger(runCommand);

if (detection.status === "absent") {
  console.warn(
    "ledger was not found on PATH: the rule floors' conformance tests were skipped. Install ledger to run them.",
  );
}

const quantities = ["reg", "--format", "%(account) %(quantity(amount)) %(commodity(amount))\n"];
const accounts = ["reg", "--format", "%(account)\n"];
const valued = ["bal", "-V", "--now", "2026-02-01", "--flat", "--no-total"];

const opening = (amount: string): string =>
  `2026-01-02 Opening\n    Assets:Bank:Checking  ${amount}\n    Equity:Opening\n`;

type FloorCase = {
  readonly rule: string;
  readonly floor: "error" | "warning";
  /** The journal at `j.journal`, and any part beside it, by path. */
  readonly files: Readonly<Record<string, string>>;
  /** The config file beside the journal, when the case needs one. */
  readonly config?: string;
  readonly ledgerArgs: readonly string[];
  /** A line ledger 3.4.1 prints for the journal, which ledgerlib does not read the same way. */
  readonly ledger: string;
  readonly cliArgs?: readonly string[];
};

const nested = Object.fromEntries(
  Array.from({ length: 34 }, (_, index) => [
    `p${index + 1}.journal`,
    `include p${index + 2}.journal\n`,
  ]),
);

const cases: readonly FloorCase[] = [
  {
    rule: "commodities/invalid-format",
    floor: "error",
    files: { "j.journal": `commodity EUR\n    format 1.000,00 EUR\n\n${opening("1.500 EUR")}` },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 1500 EUR",
  },
  {
    rule: "commodities/commodity-alias",
    floor: "error",
    files: { "j.journal": `commodity EUR\n    alias EURO\n\n${opening("10 EURO")}` },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 10 EUR",
  },
  {
    rule: "accounts/account-alias",
    floor: "error",
    files: {
      "j.journal":
        "account Assets:Bank:Checking\n    alias Checking\n\n2026-01-02 Opening\n    Checking  10 USD\n    Equity:Opening\n",
    },
    ledgerArgs: accounts,
    ledger: "Assets:Bank:Checking",
  },
  {
    rule: "accounts/account-payee",
    floor: "error",
    files: {
      "j.journal":
        "account Expenses:Food\n    payee Example Grocer\n\n2026-01-02 Example Grocer\n    Expenses:Unknown  10 USD\n    Assets:Bank:Checking\n",
    },
    ledgerArgs: accounts,
    ledger: "Expenses:Food",
  },
  {
    rule: "balancing/elided-against-lot-price",
    floor: "error",
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Brokerage  10 ACME {USD 20.00}\n    Equity:Opening\n",
    },
    ledgerArgs: quantities,
    ledger: "Equity:Opening -10 ACME",
  },
  {
    rule: "core/unclaimed-directive",
    floor: "error",
    files: { "j.journal": `D 1.000,00 EUR\n\n${opening("1.500 EUR")}` },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 1500 EUR",
  },
  {
    rule: "core/include-other-spelling",
    floor: "error",
    files: {
      "j.journal": `!include part.journal\n\n${opening("10 USD")}`,
      "part.journal": opening("7 USD"),
    },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 7 USD",
  },
  {
    rule: "include/not-allowed",
    floor: "error",
    files: {
      "j.journal": `include ../outside.journal\n\n${opening("10 USD")}`,
      "../outside.journal": opening("7 USD"),
    },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 7 USD",
  },
  {
    rule: "include/ambiguous",
    floor: "error",
    // Ledger reads the . of an include line as any character, so it reads part-journal.
    files: {
      "j.journal": `include part.journal\n\n${opening("10 USD")}`,
      "part-journal": opening("7 USD"),
    },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 7 USD",
  },
  {
    rule: "include/limit",
    floor: "error",
    files: {
      "j.journal": `include p1.journal\n\n${opening("10 USD")}`,
      ...nested,
      "p35.journal": opening("7 USD"),
    },
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 7 USD",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // Ledger reads the two commodities as a purchase at the price they imply.
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Brokerage  10 ACME\n    Assets:Bank:Checking  -200 USD\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // An amount without a commodity, written first, counts as one of the two.
    files: {
      "j.journal": "2026-01-02 Buy\n    Assets:Brokerage  10\n    Assets:Bank:Checking  -200 USD\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // A third commodity of zero leaves two among the amounts that are not zero.
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Brokerage  10 ACME\n    Assets:Bank:Checking  -200 USD\n    Assets:Cash  0 EUR\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // A zero of a third commodity written first leaves the bare amount first of the two.
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Cash  0 ACME\n    Assets:Brokerage  10\n    Assets:Bank:Checking  -200 USD\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // A zero of the other commodity after the bare amount leaves the bare amount first.
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Brokerage  10\n    Assets:Cash  0 USD\n    Assets:Bank:Checking  -200 USD\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "balancing/implied-cost",
    floor: "error",
    // A bare zero written first puts the amounts without a commodity first.
    files: {
      "j.journal":
        "2026-01-02 Buy\n    Assets:Cash  0\n    Assets:Bank:Checking  -200 USD\n    Assets:Brokerage  10\n",
    },
    ledgerArgs: ["bal", "-B", "--flat", "--no-total"],
    ledger: "200 USD  Assets:Brokerage",
  },
  {
    rule: "uuid/duplicate-uuid",
    floor: "error",
    // Ledger reads two equal transactions of one uuid as one.
    files: {
      "j.journal": `2026-01-02 Opening\n    ; UUID: a1\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n\n2026-01-02 Opening\n    ; UUID: a1\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n`,
    },
    ledgerArgs: ["bal", "--flat", "--no-total"],
    ledger: "10 USD  Assets:Bank:Checking",
  },
  {
    rule: "uuid/unread-uuid-tag",
    floor: "error",
    // Ledger works the typed tag out as ab, the first transaction's uuid, and reads the two as one.
    files: {
      "j.journal": `2026-01-02 Opening\n    ; UUID: ab\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n\n2026-01-02 Opening\n    ; UUID:: "a" + "b"\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n`,
    },
    ledgerArgs: ["bal", "--flat", "--no-total"],
    ledger: "10 USD  Assets:Bank:Checking",
  },
  {
    rule: "commodities/commodity-default",
    floor: "warning",
    files: {
      "j.journal":
        "commodity ACME\n    default\n\nP 2026-01-01 ACME 20 USD\n\n2026-01-02 Buy\n    Assets:Brokerage  10 ACME\n    Equity:Opening\n",
    },
    ledgerArgs: valued,
    ledger: "10 ACME  Assets:Brokerage",
  },
  {
    rule: "commodities/commodity-value",
    floor: "warning",
    files: {
      "j.journal":
        "commodity ABC\n    value 5 USD\n\nP 2026-01-01 ABC 2 USD\n\n2026-01-02 Buy\n    Assets:Brokerage  10 ABC\n    Equity:Opening\n",
    },
    ledgerArgs: valued,
    ledger: "50 USD  Assets:Brokerage",
  },
  {
    rule: "accounts/account-value",
    floor: "warning",
    files: {
      "j.journal":
        "account Assets:Brokerage\n    value market(amount, date, exchange) * 2\n\nP 2026-01-01 ABC 2 USD\n\n2026-01-02 Buy\n    Assets:Brokerage  10 ABC\n    Equity:Opening\n",
    },
    ledgerArgs: valued,
    ledger: "20  Assets:Brokerage",
  },
  {
    rule: "tags/valuation-tag",
    floor: "warning",
    files: {
      "j.journal":
        "P 2026-01-01 ABC 2 USD\n\n2026-01-02 Buy\n    Assets:Brokerage  10 ABC\n    ; VALUE:: 5 USD\n    Equity:Opening\n",
    },
    ledgerArgs: valued,
    ledger: "50 USD  Assets:Brokerage",
  },
  {
    rule: "budget/unsupported-period",
    floor: "warning",
    files: {
      "j.journal":
        "~ biweekly from 2026-01-01\n    Expenses:Food  100 USD\n    Assets:Bank:Checking\n\n2026-01-02 Grocer\n    Expenses:Food  30 USD\n    Assets:Bank:Checking\n",
    },
    ledgerArgs: ["budget", "-b", "2026-01-01", "-e", "2026-02-01", "--flat", "--no-total"],
    ledger: "30 USD      300 USD     -270 USD   10%  Expenses:Food",
    cliArgs: ["budget", "j.journal", "-b", "2026-01-01", "-e", "2026-02-01"],
  },
  {
    rule: "core/number-format-from-default",
    floor: "warning",
    // Ledger reading the file alone reads it with a full stop; the config's default reads 1500.
    files: { "j.journal": opening("1.500 EUR") },
    config: "#ledgerlib config decimal-mark comma\n",
    ledgerArgs: quantities,
    ledger: "Assets:Bank:Checking 1.5 EUR",
  },
  {
    rule: "core/number-format-flag-not-applied",
    floor: "warning",
    // ledger --decimal-comma reads 1500, where the journal's own line keeps ledgerlib at 1.5.
    files: { "j.journal": `#ledgerlib config decimal-mark full-stop\n\n${opening("1.500 EUR")}` },
    ledgerArgs: ["--decimal-comma", ...quantities],
    ledger: "Assets:Bank:Checking 1500 EUR",
    cliArgs: ["balance", "j.journal", "--decimal-comma"],
  },
];

const root = mkdtempSync(join(tmpdir(), "ledgerlib-rule-floors-"));
afterAll(() => {
  rmSync(root, { recursive: true });
});

/** Writes a case's files under a folder of its own, one level down so `..` stays inside the root. */
function folderWith(name: string, files: Readonly<Record<string, string>>, config = ""): string {
  const folder = join(root, name, "journal");
  for (const [path, text] of Object.entries(files)) {
    const file = join(folder, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  writeFileSync(join(folder, "config.ledgerlib"), config);
  return folder;
}

function folderOf(floorCase: FloorCase): string {
  return folderWith(floorCase.rule.replace("/", "-"), floorCase.files, floorCase.config);
}

async function cliRun(
  folder: string,
  args: readonly string[],
): Promise<{ readonly status: number; readonly stderr: string }> {
  let stderr = "";
  // The tool runs as from the case's folder: every relative path it reads resolves there.
  const config = createNodeConfigIo();
  const folders = createNodeFolderIo();
  const status = await runCli(args, {
    ...config,
    isFile: (path) => config.isFile(resolve(folder, path)),
    readFile: (path) => config.readFile(resolve(folder, path)),
    readFileBytes: (path) => readFileSync(resolve(folder, path)),
    realPath: (path) => folders.realPath(resolve(folder, path)),
    readFolder: (path) => folders.readFolder(resolve(folder, path)),
    cwd: () => folder,
    writeStdout: () => undefined,
    writeStderr: (text) => {
      stderr += text;
    },
    now: () => new Date("2026-02-01T00:00:00Z"),
    newUuid: () => {
      throw new Error("No case makes a uuid.");
    },
  });
  return { status, stderr };
}

describe.skipIf(detection.status === "absent")("the rules with a floor, against ledger", () => {
  it.each(cases)("$rule: ledger reads the journal otherwise", (floorCase) => {
    const folder = folderOf(floorCase);
    const printed = runCommand("ledger", [
      "-f",
      join(folder, "j.journal"),
      ...floorCase.ledgerArgs,
    ]);
    expect(printed.split("\n").map((line) => line.trim())).toContain(floorCase.ledger);
  });

  it.each(cases)("$rule: ledgerlib raises it at its floor $floor or above", async (floorCase) => {
    const folder = folderOf(floorCase);
    const { stderr } = await cliRun(folder, floorCase.cliArgs ?? ["balance", "j.journal"]);
    expect(stderr).toMatch(new RegExp(`: (error|warning): .*\\[${floorCase.rule}\\]`));
    if (floorCase.floor === "error") {
      expect(stderr).toMatch(new RegExp(`: error: .*\\[${floorCase.rule}\\]`));
    }
  });

  it.each(cases)(
    "$rule: a config that sets it below its floor $floor is refused",
    async (floorCase) => {
      const folder = folderOf(floorCase);
      const below = floorCase.floor === "error" ? "warning" : "off";
      writeFileSync(
        join(folder, "config.ledgerlib"),
        `${floorCase.config ?? ""}#ledgerlib rule ${floorCase.rule} ${below}\n`,
      );
      const { status, stderr } = await cliRun(
        folder,
        floorCase.cliArgs ?? ["balance", "j.journal"],
      );
      expect(status).toBe(1);
      expect(stderr).toContain(
        `The rule "${floorCase.rule}" cannot be set to "${below}", below its floor "${floorCase.floor}"`,
      );
    },
  );
});

// The cases balancing/implied-cost leaves to balancing/unbalanced, which keeps no floor: ledger
// 3.4.1 refuses each, so ledgerlib, with the rule loosened, reads nothing ledger reads otherwise.
const refusedUnbalanced = [
  ["one commodity", "    Assets:A  10 USD\n    Assets:B  -5 USD\n"],
  ["two commodities of the same sign", "    Assets:A  10 ACME\n    Assets:B  200 USD\n"],
  ["three commodities", "    Assets:A  10 ACME\n    Assets:B  -200 USD\n    Assets:C  -5 EUR\n"],
  ["two commodities beside a cost", "    Assets:A  10 ACME @ USD 20.00\n    Assets:B  -9 ACME\n"],
  ["a commodity, then an amount with none", "    Assets:A  2 ACME\n    Assets:B  -40\n"],
  ["dollars, then an amount with none", "    Assets:A  -200 USD\n    Assets:B  10\n"],
  [
    "a zero in dollars, then an amount with none",
    "    Assets:A  0 USD\n    Assets:B  10\n    Assets:C  -200 USD\n",
  ],
  ["dollars, then a bare zero", "    Assets:A  -200 USD\n    Assets:B  0\n    Assets:C  10\n"],
  [
    "a third commodity that cancels out",
    "    Assets:A  10 ACME\n    Assets:B  -200 USD\n    Assets:C  5 EUR\n    Assets:D  -5 EUR\n",
  ],
  [
    "a third commodity that cancels, and more of the first",
    "    Assets:A  10 ACME\n    Assets:B  -200 USD\n    Assets:C  5 EUR\n    Assets:D  -5 EUR\n    Assets:E  1 ACME\n",
  ],
  [
    "four commodities with a lot price",
    "    Assets:A  10 ACME {20 USD}\n    Assets:B  -200 USD\n    Assets:C  5 EUR\n    Assets:D  -10 GBP\n",
  ],
] as const;

describe.skipIf(detection.status === "absent")("the unbalanced transactions ledger refuses", () => {
  it.each(refusedUnbalanced)(
    "%s: ledger refuses it, and ledgerlib reports balancing/unbalanced",
    async (name, postings) => {
      const folder = folderWith(`unbalanced-${name.replaceAll(" ", "-")}`, {
        "j.journal": `2026-01-02 Mixed\n${postings}`,
      });
      const { status } = runProcess("ledger", ["-f", join(folder, "j.journal"), "bal"]);
      expect(status).not.toBe(0);
      const { stderr } = await cliRun(folder, ["balance", "j.journal"]);
      expect(stderr).toMatch(/: error: .*\[balancing\/unbalanced\]/u);
    },
  );
});

// Ledger 3.4.1 reads a periodic transaction off in two commodities, one each way, and records no
// price from it, so balancing/unbalanced, which keeps no floor, reports it, and loosened, ledgerlib
// reads the journal as ledger does.
describe.skipIf(detection.status === "absent")(
  "a periodic transaction off in two commodities",
  () => {
    it("ledger records no price from it, and ledgerlib reports balancing/unbalanced", async () => {
      const folder = folderWith("periodic-two-commodities", {
        "j.journal":
          "~ monthly\n    Expenses:Shares  10 ACME\n    Assets:Bank:Checking  -200 USD\n\n2026-01-02 Pay\n    Expenses:Food  10 USD\n    Assets:Bank:Checking\n",
      });
      const journal = join(folder, "j.journal");
      expect(runProcess("ledger", ["-f", journal, "bal"]).status).toBe(0);
      expect(runCommand("ledger", ["-f", journal, "prices"]).trim()).toBe("");
      const { stderr } = await cliRun(folder, ["balance", "j.journal"]);
      expect(stderr).toMatch(/: error: .*\[balancing\/unbalanced\]/u);
      expect(stderr).not.toContain("balancing/implied-cost");
      writeFileSync(
        join(folder, "config.ledgerlib"),
        "#ledgerlib rule balancing/unbalanced warning\n",
      );
      const loosened = await cliRun(folder, ["balance", "j.journal"]);
      expect(loosened.status).toBe(0);
      expect(loosened.stderr).toMatch(/: warning: .*\[balancing\/unbalanced\]/u);
    });
  },
);
