import { describe, expect, it } from "vitest";
import { readUseCaseSource } from "./source.ts";

const fence = "```";
const run = (id: string, command: string, words = ""): string =>
  `${fence}ledgerlib-run ${id}${words === "" ? "" : ` ${words}`}\n${command}\n${fence}\n`;

const source = [
  "---",
  "title: Everyday ledger",
  "summary: One journal for a household.",
  "covered: Fully",
  "---",
  "",
  "## The journal",
  "",
  "### accounts.journal",
  "",
  "Every account is declared.",
  "",
  `${fence}ledgerlib-journal accounts.journal`,
  "",
  fence,
  "",
  "## Questions",
  "",
  "### At a glance",
  "",
  "What does each account hold? The total is `0`.",
  "",
  run("glance", "ledgerlib balance accounts.journal"),
  "## Troubleshooting",
  "",
  "### A typo",
  "",
  "What happens to a typo?",
  "",
  run("typo", "ledgerlib balance typo.journal", "exits-1 first-line"),
  "## What this journal cannot answer",
  "",
  "- A balance check on a date.",
  "- Spending by tag.",
  "",
  "## Differences from ledger",
  "",
  "| Case | ledger | ledgerlib |",
  "| --- | --- | --- |",
  "| [Dates](../reference/compatibility.md#dates) | Reads it | Refuses it |",
  "",
].join("\n");

const titled = (title: string): string =>
  readUseCaseSource(source.replace("title: Everyday ledger", `title: ${title}`)).title;

