import { describe, expect, it } from "vitest";
import { obstaclesOf, pastedPairs, shownJournals, type PastedPair } from "./migration.ts";

const page = [
  "# A page",
  "",
  "::: details Full journal: `home.journal`",
  "",
  "```text",
  "2024-01-02 Employer",
  "    Assets:Bank:Checking  1,000.00 USD",
  "    Income:Salary",
  "```",
  "",
  ":::",
  "",
  "```sh",
  "ledgerlib balance home.journal",
  "```",
  "",
  "```text",
  "1,000.00 USD  Assets:Bank:Checking",
  "```",
  "",
  "Full journal: `broken.journal`",
  "",
  "```text",
  "2024-01-02 Employer",
  "```",
  "",
  "```sh",
  "ledgerlib balance broken.journal",
  "ledgerlib register broken.journal",
  "```",
  "",
  "Some prose.",
  "",
  "```sh",
  "ledgerlib print <file>",
  "```",
  "",
].join("\n");

/** A pasted pair of one command with an output block after it. */
function pairOf(command: string): PastedPair {
  return { line: 1, command, commands: 1, output: "x\n", outputLine: 3 };
}

describe("shownJournals", () => {
  it("reads each journal a page shows whole, in a details block or after a plain line", () => {
    expect(shownJournals(page)).toEqual([
      {
        file: "home.journal",
        line: 5,
        text: "2024-01-02 Employer\n    Assets:Bank:Checking  1,000.00 USD\n    Income:Salary\n",
      },
      { file: "broken.journal", line: 23, text: "2024-01-02 Employer\n" },
    ]);
  });

  it("does not take a code block that follows other prose for a journal", () => {
    expect(shownJournals("The file `a.journal` is long.\n\n```text\nx\n```\n")).toEqual([]);
  });
});

describe("pastedPairs", () => {
  it("pairs each command with the code block that follows its own, in page order", () => {
    expect(pastedPairs(page)).toEqual([
      {
        line: 14,
        command: "ledgerlib balance home.journal",
        commands: 1,
        output: "1,000.00 USD  Assets:Bank:Checking\n",
        outputLine: 17,
      },
      {
        line: 28,
        command: "ledgerlib balance broken.journal",
        commands: 2,
        output: undefined,
        outputLine: undefined,
      },
      {
        line: 29,
        command: "ledgerlib register broken.journal",
        commands: 2,
        output: undefined,
        outputLine: undefined,
      },
      {
        line: 35,
        command: "ledgerlib print <file>",
        commands: 1,
        output: undefined,
        outputLine: undefined,
      },
    ]);
  });

  it("leaves a shell block with no ledgerlib command alone", () => {
    expect(pastedPairs("```sh\ngit clone https://example.com/repo.git\n```\n")).toEqual([]);
  });
});

describe("obstaclesOf", () => {
  const journals = shownJournals(page);

  it("finds none for a command on a journal the page shows, with its output after it", () => {
    expect(obstaclesOf(pastedPairs(page)[0]!, journals)).toEqual([]);
  });

  it("names every reason a pair cannot become a run block as it stands", () => {
    expect(obstaclesOf(pastedPairs(page)[1]!, journals)).toEqual([
      "its block holds 2 commands; a run block holds one",
      "no output block follows it",
    ]);
    expect(obstaclesOf(pastedPairs(page)[3]!, journals)).toEqual([
      "it is not one command of plain words with paths inside its folder",
      "no output block follows it",
    ]);
  });

  it("names a journal the page does not show, a clock read and a path outside the folder", () => {
    expect(obstaclesOf(pairOf("ledgerlib balance away.journal"), journals)).toEqual([
      "it reads away.journal, which the page does not show whole",
    ]);
    expect(obstaclesOf(pairOf("ledgerlib balance -V home.journal"), journals)).toEqual([
      "it reads today's date; it needs --now",
    ]);
    expect(obstaclesOf(pairOf("ledgerlib instruments home.journal"), journals)).toEqual([
      "it reads today's date; it needs --now",
    ]);
    expect(
      obstaclesOf(
        pairOf("ledgerlib balance --config ../config.ledgerlib ../home.journal"),
        journals,
      ),
    ).toEqual(["it is not one command of plain words with paths inside its folder"]);
    expect(obstaclesOf(pairOf("ledgerlib uuid home.journal > out.journal"), journals)).toEqual([
      "it is not one command of plain words with paths inside its folder",
    ]);
  });
});
