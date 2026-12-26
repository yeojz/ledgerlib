import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "../src/index.js";
import type { LineIssue } from "../src/index.js";
import { lineIssuesOf, requestIssuesOf } from "../src/diagnostics.js";

// Each case is a folder whose top part is main.journal, so a person can run ledger on it by hand.
const cases = join(import.meta.dirname, "fixtures/include");
const fixedClock = new Date(2025, 0, 2, 3, 4, 5);

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

/** Every file of a case folder by its path below the folder, names joined by `/`, as the memory store holds addresses. */
function layoutOf(folder: string, below = ""): Record<string, string> {
  const layout: Record<string, string> = {};
  for (const entry of readdirSync(join(folder, below), { withFileTypes: true })) {
    const place = below === "" ? entry.name : `${below}/${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(layout, layoutOf(folder, place));
    } else {
      layout[place] = readFileSync(join(folder, place), "utf8");
    }
  }
  return layout;
}

function orchestratorFor(name: string) {
  return createOrchestrator({
    store: createMemoryStore(layoutOf(join(cases, name))),
    config: builtinConfig,
    now: () => fixedClock,
  });
}

const main = { journals: [{ name: "main", address: "main.journal" }] } as const;

function ledger(name: string, args: readonly string[]): string {
  return runCommand("ledger", ["-f", join(cases, name, "main.journal"), ...args]);
}

/** Ledger's error output with the case folder left out of its paths, as our addresses are written. */
function ledgerFailure(name: string): string {
  const { status, stderr } = runProcess("ledger", ["-f", join(cases, name, "main.journal"), "bal"]);
  expect(status).not.toBe(0);
  return stderr.replaceAll(`${join(cases, name)}/`, "");
}

/** The include lines ledger names before the line it failed at, outermost first, as `address:line`. */
function ledgerChain(stderr: string): readonly string[] {
  return [...stderr.matchAll(/^In file included from "(.+)", line (\d+):$/gmu)].map(
    ([, address, line]) => `${address}:${line}`,
  );
}

function ourChain(diagnostic: LineIssue | undefined): readonly string[] {
  return (diagnostic?.includedFrom ?? [])
    .toReversed()
    .map(({ address, line }) => `${address}:${line}`);
}

const readCases = ["order", "wildcard", "nesting", "repeated", "carried-state"] as const;

describe.skipIf(detection.status === "absent")("a journal with parts, against ledger 3.4.1", () => {
  it.each(readCases)("%s: balance and register read as ledger reads them", async (name) => {
    const orchestrator = orchestratorFor(name);
    const balance = await orchestrator.balance(main);
    expect(requestIssuesOf(balance.diagnostics)).toEqual([]);
    expect(balance.output).toBe(ledger(name, ["bal"]));
    const register = await orchestrator.register(main);
    expect(register.output).toBe(ledger(name, ["reg", "-y", "%Y-%m-%d"]));
  });

  it("carried-state: a price set in a part values the holdings after it", async () => {
    const balance = await orchestratorFor("carried-state").balance({
      ...main,
      market: true,
      now: "2024-12-31",
    });
    expect(balance.output).toBe(ledger("carried-state", ["bal", "-V", "--now", "2024-12-31"]));
  });

  it("repeated: warns where ledger reads the part twice in silence", async () => {
    const response = await orchestratorFor("repeated").validate(main);
    expect(
      lineIssuesOf(response.diagnostics).map(
        ({ code, address, line }) => `${code} ${address}:${line}`,
      ),
    ).toEqual(["include/repeated main.journal:6"]);
  });

  it("error-in-part: names the part, its line and the include chain ledger names", async () => {
    const stderr = ledgerFailure("error-in-part");
    const [, address, firstLine] =
      /^While balancing transaction from "(.+)", lines (\d+)-\d+:$/mu.exec(stderr) ?? [];
    const response = await orchestratorFor("error-in-part").validate(main);
    const [diagnostic] = lineIssuesOf(response.diagnostics);
    expect(response.diagnostics).toHaveLength(1);
    expect(diagnostic).toMatchObject({
      code: "balancing/unbalanced",
      address,
      line: Number(firstLine),
    });
    expect(ourChain(diagnostic)).toEqual(ledgerChain(stderr));
    expect(ledgerChain(stderr)).toEqual(["main.journal:5", "parts/a.journal:2"]);
  });

  it.each([
    ["missing", "include/missing"],
    ["wildcard-nothing", "include/missing"],
    ["folder", "include/not-allowed"],
  ])("%s: refused at the include line ledger stops at", async (name, code) => {
    const stderr = ledgerFailure(name);
    expect(stderr).toContain("File to include was not found");
    const [, address, line] = /^While parsing file "(.+)", line (\d+):$/mu.exec(stderr) ?? [];
    const response = await orchestratorFor(name).validate(main);
    expect(
      lineIssuesOf(response.diagnostics).map((each) => `${each.code} ${each.address}:${each.line}`),
    ).toEqual([`${code} ${address}:${line}`]);
  });

  it("standard-input: ledger follows an include line in text on standard input, and ledgerlib refuses it", async () => {
    const folder = join(cases, "standard-input");
    const text = readFileSync(join(folder, "main.journal"), "utf8");
    const followed = spawnSync("ledger", ["-f", "-", "bal"], {
      cwd: folder,
      input: text,
      encoding: "utf8",
    });
    expect(followed.status).toBe(0);
    expect(followed.stdout).toContain("Expenses:Food");
    const response = await orchestratorFor("standard-input").validate({
      journals: [{ name: "main", source: text }],
    });
    expect(lineIssuesOf(response.diagnostics).map(({ code, line }) => `${code}:${line}`)).toEqual([
      "include/not-allowed:5",
    ]);
  });
});