describe("readUseCaseSource", () => {
  it("reads the frontmatter, the captioned journals and questions, the limits and the differences", () => {
    const read = readUseCaseSource(source);
    expect(read.title).toBe("Everyday ledger");
    expect(read.summary).toBe("One journal for a household.");
    expect(read.covered).toBe("Fully");
    expect(read.journals).toEqual([
      {
        file: "accounts.journal",
        heading: "accounts.journal",
        caption: "Every account is declared.",
      },
    ]);
    expect(
      read.questions.map((question) => [
        question.section,
        question.heading,
        question.caption,
        question.run.id,
        question.run.status,
      ]),
    ).toEqual([
      ["Questions", "At a glance", "What does each account hold? The total is `0`.", "glance", 0],
      ["Troubleshooting", "A typo", "What happens to a typo?", "typo", 1],
    ]);
    expect(read.limits).toEqual(["A balance check on a date.", "Spending by tag."]);
    expect(read.differences).toEqual([
      ["[Dates](../reference/compatibility.md#dates)", "Reads it", "Refuses it"],
    ]);
  });

  it("refuses frontmatter without a title, a summary or a Covered of Fully or Partly", () => {
    expect(() => readUseCaseSource(source.replace("title: Everyday ledger\n", ""))).toThrow(
      /title/,
    );
    expect(() =>
      readUseCaseSource(source.replace("summary: One journal for a household.\n", "")),
    ).toThrow(/summary/);
    expect(() => readUseCaseSource(source.replace("covered: Fully", "covered: Mostly"))).toThrow(
      /Fully or Partly/,
    );
    expect(() => readUseCaseSource(source.replace("---\ntitle", "title"))).toThrow(
      /starts with frontmatter/,
    );
  });

  it("refuses a block without a heading and a caption right above it", () => {
    expect(() => readUseCaseSource(source.replace("### At a glance\n\n", ""))).toThrow(
      /line \d+.*heading/,
    );
    expect(() =>
      readUseCaseSource(source.replace("What does each account hold? The total is `0`.\n\n", "")),
    ).toThrow(/line \d+.*caption/);
  });

  it("takes a caption of two sentences and 280 characters, not counting a code span's stops", () => {
    expect(() =>
      readUseCaseSource(
        source.replace(
          "What does each account hold?",
          "Run `a. b. c` first. What does each account hold?",
        ),
      ),
    ).toThrow(/two sentences/);
    const two = source.replace(
      "What does each account hold? The total is `0`.",
      "Use `a. b. c` here. Then read it.",
    );
    expect(readUseCaseSource(two).questions[0]?.caption).toBe("Use `a. b. c` here. Then read it.");
    const longest = `${"x".repeat(279)}.`;
    expect(
      readUseCaseSource(source.replace("Every account is declared.", longest)).journals[0]?.caption,
    ).toBe(longest);
  });

  it("refuses a caption longer than two sentences or 280 characters", () => {
    expect(() =>
      readUseCaseSource(
        source.replace("What does each account hold?", "One. Two. What does each account hold?"),
      ),
    ).toThrow(/two sentences/);
    expect(() =>
      readUseCaseSource(source.replace("Every account is declared.", `${"x".repeat(280)}.`)),
    ).toThrow(/280/);
  });

  it("refuses sections out of order, unknown ones, and blocks in the wrong section", () => {
    expect(() => readUseCaseSource(source.replace("## Questions", "## Walkthrough"))).toThrow(
      /Walkthrough/,
    );
    expect(() => readUseCaseSource(`${source}\n## Questions\n`)).toThrow(/out of order/);
    expect(() => readUseCaseSource(`${source}\n## Differences from ledger\n`)).toThrow(
      /out of order/,
    );
    expect(() =>
      readUseCaseSource(
        source.replace(
          "## What this journal cannot answer\n\n- A balance check on a date.\n- Spending by tag.\n\n",
          "",
        ),
      ),
    ).toThrow(/needs a "What this journal cannot answer" section/);
    expect(() =>
      readUseCaseSource(
        source.replace(
          `${fence}ledgerlib-journal accounts.journal\n\n${fence}`,
          run("x", "ledgerlib balance a.journal").trimEnd(),
        ),
      ),
    ).toThrow(/run block belongs under Questions or Troubleshooting/);
    expect(() =>
      readUseCaseSource(
        source.replace(
          run("glance", "ledgerlib balance accounts.journal").trimEnd(),
          `${fence}ledgerlib-journal accounts.journal\n${fence}`,
        ),
      ),
    ).toThrow(/journal block belongs under The journal/);
    expect(() => readUseCaseSource(source.replace("## Questions\n", ""))).toThrow(/Questions/);
  });

  it("refuses a caption of three sentences however they end", () => {
    expect(() =>
      readUseCaseSource(
        source.replace(
          "What does each account hold?",
          "Look! Then look! What does each account hold?",
        ),
      ),
    ).toThrow(/two sentences/);
  });

  it("skips another fence to its own closing marker only", () => {
    const fenced = source.replace(
      "## Questions",
      "~~~text\n```\n## Walkthrough\n~~~\n\n## Questions",
    );
    expect(readUseCaseSource(fenced).questions).toHaveLength(2);
  });

  it("refuses a second block under one heading, and a second caption paragraph", () => {
    const glance = run("glance", "ledgerlib balance accounts.journal");
    expect(() =>
      readUseCaseSource(
        source.replace(
          glance,
          `${glance}\nWhy twice?\n\n${run("again", "ledgerlib balance accounts.journal")}`,
        ),
      ),
    ).toThrow(/line \d+.*text/);
    expect(() =>
      readUseCaseSource(
        source.replace(glance, `${glance}\n${run("again", "ledgerlib balance accounts.journal")}`),
      ),
    ).toThrow(/line \d+: a block needs a ### heading/);
    expect(() =>
      readUseCaseSource(
        source.replace(
          "What does each account hold?",
          "First paragraph.\n\nWhat does each account hold?",
        ),
      ),
    ).toThrow(/line \d+.*one caption paragraph/);
  });

  it("refuses text the explorer would not show, naming its line", () => {
    const after = source.replace(
      run("glance", "ledgerlib balance accounts.journal"),
      `${run("glance", "ledgerlib balance accounts.journal")}\nA note after the block.\n`,
    );
    expect(() => readUseCaseSource(after)).toThrow(/line 27: text outside a caption/);
    expect(() =>
      readUseCaseSource(source.replace("## Questions\n", "## Questions\n\nSome questions.\n")),
    ).toThrow(/line 19: text outside a caption/);
    expect(() =>
      readUseCaseSource(
        source.replace("---\n\n## The journal", "---\n\nAn introduction.\n\n## The journal"),
      ),
    ).toThrow(/line 7: text outside a caption/);
    expect(() =>
      readUseCaseSource(
        source.replace("- Spending by tag.", "- Spending by tag.\n\nA closing remark."),
      ),
    ).toThrow(/line 42: .*What this journal cannot answer/);
  });

  it("refuses a heading with no block under it", () => {
    expect(() =>
      readUseCaseSource(source.replace("### At a glance", "### Nothing here\n\n### At a glance")),
    ).toThrow(/line 19: the heading "Nothing here" has no block/);
    expect(() =>
      readUseCaseSource(source.replace("## Troubleshooting", "### Dangling\n\n## Troubleshooting")),
    ).toThrow(/the heading "Dangling" has no block/);
  });

  it("refuses a heading or a line after a blank line among the limits", () => {
    expect(() =>
      readUseCaseSource(source.replace("- Spending by tag.", "- Spending by tag.\n\n### A note")),
    ).toThrow(/line 42: What this journal cannot answer holds a list/);
    expect(() =>
      readUseCaseSource(
        source.replace("- Spending by tag.", "- Spending by tag.\n\n  more on tags"),
      ),
    ).toThrow(/line 42: What this journal cannot answer holds a list/);
  });

  it("refuses a separator row of other than three cells", () => {
    expect(() => readUseCaseSource(source.replace("| --- | --- | --- |", "| --- | --- |"))).toThrow(
      /line 45: .*separator row of three cells/,
    );
  });

  it("joins a limit's continuation lines to it", () => {
    const wrapped = source.replace(
      "- Spending by tag.",
      "- Spending by\n  tag, written over\n  two lines.",
    );
    expect(readUseCaseSource(wrapped).limits).toEqual([
      "A balance check on a date.",
      "Spending by tag, written over two lines.",
    ]);
  });

  it("refuses a Differences table not of Case, ledger and ledgerlib, or a row of other than three cells", () => {
    expect(() =>
      readUseCaseSource(
        source.replace("| Case | ledger | ledgerlib |", "| What | ledger | ledgerlib |"),
      ),
    ).toThrow(/line 44: .*Case \| ledger \| ledgerlib/);
    expect(() =>
      readUseCaseSource(source.replace("| Reads it | Refuses it |", "| Reads it |")),
    ).toThrow(/line 46: .*three cells/);
    expect(() => readUseCaseSource(source.replace("| --- | --- | --- |\n", ""))).toThrow(
      /line 45: .*separator/,
    );
    expect(() =>
      readUseCaseSource(
        source.replace(
          "| Case | ledger | ledgerlib |",
          "Some prose.\n\n| Case | ledger | ledgerlib |",
        ),
      ),
    ).toThrow(/line 44: Differences from ledger holds only its table/);
  });

  it("refuses a Questions section with no question, and Partly with no limit", () => {
    const noQuestion = source
      .replace(/### At a glance[\s\S]*?## Troubleshooting/, "## Troubleshooting")
      .replace("## Questions\n\n", "## Questions\n\n");
    expect(() => readUseCaseSource(noQuestion)).toThrow(/Questions has no question/);
    const partly = source.replace("covered: Fully", "covered: Partly");
    expect(readUseCaseSource(partly).covered).toBe("Partly");
    const noLimit = partly.replace("- A balance check on a date.\n- Spending by tag.\n", "");
    expect(() => readUseCaseSource(noLimit)).toThrow(/Partly.*cannot answer/);
  });

  it("reads a frontmatter value plain, single-quoted or double-quoted, as YAML reads it", () => {
    expect(titled("A plain title")).toBe("A plain title");
    expect(titled("'A single-quoted title'")).toBe("A single-quoted title");
    expect(titled("'It''s quoted'")).toBe("It's quoted");
    expect(titled('"A double-quoted title"')).toBe("A double-quoted title");
    expect(titled('"Say \\"hello\\" \\\\ caf\\u00e9"')).toBe('Say "hello" \\ café');
    expect(titled("A plain title   ")).toBe("A plain title");
    expect(titled('"Tab\\there, \\x41 and \\U000000E9"')).toBe("Tab\there, A and \u00e9");
  });

  it("refuses a quoted value that does not end as it began, or holds a bare quote or an unknown escape", () => {
    for (const title of [
      "'Unclosed",
      '"Unclosed',
      "'It's quoted'",
      '"Say "hello""',
      '"A \\q escape"',
    ]) {
      expect(
        () => readUseCaseSource(source.replace("title: Everyday ledger", `title: ${title}`)),
        title,
      ).toThrow(/line 2: /);
    }
  });

  it("refuses a plain value YAML would read as something else", () => {
    for (const title of [
      "[a, b]",
      "{a: b}",
      "&anchor x",
      "*alias",
      "!tag x",
      "@at",
      "`code`",
      "a: b",
      "a #comment",
      "|",
      ">",
    ]) {
      expect(
        () => readUseCaseSource(source.replace("title: Everyday ledger", `title: ${title}`)),
        title,
      ).toThrow(/line 2: /);
    }
  });

  it("refuses an unknown key, a key twice, and a value over more than one line", () => {
    expect(() =>
      readUseCaseSource(source.replace("covered: Fully", "covered: Fully\nauthor: Someone")),
    ).toThrow(/line 5: "author" is not a frontmatter key/);
    expect(() =>
      readUseCaseSource(source.replace("covered: Fully", "covered: Fully\ntitle: Again")),
    ).toThrow(/line 5: "title" is given twice/);
    expect(() =>
      readUseCaseSource(
        source.replace(
          "summary: One journal for a household.",
          "summary: >\n  One journal\n  for a household.",
        ),
      ),
    ).toThrow(/line 3: /);
    expect(() =>
      readUseCaseSource(
        source.replace(
          "summary: One journal for a household.",
          "summary:\n  One journal for a household.",
        ),
      ),
    ).toThrow(/line 3: /);
    expect(() =>
      readUseCaseSource(source.replace("covered: Fully", "covered: Fully\n# a comment")),
    ).toThrow(/line 5: /);
  });

  it("refuses a plain value YAML reads as null, a boolean or a number, or that starts with #", () => {
    for (const title of [
      "null",
      "Null",
      "~",
      "true",
      "False",
      "NO_SUCH",
      "42",
      "-7",
      "0x1F",
      "0o17",
      "3.5",
      ".5",
      "1e3",
      ".inf",
      "-.Inf",
      ".NaN",
      "#hash",
    ]) {
      const refused = title !== "NO_SUCH";
      const read = (): string => titled(title);
      if (refused) {
        expect(read, title).toThrow(/line 2: .*quote/);
      } else {
        expect(read()).toBe("NO_SUCH");
      }
    }
    expect(titled('"42"')).toBe("42");
    expect(titled("'true'")).toBe("true");
    expect(titled("Version 2")).toBe("Version 2");
  });

  it("refuses a hex escape cut short at the end of a double-quoted value", () => {
    for (const title of ['"End \\x4"', '"End \\u00e"', '"End \\U0000"']) {
      expect(() => titled(title), title).toThrow(/line 2: .*escape/);
    }
  });

  it("refuses a Differences section with no row, or a blank line inside its table", () => {
    const row = "| [Dates](../reference/compatibility.md#dates) | Reads it | Refuses it |\n";
    expect(() => readUseCaseSource(source.replace(row, ""))).toThrow(
      /Differences from ledger has no row/,
    );
    expect(() => readUseCaseSource(source.replace(row, `\n${row}`))).toThrow(
      /line 47: .*blank line/,
    );
  });

  it("refuses a block-level Markdown line inside a caption, naming its line", () => {
    for (const line of [
      "#### A heading",
      "- An item",
      "* An item",
      "> A quote",
      "1. A step",
      "| a | b |",
    ]) {
      expect(
        () =>
          readUseCaseSource(
            source.replace(
              "What does each account hold? The total is `0`.",
              `What does each account hold?\n${line}`,
            ),
          ),
        line,
      ).toThrow(/line 22: .*caption/);
    }
  });
});
