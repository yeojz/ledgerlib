import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import type { CommandRunner } from "../../core/conformance/ledger-runner.js";
import { ledgerDecimalMarkOf } from "../../core/conformance/ledger-csv.js";
import {
  parseLedgerRegister,
  readLedgerRegister,
  readLedgerRegisterText,
} from "./ledger-register.js";

const acceptedDirectory = join(import.meta.dirname, "../../core/fixtures/accepted");

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(acceptedDirectory).filter((name) => name.endsWith(".journal"));

warnLedgerAbsent(detection, "register");

const listing =
  '"2024-02-01","Opening","Assets:Bank:Checking:Main","USD","1000.00"\n' +
  '"2024-02-01","Opening","Equity:Opening","USD","-1000.00"\n' +
  '"2024-02-04","Buy shares","Assets:Brokerage:Shares","ACME","10"\n' +
  '"2024-02-04","Buy shares","Equity:Opening","ACME","-10"\n';

const usdRun = {
  commodity: "USD",
  output:
    '"2024-02-01","Opening","Assets:Bank:Checking:Main","1000.00","USD 1000.00"\n' +
    '"2024-02-01","Opening","Equity:Opening","-1000.00","0"\n',
};

const acmeRun = {
  commodity: "ACME",
  output:
    '"2024-02-04","Buy shares","Assets:Brokerage:Shares","10","10 ACME"\n' +
    '"2024-02-04","Buy shares","Equity:Opening","-10","0"\n',
};

describe("parseLedgerRegister", () => {
  it("drops a total that is zero", () => {
    const rows = parseLedgerRegister(listing, [usdRun, acmeRun]);
    expect(rows.map((row) => row.totals)).toEqual([
      [{ commodity: "USD", quantity: 1000n, scale: 0 }],
      [],
      [{ commodity: "ACME", quantity: 10n, scale: 0 }],
      [],
    ]);
  });

  it("carries the latest total of every commodity forward to later rows", () => {
    const mixed =
      '"2024-02-01","Mixed","Assets:Cash","USD","5"\n' +
      '"2024-02-02","Mixed","Assets:Cash","EUR","7"\n' +
      '"2024-02-03","Mixed","Assets:Cash","USD","2"\n';
    const rows = parseLedgerRegister(mixed, [
      {
        commodity: "EUR",
        output: '"2024-02-02","Mixed","Assets:Cash","7","EUR 7"\n',
      },
      {
        commodity: "USD",
        output:
          '"2024-02-01","Mixed","Assets:Cash","5","USD 5"\n' +
          '"2024-02-03","Mixed","Assets:Cash","2","USD 7"\n',
      },
    ]);
    expect(rows.map((row) => row.totals)).toEqual([
      [{ commodity: "USD", quantity: 5n, scale: 0 }],
      [
        { commodity: "USD", quantity: 5n, scale: 0 },
        { commodity: "EUR", quantity: 7n, scale: 0 },
      ],
      [
        { commodity: "USD", quantity: 7n, scale: 0 },
        { commodity: "EUR", quantity: 7n, scale: 0 },
      ],
    ]);
  });

  it("sums a total that ledger prints as one line per lot", () => {
    const [row] = parseLedgerRegister(
      '"2024-02-04","Buy shares","Assets:Brokerage","ACME","10"\n',
      [
        {
          commodity: "ACME",
          output:
            '"2024-02-04","Buy shares","Assets:Brokerage","10","25 ACME\n10 ACME {=USD 22.00}\n10 ACME {=USD 23.00}"\n',
        },
      ],
    );
    expect(row?.totals).toEqual([{ commodity: "ACME", quantity: 45n, scale: 0 }]);
  });

  it("reads date, payee, full account and amount", () => {
    const [first] = parseLedgerRegister(listing, [usdRun, acmeRun]);
    expect(first).toEqual({
      date: "2024-02-01",
      payee: "Opening",
      account: "Assets:Bank:Checking:Main",
      amount: { commodity: "USD", quantity: 100000n, scale: 2 },
      totals: [{ commodity: "USD", quantity: 1000n, scale: 0 }],
    });
  });

  it("keeps rows in the order ledger lists them, across commodities", () => {
    const mixed =
      '"2024-02-01","Mixed","Assets:Cash","USD","5"\n' +
      '"2024-02-01","Mixed","Assets:Cash","EUR","7"\n';
    const rows = parseLedgerRegister(mixed, [
      { commodity: "EUR", output: '"2024-02-01","Mixed","Assets:Cash","7","EUR 7"\n' },
      { commodity: "USD", output: '"2024-02-01","Mixed","Assets:Cash","5","USD 5"\n' },
    ]);
    expect(rows.map((row) => row.amount.commodity)).toEqual(["USD", "EUR"]);
  });

  it("reads a payee and an account with commas and quotes", () => {
    const quoted = '"2024-05-01","Say ""hi"", ok","Expenses:Gifts","EUR","10"\n';
    const [row] = parseLedgerRegister(quoted, [
      {
        commodity: "EUR",
        output: '"2024-05-01","Say ""hi"", ok","Expenses:Gifts","10","EUR 10"\n',
      },
    ]);
    expect(row?.payee).toBe('Say "hi", ok');
  });

  it("returns no rows for an empty register", () => {
    expect(parseLedgerRegister("", [])).toEqual([]);
  });

  it("rejects a commodity run that lacks a row the register has", () => {
    expect(() =>
      parseLedgerRegister(listing, [
        usdRun,
        {
          commodity: "ACME",
          output: '"2024-02-04","Buy shares","Assets:Brokerage:Shares","10","10 ACME"\n',
        },
      ]),
    ).toThrow('ledger lists no row 2 for "ACME", expected 2024-02-04 "Equity:Opening" -10e-0');
  });

  it("rejects a commodity run with a row the register does not have", () => {
    expect(() =>
      parseLedgerRegister(listing, [
        usdRun,
        {
          commodity: "ACME",
          output: acmeRun.output + '"2024-02-05","Buy shares","Assets:Cash","1","1 ACME"\n',
        },
      ]),
    ).toThrow(
      'ledger lists row 3 for "ACME", 2024-02-05 "Assets:Cash" 1e-0, which the register does not have',
    );
  });

  it("rejects a commodity run whose row is another posting", () => {
    expect(() =>
      parseLedgerRegister(listing, [
        usdRun,
        {
          commodity: "ACME",
          output:
            '"2024-02-04","Buy shares","Equity:Opening","-10","0"\n' +
            '"2024-02-04","Buy shares","Assets:Brokerage:Shares","10","10 ACME"\n',
        },
      ]),
    ).toThrow(
      'row 1 of "ACME" is 2024-02-04 "Equity:Opening" -10e-0, expected 2024-02-04 "Assets:Brokerage:Shares" 10e-0',
    );
  });

  it("rejects a row in a commodity no run covers", () => {
    expect(() => parseLedgerRegister(listing, [usdRun])).toThrow(
      'no running total for row 3, 2024-02-04 "Assets:Brokerage:Shares" 10e-0, in commodity "ACME"',
    );
  });

  it("rejects a listing row with the wrong number of columns", () => {
    expect(() => parseLedgerRegister('"2024-02-01","Opening"\n', [])).toThrow(
      "register row 1 has 2 columns, expected 5",
    );
  });

  it("rejects a quantity that is not a plain decimal", () => {
    expect(() =>
      parseLedgerRegister('"2024-02-01","Opening","Assets:Cash","USD","1,000"\n', []),
    ).toThrow('not a plain decimal: "1,000"');
  });
});

