import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { detectLedger, runCommand, runProcess } from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountsPlugin,
  balancingPlugin,
  commoditiesPlugin,
  lotsKey,
  lotsPlugin,
} from "../src/index.js";
import { addRationals } from "../src/rational/rational.js";
import type { Rational } from "../src/rational/rational.js";
import { compareGains } from "./compare-gains.js";
import type { GainsByCommodity } from "./compare-gains.js";
import { readLedgerBalances } from "./ledger-balance.js";

const gainsDirectory = join(import.meta.dirname, "fixtures/gains");
const gainsAccount = "Income:Gains";
const bookingTagLine = /^[ \t]+; booking:.*\n/gm;

const detection = detectLedger(runCommand);
const fixtureNames = readdirSync(gainsDirectory)
  .filter((name) => name.endsWith(".journal"))
  .toSorted();

const host = createHost({
  plugins: [commoditiesPlugin, accountsPlugin, balancingPlugin, lotsPlugin],
});

async function ourGains(path: string): Promise<GainsByCommodity> {
  const parsed = parse(readFileSync(path, "utf8"));
  const { diagnostics } = parsed;
  const result = await host.run(journalSetOf(parsed));
  expect([...diagnostics, ...result.diagnostics]).toEqual([]);
  const gains = new Map<string, Rational>();
  for (const disposal of result.use(lotsKey).disposals()) {
    if (disposal.gain !== undefined) {
      const { commodity, quantity } = disposal.gain;
      gains.set(
        commodity,
        addRationals(gains.get(commodity) ?? { numerator: 0n, denominator: 1n }, quantity),
      );
    }
  }
  return gains;
}

function ledgerGainsBalance(path: string) {
  const balance = readLedgerBalances(runCommand, path).find(
    (candidate) => candidate.account === gainsAccount,
  );
  if (balance === undefined) {
    throw new Error(`ledger shows no ${gainsAccount} account in ${path}`);
  }
  return balance.amounts;
}

function withoutBookingTag(source: string): string {
  return source.replace(bookingTagLine, "");
}

const usd = (quantity: bigint, scale: number) => ({ commodity: "USD", quantity, scale });
const gain = (numerator: bigint, denominator = 1n) => ({ numerator, denominator });

describe("compareGains", () => {
  it("accepts a gain that is the negated balance of the gains account", () => {
    expect(compareGains(new Map([["USD", gain(4500n, 100n)]]), [usd(-4500n, 2)])).toEqual([]);
  });

  it("accepts a fractional gain that equals the balance exactly", () => {
    expect(compareGains(new Map([["USD", gain(1n, 4n)]]), [usd(-25n, 2)])).toEqual([]);
  });

  it("reports a gain of the wrong size", () => {
    expect(compareGains(new Map([["USD", gain(40n)]]), [usd(-4500n, 2)])).toEqual([
      '"USD": gain 40/1, ledger balance -4500e-2 (negated)',
    ]);
  });

  it("reports a balance of the wrong sign", () => {
    expect(compareGains(new Map([["USD", gain(45n)]]), [usd(4500n, 2)])).toEqual([
      '"USD": gain 45/1, ledger balance 4500e-2 (negated)',
    ]);
  });

  it("reports a gain ledger does not show", () => {
    expect(compareGains(new Map([["USD", gain(45n)]]), [])).toEqual([
      '"USD": gain 45/1, ledger has none',
    ]);
  });

  it("reports a balance in a commodity with no gain", () => {
    expect(compareGains(new Map(), [usd(-4500n, 2)])).toEqual([
      '"USD": no gain, ledger balance -4500e-2 (negated)',
    ]);
  });

  it("treats a gain of zero as no balance", () => {
    expect(compareGains(new Map([["USD", gain(0n)]]), [])).toEqual([]);
  });
});

describe("gains fixtures", () => {
  it("are found", () => {
    expect(fixtureNames.length).toBeGreaterThan(0);
  });
});

describe.skipIf(detection.status === "absent")("realised gains against ledger", () => {
  it.each(fixtureNames)("sums to the negated balance of %s's gains account", async (name) => {
    const path = join(gainsDirectory, name);
    const gains = await ourGains(path);
    expect(gains.size).toBeGreaterThan(0);
    expect(compareGains(gains, ledgerGainsBalance(path))).toEqual([]);
  });

  it.each(fixtureNames)(
    "gives ledger the same csv for %s with and without the booking tag",
    (name) => {
      const source = readFileSync(join(gainsDirectory, name), "utf8");
      expect(source).toMatch(bookingTagLine);
      const directory = mkdtempSync(join(tmpdir(), "ledgerlib-gains-"));
      try {
        const untagged = join(directory, "untagged.journal");
        writeFileSync(untagged, withoutBookingTag(source));
        expect(runCommand("ledger", ["-f", untagged, "csv"])).toBe(
          runCommand("ledger", ["-f", join(gainsDirectory, name), "csv"]),
        );
      } finally {
        rmSync(directory, { recursive: true });
      }
    },
  );

  it.each(fixtureNames)("passes ledger --pedantic for %s", (name) => {
    const { status, stderr } = runProcess("ledger", [
      "--pedantic",
      "-f",
      join(gainsDirectory, name),
      "print",
    ]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  });
});
