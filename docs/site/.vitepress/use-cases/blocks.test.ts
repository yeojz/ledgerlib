import { describe, expect, it } from "vitest";
import { readUseCaseBlocks } from "./blocks.ts";

const fence = "```";

describe("readUseCaseBlocks", () => {
  it("reads each run block's id, command and argv, and each journal block's file", () => {
    const page = [
      "# A",
      "",
      `${fence}ledgerlib-journal accounts.journal`,
      fence,
      "",
      `${fence}ledgerlib-run glance`,
      "ledgerlib balance --depth 1 accounts.journal",
      fence,
      "",
      `${fence}ledgerlib-run typo exits-1 first-line`,
      'ledgerlib budget -p "from 2024-01 to 2024-04" typo.journal ^Expenses',
      fence,
      "",
    ].join("\n");
    const { runs, journals } = readUseCaseBlocks(page);
    expect(journals).toEqual([{ file: "accounts.journal", line: 3 }]);
    expect(runs).toEqual([
      {
        id: "glance",
        command: "ledgerlib balance --depth 1 accounts.journal",
        argv: ["balance", "--depth", "1", "accounts.journal"],
        status: 0,
        firstLine: false,
        warns: false,
        line: 6,
      },
      {
        id: "typo",
        command: 'ledgerlib budget -p "from 2024-01 to 2024-04" typo.journal ^Expenses',
        argv: ["budget", "-p", "from 2024-01 to 2024-04", "typo.journal", "^Expenses"],
        status: 1,
        firstLine: true,
        warns: false,
        line: 10,
      },
    ]);
  });

  it("leaves other fences to the page", () => {
    expect(readUseCaseBlocks(`${fence}text\nledgerlib balance a.journal\n${fence}\n`)).toEqual({
      runs: [],
      journals: [],
    });
  });

  it("refuses an info string VitePress would read as a title, line highlights or line numbers", () => {
    for (const info of [
      "ledgerlib-run a {1}",
      "ledgerlib-run a [title]",
      "ledgerlib-run a:line-numbers",
      "ledgerlib-run a status=1",
    ]) {
      expect(() =>
        readUseCaseBlocks(`${fence}${info}\nledgerlib balance a.journal\n${fence}\n`),
      ).toThrow(/line 1 has an info string VitePress would read/);
    }
  });

  it("reads warns on a run written to succeed with warnings on stderr", () => {
    const { runs } = readUseCaseBlocks(
      `${fence}ledgerlib-run tags warns\nledgerlib balance tags.journal\n${fence}\n`,
    );
    expect(runs).toEqual([
      expect.objectContaining({ id: "tags", status: 0, firstLine: false, warns: true }),
    ]);
  });

  it.each(["exits-1 warns", "exits-2 warns", "warns exits-1", "warns exits-2"])(
    "refuses %s, a run written to fail, which may print to stderr already",
    (words) => {
      expect(() =>
        readUseCaseBlocks(
          `${fence}ledgerlib-run a ${words}\nledgerlib balance a.journal\n${fence}\n`,
        ),
      ).toThrow(/warns with exits-1 or exits-2/);
    },
  );

  it("refuses first-line on a run that is not written to fail", () => {
    expect(() =>
      readUseCaseBlocks(
        `${fence}ledgerlib-run a first-line\nledgerlib balance a.journal\n${fence}\n`,
      ),
    ).toThrow(/first-line without exits-1 or exits-2/);
    expect(
      readUseCaseBlocks(
        `${fence}ledgerlib-run a exits-2 first-line\nledgerlib balance a.journal\n${fence}\n`,
      ).runs[0]?.firstLine,
    ).toBe(true);
  });

  it("refuses a command that is not one ledgerlib line, or that a shell would change", () => {
    for (const command of [
      "balance a.journal",
      "ledgerlib balance a.journal\nledgerlib register a.journal",
      "ledgerlib balance a.journal | head",
      "ledgerlib balance $HOME/a.journal",
      "ledgerlib balance 'a.journal'",
      "ledgerlib balance a.journal > out.txt",
      "ledgerlib balance a.journal; rm a.journal",
      'ledgerlib balance "a.journal',
      "ledgerlib balance /books/a.journal",
      "ledgerlib balance ../a.journal",
    ]) {
      expect(() => readUseCaseBlocks(`${fence}ledgerlib-run a\n${command}\n${fence}\n`)).toThrow();
    }
  });

  it("refuses two run blocks with one id, an unknown word and a journal block without a file", () => {
    const twice = `${fence}ledgerlib-run a\nledgerlib balance a.journal\n${fence}\n`.repeat(2);
    expect(() => readUseCaseBlocks(twice)).toThrow(/"a"/);
    expect(() =>
      readUseCaseBlocks(`${fence}ledgerlib-run a quietly\nledgerlib balance a.journal\n${fence}\n`),
    ).toThrow(/quietly/);
    expect(() => readUseCaseBlocks(`${fence}ledgerlib-journal\n${fence}\n`)).toThrow(/line 1/);
    expect(() => readUseCaseBlocks(`${fence}ledgerlib-journal a.journal\nx\n${fence}\n`)).toThrow(
      /empty/,
    );
  });
});