function recording(commodities: string, calls: (readonly string[])[]): CommandRunner {
  return (_command, args) => {
    calls.push(args);
    return args.includes("commodities") ? commodities : "";
  };
}

describe("readLedgerRegister", () => {
  it("restricts each run to one commodity and passes the patterns to every run", () => {
    const calls: (readonly string[])[] = [];
    expect(readLedgerRegister(recording("EUR\nUSD\n", calls), "example.journal", ["Cash"])).toEqual(
      [],
    );
    const registerCalls = calls.filter((args) => args.includes("reg"));
    expect(registerCalls.map((args) => args.at(-1))).toEqual(["Cash", "Cash", "Cash"]);
    expect(
      registerCalls.flatMap((args) =>
        args.includes("--limit") ? [args[args.indexOf("--limit") + 1]] : [],
      ),
    ).toEqual(["commodity=~/^EUR( |$)/", "commodity=~/^USD( |$)/"]);
  });

  it.each(['"M&M"', '"ACME 2"'])("names the quoted commodity %s in its error", (listed) => {
    expect(() =>
      readLedgerRegister(recording(`${listed}\nUSD\n`, []), "example.journal", []),
    ).toThrow(`${listed}: quoted commodities are outside the supported grammar`);
  });

  it("keeps the commodity of amounts that have none", () => {
    const calls: (readonly string[])[] = [];
    readLedgerRegister(recording("\nUSD\n", calls), "example.journal", []);
    expect(
      calls.flatMap((args) =>
        args.includes("--limit") ? [args[args.indexOf("--limit") + 1]] : [],
      ),
    ).toEqual(['commodity==""', "commodity=~/^USD( |$)/"]);
  });
});

describe.skipIf(detection.status === "absent")("ledger register reading", () => {
  it.each(fixtureNames)("reads the register of %s", (name) => {
    const path = join(acceptedDirectory, name);
    const decimalMark = ledgerDecimalMarkOf(readFileSync(path, "utf8"));
    expect(readLedgerRegister(runCommand, path, [], decimalMark).length).toBeGreaterThan(0);
    expect(readLedgerRegisterText(runCommand, path, [])).toEqual(expect.any(String));
  });

  it("reads rows and per-commodity totals of the balance tree fixture", () => {
    const rows = readLedgerRegister(
      runCommand,
      join(acceptedDirectory, "22-balance-tree.journal"),
      ["Cash"],
    );
    expect(rows.map((row) => [row.account, row.amount.commodity])).toEqual([
      ["Assets:Cash", "USD"],
      ["Assets:Cash:Wallet", "USD"],
      ["Assets:Brokerage:Cash", "EUR"],
    ]);
    expect(rows.map((row) => row.totals)).toEqual([
      [{ commodity: "USD", quantity: 20n, scale: 0 }],
      [{ commodity: "USD", quantity: 25n, scale: 0 }],
      [
        { commodity: "USD", quantity: 25n, scale: 0 },
        { commodity: "EUR", quantity: 100n, scale: 0 },
      ],
    ]);
  });
});
