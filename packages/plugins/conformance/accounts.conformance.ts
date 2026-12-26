import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHost, locate, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import { accountsPlugin, commoditiesPlugin } from "../src/index.js";

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

const pluginFixtures = join(import.meta.dirname, "fixtures");
const accountFixtures = join(pluginFixtures, "accounts");

type UndeclaredUse = { readonly account: string; readonly line: number };

// Each fixture declares its commodity and every other account, so ledger's --strict and --pedantic speak only of the account under test.
const undeclaredAccountCases: readonly (readonly [string, readonly UndeclaredUse[]])[] = [
  ["declared.journal", []],
  ["undeclared.journal", [{ account: "Expenses:Food", line: 5 }]],
  ["declared-after-use.journal", [{ account: "Expenses:Food", line: 5 }]],
  ["declared-between-uses.journal", [{ account: "Expenses:Food", line: 5 }]],
  ["parent-declared.journal", [{ account: "Assets:Bank:Checking", line: 7 }]],
];

const accountsHost = createHost({
  plugins: [commoditiesPlugin, accountsPlugin],
  rules: { "accounts/undeclared-account": "error" },
});

async function ledgerlibUndeclaredAccounts(source: string): Promise<readonly UndeclaredUse[]> {
  const result = await accountsHost.run(journalSetOf(parse(source)));
  return result.diagnostics
    .filter((found) => found.code === "accounts/undeclared-account")
    .map((found) => ({
      account: /^The account "([^"]+)"/.exec(found.message)?.[1] ?? found.message,
      line: locate(source, found.span.start).line,
    }));
}

function ledgerUndeclaredAccounts(stderr: string): readonly UndeclaredUse[] {
  return [...stderr.matchAll(/line (\d+): Unknown account '([^']+)'/g)].map((match) => ({
    account: match[2] ?? match[0],
    line: Number(match[1]),
  }));
}

describe.skipIf(detection.status === "absent")("undeclared accounts against ledger", () => {
  it.each(undeclaredAccountCases)("reads %s with no flags", (name) => {
    const plain = runProcess("ledger", ["-f", join(accountFixtures, name), "bal"]);
    expect(plain.status).toBe(0);
    expect(plain.stderr).toBe("");
  });

  it.each(undeclaredAccountCases)(
    "reports the first use ledger --strict warns about in %s",
    async (name, expected) => {
      const path = join(accountFixtures, name);
      const strict = runProcess("ledger", ["--strict", "-f", path, "bal"]);
      expect(strict.status).toBe(0);
      expect(ledgerUndeclaredAccounts(strict.stderr)).toEqual(expected);
      expect(await ledgerlibUndeclaredAccounts(readFileSync(path, "utf8"))).toEqual(expected);
    },
  );

  it.each(undeclaredAccountCases)(
    "refuses %s under --pedantic only when an account is undeclared",
    (name, expected) => {
      const pedantic = runProcess("ledger", [
        "--pedantic",
        "-f",
        join(accountFixtures, name),
        "bal",
      ]);
      expect(pedantic.status === 0).toBe(expected.length === 0);
    },
  );
});

// Each fixture writes a name that only the declaration's line turns into the declared one.
const renamingLineCases = [
  [
    "accounts/account-alias.journal",
    "accounts",
    "Assets:Bank:Checking\nExpenses:Food\n",
    "accounts/account-alias",
  ],
  [
    "accounts/account-payee.journal",
    "accounts",
    "Assets:Bank:Checking\nExpenses:Food\n",
    "accounts/account-payee",
  ],
  ["commodities/commodity-alias.journal", "commodities", "USD\n", "commodities/commodity-alias"],
] as const;

describe.skipIf(detection.status === "absent")(
  "renaming lines under declarations against ledger",
  () => {
    it.each(renamingLineCases)(
      "ledger renames by the line in %s, listing its %s as declared, and ledgerlib refuses it",
      async (name, command, listed, code) => {
        const path = join(pluginFixtures, name);
        expect(runCommand("ledger", ["-f", path, command])).toBe(listed);
        const result = await accountsHost.run(journalSetOf(parse(readFileSync(path, "utf8"))));
        expect(
          result.diagnostics.filter((found) => found.code === code).map((found) => found.severity),
        ).toEqual(["error"]);
      },
    );
  },
);

// Prices alone value 10 ACME at 200 USD; each fixture's value line makes ledger say 50 USD.
const valueLineCases = [
  ["accounts/account-value.journal", "accounts/account-value"],
  ["commodities/commodity-value.journal", "commodities/commodity-value"],
] as const;

describe.skipIf(detection.status === "absent")(
  "value lines under declarations against ledger",
  () => {
    it.each(valueLineCases)(
      "ledger values %s by its value line under -V and -X, and ledgerlib refuses it",
      async (name, code) => {
        const path = join(pluginFixtures, name);
        for (const valuation of [["-V"], ["-X", "USD"]]) {
          expect(
            runCommand("ledger", [
              "-f",
              path,
              "bal",
              ...valuation,
              "--now",
              "2026-02-01",
              "Assets",
            ]),
          ).toBe("              50 USD  Assets:Brokerage\n");
        }
        const result = await accountsHost.run(journalSetOf(parse(readFileSync(path, "utf8"))));
        expect(
          result.diagnostics.filter((found) => found.code === code).map((found) => found.severity),
        ).toEqual(["error"]);
      },
    );
  },
);

describe.skipIf(detection.status === "absent")(
  "a default line under a commodity against ledger",
  () => {
    it("ledger leaves the commodity unconverted under -V, and ledgerlib refuses the line", async () => {
      const path = join(pluginFixtures, "commodities/commodity-default.journal");
      const valued = ["-f", path, "bal", "--now", "2026-02-01", "Assets"];
      expect(runCommand("ledger", [...valued, "-V"])).toBe(
        "             10 ACME  Assets:Brokerage\n",
      );
      expect(runCommand("ledger", [...valued, "-X", "USD"])).toBe(
        "              USD200  Assets:Brokerage\n",
      );
      const result = await accountsHost.run(journalSetOf(parse(readFileSync(path, "utf8"))));
      expect(
        result.diagnostics
          .filter((found) => found.code === "commodities/commodity-default")
          .map((found) => found.severity),
      ).toEqual(["error"]);
    });
  },
);

describe.skipIf(detection.status === "absent")(
  "a --decimal-comma line below a commodity's format line against ledger",
  () => {
    it("ledger reads the format above the line with a full stop, and the parser refuses the line as late", async () => {
      const path = join(pluginFixtures, "commodities/decimal-comma-after-format.journal");
      expect(runCommand("ledger", ["-f", path, "bal", "Assets"])).toBe(
        "        1000,000 EUR  Assets:Bank:Checking\n",
      );
      expect(
        parse(readFileSync(path, "utf8")).diagnostics.map(({ code, severity }) => [code, severity]),
      ).toEqual([["syntax/number-format-late", "error"]]);
    });
  },
);
