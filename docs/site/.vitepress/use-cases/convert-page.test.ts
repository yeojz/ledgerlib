import { describe, expect, it } from "vitest";
import { convertPage } from "./convert-page.ts";

const fence = "```";
const page = [
  "# A page",
  "",
  "Full journal: `home.journal`",
  "",
  `${fence}text`,
  "2024-01-02 Employer",
  "    Assets:Bank:Checking  1,000.00 USD",
  "    Income:Salary",
  fence,
  "",
  `${fence}sh`,
  "ledgerlib balance home.journal",
  fence,
  "",
  `${fence}text`,
  "1,000.00 USD  Assets:Bank:Checking",
  fence,
  "",
  "A warning first:",
  "",
  `${fence}sh`,
  "ledgerlib register home.journal",
  fence,
  "",
  `${fence}text`,
  "home.journal:1:1: warning: careful",
  "a row",
  fence,
  "",
  `${fence}sh`,
  "ledgerlib format home.journal",
  fence,
  "",
  "The output is the journal itself.",
  "",
].join("\n");

const runs = new Map([
  [12, { status: 0, stdout: "1,000.00 USD  Assets:Bank:Checking\n", stderr: "" }],
  [22, { status: 0, stdout: "a row\n", stderr: "home.journal:1:1: warning: careful\n" }],
]);

describe("convertPage", () => {
  it("turns each pasted pair into a run block and each shown journal into a journal block", () => {
    expect(convertPage(page, runs)).toBe(
      [
        "# A page",
        "",
        "Full journal: `home.journal`",
        "",
        `${fence}ledgerlib-journal home.journal`,
        "",
        fence,
        "",
        `${fence}ledgerlib-run balance-home`,
        "ledgerlib balance home.journal",
        fence,
        "",
        "A warning first:",
        "",
        `${fence}ledgerlib-run register-home warns`,
        "ledgerlib register home.journal",
        fence,
        "",
        `${fence}sh`,
        "ledgerlib format home.journal",
        fence,
        "",
        "The output is the journal itself.",
        "",
      ].join("\n"),
    );
  });

  it("writes the exit status of a run that fails, and gives two runs of one command their own ids", () => {
    const failing = [
      "Full journal: `a.journal`",
      "",
      `${fence}text`,
      "2024-01-02 Employer",
      fence,
      "",
      `${fence}sh`,
      "ledgerlib balance a.journal",
      fence,
      "",
      `${fence}text`,
      "a.journal:1:1: error: off",
      fence,
      "",
      `${fence}sh`,
      "ledgerlib balance a.journal",
      fence,
      "",
      `${fence}text`,
      "a.journal:1:1: error: off",
      fence,
      "",
    ].join("\n");
    const run = { status: 1, stdout: "", stderr: "a.journal:1:1: error: off\n" };
    expect(
      convertPage(
        failing,
        new Map([
          [8, run],
          [16, run],
        ]),
      ),
    ).toBe(
      [
        "Full journal: `a.journal`",
        "",
        `${fence}ledgerlib-journal a.journal`,
        "",
        fence,
        "",
        `${fence}ledgerlib-run balance-a exits-1`,
        "ledgerlib balance a.journal",
        fence,
        "",
        `${fence}ledgerlib-run balance-a-2 exits-1`,
        "ledgerlib balance a.journal",
        fence,
        "",
      ].join("\n"),
    );
  });

  it("leaves a pair it cannot convert as the page writes it, output and all", () => {
    const unshown = [
      `${fence}sh`,
      "ledgerlib balance away.journal",
      fence,
      "",
      `${fence}text`,
      "1,000.00 USD  Assets:Bank:Checking",
      fence,
      "",
    ].join("\n");
    expect(convertPage(unshown, new Map())).toBe(unshown);
  });

  it("refuses the page when a fresh run differs from the output it pastes, naming the line", () => {
    const stale = new Map(runs).set(12, { status: 0, stdout: "990.00 USD\n", stderr: "" });
    expect(() => convertPage(page, stale)).toThrow(
      /line 12: ledgerlib balance home\.journal prints something other than the page pastes/,
    );
  });

  it("refuses the page when a run warns and the page pastes only its output", () => {
    const warned = new Map(runs).set(12, {
      status: 0,
      stdout: "1,000.00 USD  Assets:Bank:Checking\n",
      stderr: "home.journal:1:1: warning: careful\n",
    });
    expect(() => convertPage(page, warned)).toThrow(
      /line 12: ledgerlib balance home\.journal prints something other than the page pastes/,
    );
  });

  it("refuses the page when a run differs from what it pastes by a trailing blank line only", () => {
    const blank = new Map(runs).set(12, {
      status: 0,
      stdout: "1,000.00 USD  Assets:Bank:Checking\n\n",
      stderr: "",
    });
    expect(() => convertPage(page, blank)).toThrow(
      /line 12: ledgerlib balance home\.journal prints something other than the page pastes/,
    );
  });

  it("refuses the page when a pair it can convert has no run", () => {
    expect(() => convertPage(page, new Map([[12, runs.get(12)!]]))).toThrow(
      /line 22: ledgerlib register home\.journal has no run/,
    );
  });
});
