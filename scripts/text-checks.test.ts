import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkCommitMessage, checkText, scannedPaths, type Finding } from "./text-checks.ts";

// The scan reads this file too, so the characters and paths it refuses are built here, not written.
const curlyApostrophe = "\u2019";
const emDash = "\u2014";
const usersPath = ["/Us", "ers/owner/notes"].join("");

function rulesOf(path: string, text: string): readonly string[] {
  return checkText(path, text).map((finding) => finding.rule);
}

function fences(path: string, text: string): readonly Finding[] {
  return checkText(path, text).filter((finding) => finding.rule === "docs-use-case-fence");
}

// A use case's source in its shape, with one journal, one question and its differences.
const useCaseSource = [
  "---",
  "title: A shop",
  "summary: Sales and stock.",
  "covered: Fully",
  "---",
  "",
  "## The journal",
  "",
  "### a.journal",
  "",
  "Every sale is a transaction.",
  "",
  "```ledgerlib-journal a.journal",
  "```",
  "",
  "## Questions",
  "",
  "### Sales",
  "",
  "What sold?",
  "",
  "```ledgerlib-run sales",
  "ledgerlib balance a.journal",
  "```",
  "",
  "## What this journal cannot answer",
  "",
  "- Stock by place.",
  "",
  "## Differences from ledger",
  "",
  "| Case | ledger | ledgerlib |",
  "| --- | --- | --- |",
  "| Dates | Reads them | Refuses them |",
  "",
].join("\n");

describe("checkText", () => {
  it("accepts plain ASCII prose", () => {
    expect(checkText("README.md", "It's a journal, kept by hand.\n")).toEqual([]);
  });

  it("refuses curly quotes and em dashes with their line", () => {
    expect(checkText("notes.md", `one\nit${curlyApostrophe}s\na ${emDash} b\n`)).toEqual([
      expect.objectContaining({ line: 2, rule: "curly-quote" }),
      expect.objectContaining({ line: 3, rule: "em-dash" }),
    ]);
  });

  it("refuses local paths but keeps the invented example home", () => {
    expect(rulesOf("a.ts", `const root = "${usersPath}";`)).toEqual(["local-path"]);
    expect(rulesOf("a.md", `"${["/Us", "ers/example/accounts"].join("")}"`)).toEqual([]);
    expect(rulesOf("a.ts", `"${["/ho", "me/user/journal"].join("")}"`)).toEqual([]);
    expect(rulesOf("a.ts", `"${["/ho", "me/owner/journal"].join("")}"`)).toEqual(["local-path"]);
    expect(rulesOf("a.md", `See ${[".cla", "ude/worktrees/x"].join("")}.`)).toEqual(["local-path"]);
  });

  it("refuses temporary paths and a home that only starts with an invented name", () => {
    for (const path of [
      ["/t", "mp/private-journal/report.txt"],
      ["/v", "ar/folders/ab/private/report.txt"],
      ["/pri", "vate/tmp/report.txt"],
      ["/Us", "ers/user-private/accounts.journal"],
      ["/ho", "me/example.name/accounts.journal"],
    ]) {
      expect(rulesOf("notes.md", `Open ${path.join("")} first.\n`)).toEqual(["local-path"]);
    }
    for (const path of [
      ["/Us", "ers/user"],
      ["/ho", "me/example"],
      ["/ho", "me/example/ledgerlib.config.json"],
    ]) {
      expect(rulesOf("notes.md", `Run it from ${path.join("")}, then stop.\n`)).toEqual([]);
    }
    expect(rulesOf("a.ts", `join(root, "${[".cla", "ude/y.journal"].join("")}")`)).toEqual([]);
  });

  it("refuses American spellings in Markdown prose, outside code", () => {
    expect(rulesOf("a.md", "The behavior of the summarized report.\n")).toEqual([
      "spelling",
      "spelling",
    ]);
    expect(rulesOf("a.md", "Call `initialize` first.\n")).toEqual([]);
    expect(rulesOf("a.md", "```sh\nnpm run analyze\n```\n")).toEqual([]);
    expect(rulesOf("a.md", "~~~js\nconst initialize = 1;\n~~~\n")).toEqual([]);
    expect(rulesOf("a.md", "- A step:\n\n  ```js\n  initialize();\n  ```\n")).toEqual([]);
    expect(rulesOf("a.md", "````md\n```\nanalyze\n````\nThe behavior.\n")).toEqual(["spelling"]);
    expect(rulesOf("a.md", "> ```js\n> initialize();\n> ```\n")).toEqual([]);
    expect(rulesOf("a.md", "Text.\n\n    initialize();\n")).toEqual([]);
    expect(rulesOf("a.md", "- A step:\n\n  ```js\n  initialize();\n\nThe behavior.\n")).toEqual([
      "spelling",
    ]);
    expect(rulesOf("a.md", "The size of the prize.\n")).toEqual([]);
    expect(rulesOf("a.md", "The `selfSize` and selfSize fields.\n")).toEqual([]);
    expect(
      rulesOf("PROVENANCE.md", "| ledger 3 manual §8.2.5 Output Customization, §8.2.6 |\n"),
    ).toEqual([]);
    expect(rulesOf("a.ts", "// The behavior of a string's normalize method.\n")).toEqual([]);
  });

  it("refuses a docs page that links the provenance register", () => {
    expect(rulesOf("docs/site/guide/a.md", "See [where](../../PROVENANCE.md).\n")).toEqual([
      "docs-link",
    ]);
    expect(rulesOf("docs/site/guide/a.md", "See [where](/PROVENANCE).\n")).toEqual([
      "docs-link",
      "docs-absolute-link",
    ]);
    expect(rulesOf("README.md", "See [where](PROVENANCE.md).\n")).toEqual([]);
  });

  it("takes a link to a folder named adr for any other link, as the repository keeps no records there", () => {
    for (const line of [
      "See [notes](https://example.com/docs/adr/0001-x.md).\n",
      "Design notes: https://example.com/owner/repo/tree/main/docs/adr\n",
      "See [why][w].\n\n[w]: https://example.com/adr/0001-x.md\n",
      '<a href="https://example.com/adr/0001-x">why</a>\n',
    ]) {
      expect(rulesOf("docs/site/guide/a.md", line)).toEqual([]);
    }
    expect(
      rulesOf(
        "docs/site/.vitepress/theme/a.vue",
        component(`  <a href="https://example.com/adr/1">x</a>`),
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        "docs/site/.vitepress/theme/a.vue",
        component("  <p>x</p>", `const page = "/adr/0008";`),
      ),
    ).toEqual([]);
  });

  it("refuses a docs page that names the provenance register by a bare URL", () => {
    for (const line of [
      "See <https://example.com/owner/repo/blob/main/PROVENANCE.md>.\n",
      "```text\nhttps://example.com/owner/repo/blob/main/PROVENANCE.md\n```\n",
      "See HTTPS://EXAMPLE.COM/OWNER/REPO/BLOB/MAIN/PROVENANCE.MD for where.\n",
      "See //example.com/owner/repo/blob/main/provenance.md.\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", line)).toEqual(["docs-link"]);
    }
    for (const line of [
      "The manual is at https://example.com/doc/ledger3.html.\n",
      "Ask https://example.com/user/notes or https://example.com/docs/provenance-notes.\n",
      "A path such as `a//b` or a comment `// note` is no URL.\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", line)).toEqual([]);
    }
    expect(
      rulesOf("README.md", "See https://example.com/owner/repo/blob/main/PROVENANCE.md\n"),
    ).toEqual([]);
  });

  it("refuses a docs page that links the register by a reference or in HTML", () => {
    for (const text of [
      'See [where][p].\n\n[p]: <../../PROVENANCE.md> "The register"\n',
      '<RouterLink to="/PROVENANCE">where</RouterLink>\n',
      '<a href="../../PROVENANCE.md">where</a>\n',
      "> See [where][p].\n>\n> [p]: ../../PROVENANCE.md\n",
      "See [where][p].\n\n   [p]: ../../PROVENANCE.md\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual(["docs-link"]);
      expect(rulesOf("README.md", text)).toEqual([]);
    }
    expect(
      rulesOf("docs/site/guide/a.md", 'See [where][p].\n\n[p]: </PROVENANCE> "The register"\n'),
    ).toEqual(["docs-link", "docs-absolute-link"]);
    expect(rulesOf("docs/site/guide/a.md", "[home]: ./getting-started.md\n")).toEqual([]);
    expect(rulesOf("docs/site/guide/a.md", '<a href="/reference/compatibility">x</a>\n')).toEqual(
      [],
    );
  });

  it("refuses a site-absolute link on a docs page, which links the page by its relative path", () => {
    for (const text of [
      "See [balance](/commands/balance).\n",
      "See [the commands](/commands/).\n",
      "See [the codes](/reference/diagnostics#core).\n",
      "See [home](/).\n",
      "See [balance](</commands/balance>).\n",
      "See [balance]( /commands/balance).\n",
      "| Option | See [periods](/features/periods) |\n| --- | --- |\n| a | b |\n",
      "- A list item with [balance](/commands/balance).\n",
      "> A quote with [balance](/commands/balance).\n",
      "See [`balance`](/commands/balance).\n",
      "See [balance][b].\n\n[b]: /commands/balance\n",
      'See [balance][b].\n\n[b]: </commands/balance> "The report"\n',
      "See [balance][b].\n\n   [b]: /commands/balance\n",
      "> See [balance][b].\n>\n> [b]: /commands/balance\n",
      "See [b].\n\n[b]:/commands/balance\n",
      "- See [b].\n\n  [b]: /commands/balance\n",
      "- A list\n  - with [b].\n\n    [b]: /commands/balance\n",
      "See [b].\n\n> - [b]: /commands/balance\n",
      "See [the\nbalance](/commands/balance).\n",
      "See [b].\n\n[b]:\n/commands/balance\n",
      "See [a\\]b].\n\n[a\\]b]: /commands/balance\n",
      "\\![a](/commands/balance)\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual(["docs-absolute-link"]);
      expect(rulesOf("README.md", text)).toEqual([]);
    }
  });

  it("reports a site-absolute link on the first line of the block that holds it, once a line", () => {
    expect(
      checkText("docs/site/guide/a.md", "One.\n\nSee [balance](/commands/balance).\n"),
    ).toEqual([expect.objectContaining({ line: 3, rule: "docs-absolute-link" })]);
    expect(checkText("docs/site/guide/a.md", "| A |\n| --- |\n| [a](/commands/a) |\n")).toEqual([
      expect.objectContaining({ line: 3, rule: "docs-absolute-link" }),
    ]);
    expect(
      checkText("docs/site/guide/a.md", "---\ntitle: A\n---\n\nSee [a](/commands/a).\n"),
    ).toEqual([expect.objectContaining({ line: 5, rule: "docs-absolute-link" })]);
    expect(checkText("docs/site/guide/a.md", "One.\n\nSee [balance](balance).\n")).toEqual([
      expect.objectContaining({ line: 3, rule: "docs-page-link" }),
    ]);
    expect(checkText("docs/site/guide/a.md", "See [a](/commands/a).\n\n---\n\nMore.\n")).toEqual([
      expect.objectContaining({ line: 1, rule: "docs-absolute-link" }),
    ]);
    expect(rulesOf("docs/site/guide/a.md", "[a](/commands/a) and [b](../commands/)\n")).toEqual([
      "docs-absolute-link",
      "docs-page-link",
    ]);
    expect(rulesOf("docs/site/guide/a.md", "See [a](/commands/a) and [b](/commands/b).\n")).toEqual(
      ["docs-absolute-link"],
    );
  });

  it("refuses a relative link to a page that does not name the page's .md file", () => {
    for (const text of [
      "See [the entry](../reference/compatibility#exit-status).\n",
      "See [balance](balance).\n",
      "See [the commands](../commands/).\n",
      "See [this folder](./).\n",
      "See [balance][b].\n\n[b]: ../commands/balance\n",
      "See [the entry](../reference/compatibility.html#exit-status).\n",
      "See [balance][b].\n\n[b]: ../commands/balance.html\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual(["docs-page-link"]);
      expect(rulesOf("README.md", text)).toEqual([]);
    }
  });

  it("accepts relative, external and anchor links, and leaves code, images and HTML alone", () => {
    for (const text of [
      "See [balance](../commands/balance.md).\n",
      "See [the commands](../commands/index.md).\n",
      "See [the codes](../reference/diagnostics.md#core).\n",
      "See [the settings](#the-settings).\n",
      "See [the diagram](./diagram.svg).\n",
      "See [the site](https://example.com/commands/balance).\n",
      "See [the site](//example.com/commands/balance).\n",
      "Write to [the owner](mailto:owner@example.com).\n",
      "See <https://example.com/commands/>.\n",
      "See [balance][b].\n\n[b]: ../commands/balance.md\n",
      "See [the site][s].\n\n[s]: https://example.com/commands/\n",
      "See [the site][s].\n\n[s]: //example.com/x\n",
      "[b]: /commands/balance\n",
      "```md\nSee [balance](/commands/balance).\n```\n",
      "~~~md\n[b]: /commands/balance\n~~~\n",
      "Some text.\n\n    See [balance](/commands/balance).\n",
      "- A list item:\n\n  ```md\n  [balance](/commands/balance)\n  ```\n",
      "Write `[balance](/commands/balance)` in a page.\n",
      "Write ``[b]: /commands/balance`` in a page.\n",
      "Write `the link\n[balance](/commands/balance)` in a page.\n",
      "See \\[a\\](/commands/balance).\n",
      "<!-- See [balance](/commands/balance). -->\n",
      "![A diagram](/diagram.svg)\n",
      '<a href="/commands/">Commands</a>\n',
      "---\nhero:\n  actions:\n    - link: /guide/getting-started\n---\n",
      "---\ntitle: See [balance](/commands/balance)\n---\n\n# A\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual([]);
    }
  });

  it("leaves run and journal blocks on any other page to the page's renderer", () => {
    const block = "# A\n\n```ledgerlib-run a\nledgerlib balance a.journal\n```\n";
    for (const path of ["docs/site/guide/a.md", "docs/site/use-cases/more/a.md", "README.md"]) {
      expect(rulesOf(path, block)).toEqual([]);
    }
  });

  it("refuses a use case's source that is not in its shape, naming the line", () => {
    expect(rulesOf("docs/site/use-cases/a.md", useCaseSource)).toEqual([]);
    expect(
      checkText("docs/site/use-cases/a.md", useCaseSource.replace("What sold?\n\n", "")),
    ).toEqual([expect.objectContaining({ line: 20, rule: "docs-use-case-source" })]);
    expect(
      checkText(
        "docs/site/use-cases/a.md",
        useCaseSource.replace("covered: Fully", "covered: Mostly"),
      ),
    ).toEqual([expect.objectContaining({ line: 1, rule: "docs-use-case-source" })]);
    expect(
      rulesOf("docs/site/use-cases/a.md", useCaseSource.replace("## Questions", "## Walkthrough")),
    ).toEqual(["docs-use-case-source"]);
    for (const path of ["docs/site/use-cases/index.md", "docs/site/use-cases/[slug].md"]) {
      expect(rulesOf(path, "---\nlayout: home\n---\n\n<UseCaseGallery />\n")).toEqual([]);
    }
    expect(rulesOf("docs/site/guide/a.md", "# A\n\n## Questions\n")).toEqual([]);
  });

  it("checks the spelling of a use case's payees, notes and comments, and of its snapshot's text", () => {
    const journal = "docs/site/use-cases/a/b.journal";
    expect(
      rulesOf(journal, "2024-01-05 * Color store\n    Expenses:Food  1 USD\n    Assets\n"),
    ).toEqual(["spelling"]);
    expect(rulesOf(journal, "2024-01-05=2024-01-06 ! (12) Shop ; favorite\n")).toEqual([
      "spelling",
    ]);
    expect(rulesOf(journal, "~ monthly ; the color budget\n")).toEqual(["spelling"]);
    expect(rulesOf(journal, "2024-01-05 * Shop\n    ; note: colors\n")).toEqual(["spelling"]);
    for (const comment of ["# the color budget", "* favorite note", "% a color", "| colors"]) {
      expect(rulesOf(journal, `${comment}\n`)).toEqual(["spelling"]);
    }
    expect(rulesOf(journal, "#ledgerlib option color theme\n")).toEqual([]);
    expect(
      rulesOf(journal, "account Expenses:Color\n2024-01-05 * Shop\n    Expenses:Color  1 USD\n"),
    ).toEqual([]);
    expect(rulesOf("packages/core/fixtures/a.journal", "2024-01-05 * Color store\n")).toEqual([]);
    const snapshot = "docs/site/use-cases/a/runs.snapshot.json";
    expect(
      rulesOf(
        snapshot,
        '{\n  "stdout": [\n    "2024-01-05 Color store  Expenses  1 USD",\n    ""\n  ]\n}\n',
      ),
    ).toEqual(["spelling"]);
    expect(
      rulesOf(snapshot, '{ "stderr": ["a.journal:1:1: error: \\"Color\\" [x/y]"] }\n'),
    ).toEqual(["spelling"]);
    expect(rulesOf(snapshot, '{\n  "color": 1,\n  "stdout": ["Colour store"]\n}\n')).toEqual([]);
  });

  it("allows a use case only the fences whose text comes from its journals and snapshots", () => {
    const fenced = (info: string): string =>
      useCaseSource.replace("```ledgerlib-run sales", `${"```"}${info}`);
    expect(fences("docs/site/use-cases/a.md", fenced("ledgerlib-run sales"))).toEqual([]);
    expect(fences("docs/site/use-cases/a.md", fenced("ledgerlib-journal a.journal"))).toEqual([]);
    for (const info of ["sh", "text", "", "json", "ledgerlib"]) {
      expect(fences("docs/site/use-cases/a.md", fenced(info))).toEqual([
        expect.objectContaining({ line: 22 }),
      ]);
    }
    expect(fences("docs/site/use-cases/a.md", "# A\n\n~~~text\nx\n~~~\n")).toHaveLength(1);
    const indented = `${useCaseSource}\n    ledgerlib balance a.journal\n`;
    expect(fences("docs/site/use-cases/a.md", indented)).toHaveLength(1);
    for (const html of [
      "<pre>4 USD</pre>",
      '<div class="x"><code>4 USD</code></div>',
      "<PRE>\n4 USD\n</PRE>",
    ]) {
      expect(fences("docs/site/use-cases/a.md", `${useCaseSource}\n${html}\n`)).toHaveLength(1);
    }
    expect(
      fences("docs/site/use-cases/a.md", `${useCaseSource}\n<div class="note">A note.</div>\n`),
    ).toEqual([]);
    expect(fences("docs/site/commands/a.md", "# A\n\n<pre>4 USD</pre>\n")).toEqual([]);
    expect(fences("docs/site/commands/a.md", "# A\n\n```text\nx\n```\n")).toEqual([]);
    expect(rulesOf("docs/site/use-cases/index.md", `# A\n\n${"```"}text\nx\n${"```"}\n`)).toEqual([
      "docs-use-case-fence",
    ]);
  });

  it("refuses a feature or command page without the site's frame", () => {
    const feature = "# A\n\n## Features\n\n## Troubleshooting\n\n## Differences from ledger\n";
    const command =
      "# a\n\n## Usage\n\n## Options\n\n## Troubleshooting\n\n## Differences from ledger\n";
    expect(rulesOf("docs/site/features/a.md", feature)).toEqual([]);
    expect(rulesOf("docs/site/extensions/a.md", feature)).toEqual([]);
    expect(rulesOf("docs/site/commands/a.md", command)).toEqual([]);
    expect(rulesOf("docs/site/features/index.md", "# Features\n")).toEqual([]);
    expect(checkText("docs/site/features/a.md", "# A\n\n## Features\n")).toEqual([
      expect.objectContaining({ line: 1, rule: "docs-frame" }),
    ]);
    expect(rulesOf("docs/site/commands/a.md", feature)).toEqual(["docs-frame"]);
    const swapped = "# A\n\n## Troubleshooting\n\n## Features\n\n## Differences from ledger\n";
    expect(rulesOf("docs/site/features/a.md", swapped)).toEqual(["docs-frame"]);
  });

  it("refuses an orchestrator page without the orchestrator pages' frame", () => {
    const page = "# Reading\n\n## Usage\n\n## Troubleshooting\n";
    expect(rulesOf("docs/site/orchestrator/reading.md", page)).toEqual([]);
    expect(rulesOf("docs/site/orchestrator/index.md", "# The orchestrator\n")).toEqual([]);
    expect(checkText("docs/site/orchestrator/reading.md", "# Reading\n\n## Usage\n")).toEqual([
      expect.objectContaining({ line: 1, rule: "docs-frame" }),
    ]);
    const swapped = "# Reading\n\n## Troubleshooting\n\n## Usage\n";
    expect(rulesOf("docs/site/orchestrator/reading.md", swapped)).toEqual(["docs-frame"]);
    const feature = "# A\n\n## Features\n\n## Troubleshooting\n\n## Differences from ledger\n";
    expect(rulesOf("docs/site/orchestrator/reading.md", feature)).toEqual(["docs-frame"]);
    expect(
      checkText("docs/site/orchestrator/reading.md", "# Reading\n\n## Troubleshooting\n"),
    ).toEqual([
      expect.objectContaining({
        message: "Give the page the sections Usage, Troubleshooting, in that order.",
      }),
    ]);
  });

  it("refuses a pasted command and output in a folder moved to run blocks", () => {
    const pasted = "```sh\nledgerlib balance a.journal\n```\n\n```text\n1.00 USD  Assets\n```\n";
    expect(checkText("docs/site/guide/a.md", `# A\n\n${pasted}`)).toEqual([
      expect.objectContaining({ line: 3, rule: "docs-pasted-output" }),
    ]);
    for (const text of [
      "```bash\nledgerlib balance a.journal\n```\n\n```json\n{}\n```\n",
      "> ```sh\n> ledgerlib balance a.journal\n> ```\n>\n> ```text\n> 1.00 USD\n> ```\n",
      "```sh\ncd accounts\nledgerlib balance a.journal\n```\n\n```text\n1.00 USD\n```\n",
      "```console\n$ ledgerlib balance a.journal\n```\n\n```text\n1.00 USD\n```\n",
      "```sh\n$ ledgerlib balance a.journal\n```\n\n```text\n1.00 USD\n```\n",
      "```sh\n$ ledgerlib balance a.journal\n1.00 USD  Assets\n```\n",
      "```console\n$ cd accounts\n$ ledgerlib balance a.journal\n1.00 USD  Assets\n```\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual(["docs-pasted-output"]);
    }
    for (const text of [
      "```sh\nledgerlib format a.journal\n```\n\nThe output is the journal itself.\n",
      "```sh\nledgerlib balance a.journal\n```\n\n```sh\nledgerlib register a.journal\n```\n",
      "```sh\ngit clone https://example.com/repo.git\n```\n\n```text\ndone\n```\n",
      "```ledgerlib-run a\nledgerlib balance a.journal\n```\n",
      "```text\nledgerlib balance a.journal\n```\n\n```text\n1.00 USD\n```\n",
      "```sh\n$ ledgerlib format a.journal\n```\n\nThe output is the journal itself.\n",
      "```console\n$ cd accounts\n$ ledgerlib balance a.journal\n```\n",
      "```console\n$ ledgerlib format a.journal\n$ ledgerlib balance a.journal\n```\n",
      "```sh\nledgerlib balance a.journal\nledgerlib register a.journal\n```\n",
      "```sh\n$ git status\nnothing to commit\n```\n",
    ]) {
      expect(rulesOf("docs/site/guide/a.md", text)).toEqual([]);
    }
    expect(rulesOf("docs/site/reference/a.md", pasted)).toEqual([]);
    expect(rulesOf("docs/site/guidebook/a.md", pasted)).toEqual([]);
    expect(
      rulesOf(
        "docs/site/commands/a.md",
        `# a\n\n## Usage\n\n${pasted}\n## Options\n\n## Troubleshooting\n\n## Differences from ledger\n`,
      ),
    ).toEqual([]);
    expect(rulesOf("README.md", pasted)).toEqual([]);
  });

  it("reads a page's sections from its headings, not from code that shows them", () => {
    const sections = "## Features\n## Troubleshooting\n## Differences from ledger\n";
    expect(rulesOf("docs/site/features/a.md", `# A\n\n\`\`\`md\n${sections}\`\`\`\n`)).toEqual([
      "docs-frame",
    ]);
    const page =
      "# A\n\n## Features\n\n```md\n## Features\n```\n\n## Troubleshooting\n\n## Differences from ledger\n";
    expect(rulesOf("docs/site/features/a.md", page)).toEqual([]);
  });
});

function component(template: string, script = "", style = ""): string {
  return `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n\n<style scoped>\n${style}\n</style>\n`;
}

describe("checkText on a Vue component", () => {
  const american = ["col", "or"].join("");
  const path = "docs/site/.vitepress/theme/a.vue";
  const spelling = [expect.objectContaining({ rule: "spelling" })];

  it("checks the template's visible text as it checks a page's", () => {
    expect(checkText(path, component("  <p>Its tables.</p>"))).toEqual([]);
    expect(
      checkText(
        path,
        component(`  <p>it${curlyApostrophe}s</p>\n  <p>The ${american} of a row.</p>`),
      ),
    ).toEqual([
      expect.objectContaining({ line: 6, rule: "curly-quote" }),
      expect.objectContaining({ line: 7, rule: "spelling" }),
    ]);
  });

  it("leaves the spelling of script and style blocks to their languages", () => {
    const script = `const ${american} = "red";`;
    const style = `p { ${american}: red; }`;
    expect(rulesOf(path, component("  <p>A row.</p>", script, style))).toEqual([]);
    expect(rulesOf(path, component("  <p>A row.</p>", `// a ${emDash} b`))).toEqual(["em-dash"]);
  });

  it("ends a script block that closes on the line that opens it", () => {
    const prose = `<template>\n  <p>The ${american}.</p>\n</template>\n`;
    expect(checkText(path, `<script src="./x.ts" />\n${prose}`)).toEqual([
      expect.objectContaining({ line: 3, rule: "spelling" }),
    ]);
    expect(checkText(path, `<script>const ${american} = 1;</script>\n${prose}`)).toEqual([
      expect.objectContaining({ line: 3, rule: "spelling" }),
    ]);
  });

  it("reads a script tag whose attributes start on the next line as a block", () => {
    const prose = `<template>\n  <p>The ${american}.</p>\n</template>\n`;
    const opening = `<script\n  setup\n  lang="ts"\n>\nconst ${american} = 1;\n</script>\n`;
    expect(checkText(path, `${opening}${prose}`)).toEqual([
      expect.objectContaining({ line: 8, rule: "spelling" }),
    ]);
    expect(checkText(path, `${opening}${prose}`.replaceAll("\n", "\r\n"))).toEqual([
      expect.objectContaining({ line: 8, rule: "spelling" }),
    ]);
  });

  it("does not take an element whose name starts with script or style for a block", () => {
    for (const name of ["style-guide", "script-runner"]) {
      const text = `<template>\n<${name}>\n  <p>The ${american}.</p>\n</${name}>\n</template>\n`;
      expect(checkText(path, text)).toEqual([
        expect.objectContaining({ line: 3, rule: "spelling" }),
      ]);
    }
  });

  it("reads a component with CRLF line endings, and one with no template", () => {
    const crlf = component(`  <p>The ${american}.</p>`, `const ${american} = 1;`).replaceAll(
      "\n",
      "\r\n",
    );
    expect(checkText(path, crlf)).toEqual([expect.objectContaining({ line: 6, rule: "spelling" })]);
    expect(checkText(path, `<script setup>\nconst ${american} = 1;\n</script>\n`)).toEqual([]);
  });

  it("checks the spelling of attributes that hold prose", () => {
    for (const attribute of ["title", "alt", "aria-label", "placeholder", "label"]) {
      expect(checkText(path, component(`  <a ${attribute}="The ${american}">x</a>`))).toEqual(
        spelling,
      );
    }
    expect(checkText(path, component(`  <a\n    title="The ${american}"\n  >x</a>`))).toEqual([
      expect.objectContaining({ line: 7, rule: "spelling" }),
    ]);
  });

  it("checks the props VitePress components show and a submit input's value", () => {
    for (const attribute of ["text", "details", "heading", "description"]) {
      expect(checkText(path, component(`  <VPFeature ${attribute}="The ${american}" />`))).toEqual(
        spelling,
      );
    }
    for (const type of ["submit", "reset", "button"]) {
      expect(
        checkText(path, component(`  <input type="${type}" value="The ${american}" />`)),
      ).toEqual(spelling);
    }
    expect(checkText(path, component(`  <input type="text" value="${american}" />`))).toEqual([]);
    expect(checkText(path, component(`  <option value="${american}">x</option>`))).toEqual([]);
  });

  it("checks a bound prose attribute's strings only, with either prefix", () => {
    expect(checkText(path, component(`  <a :label="row.${american}">x</a>`))).toEqual([]);
    expect(checkText(path, component(`  <a v-bind:title="'The ${american}'">x</a>`))).toEqual(
      spelling,
    );
    expect(checkText(path, component(`  <a v-bind:title="row.${american}">x</a>`))).toEqual([]);
  });

  it("checks template literals, with their substitutions as code", () => {
    expect(checkText(path, component(`  <p>{{ \`The ${american}\` }}</p>`))).toEqual(spelling);
    expect(checkText(path, component(`  <a :title="\`The ${american}\`">x</a>`))).toEqual(spelling);
    expect(checkText(path, component(`  <p>{{ \`A \${row.${american}} row\` }}</p>`))).toEqual([]);
  });

  it("checks the string literals of v-text and v-html", () => {
    for (const directive of ["v-text", "v-html"]) {
      expect(checkText(path, component(`  <p ${directive}="'The ${american}'"></p>`))).toEqual(
        spelling,
      );
      expect(checkText(path, component(`  <p ${directive}="row.${american}"></p>`))).toEqual([]);
    }
  });

  it("checks string literals inside an expression, and nothing else of it", () => {
    expect(checkText(path, component(`  <p>{{ ok ? "The ${american}" : "" }}</p>`))).toEqual(
      spelling,
    );
    expect(checkText(path, component(`  <a :title="'The ${american}'">x</a>`))).toEqual(spelling);
    expect(
      checkText(path, component(`  <p>{{ ${american} }} and {{ row.${american} }}</p>`)),
    ).toEqual([]);
  });

  it("leaves names and the values of attributes that hold code as they are", () => {
    const code = [
      `<p style="${american}: red">x</p>`,
      `<p :style="{ ${american}: tint }">x</p>`,
      `<p class="${american}-swatch">x</p>`,
      `<p :class="{ ${american}: on }">x</p>`,
      `<button @click="${american}">x</button>`,
      `<path fill="red" stop-${american}="red" />`,
      `<input type="${american}" />`,
      `<li v-for="${american} in ${american}s" :key="${american}">x</li>`,
      `<${american} />`,
      `<a href="/${american}">x</a>`,
    ];
    for (const line of code) {
      expect(checkText(path, component(`  ${line}`))).toEqual([]);
    }
    expect(rulesOf(path, component(`  <p class="it${curlyApostrophe}s">x</p>`))).toEqual([
      "curly-quote",
    ]);
  });

  it("refuses a link to PROVENANCE in a site component", () => {
    const links = [
      `<a href="/PROVENANCE">where</a>`,
      `<a :href="'https://example.com/x/blob/main/PROVENANCE.md'">where</a>`,
      `<RouterLink to="/PROVENANCE">where</RouterLink>`,
      `<p>See [where](../PROVENANCE.md).</p>`,
      `<p>Where: https://example.com/owner/repo/blob/main/PROVENANCE.md</p>`,
    ];
    for (const line of links) {
      expect(rulesOf(path, component(`  ${line}`))).toEqual(["docs-link"]);
      expect(rulesOf("packages/cli/src/a.vue", component(`  ${line}`))).toEqual([]);
    }
    expect(rulesOf(path, component(`  <a href="/reference/compatibility">where</a>`))).toEqual([]);
  });

  it("refuses the other ways a site component can write such a link", () => {
    const links = [
      `<VPButton link="/PROVENANCE" text="Where" />`,
      `<a href='/PROVENANCE'>where</a>`,
      `<a href=/PROVENANCE>where</a>`,
      `<a :href="{ path: '/PROVENANCE' }">where</a>`,
      `<a v-bind:href="'/PROVENANCE'">where</a>`,
    ];
    for (const line of links) {
      expect(rulesOf(path, component(`  ${line}`))).toEqual(["docs-link"]);
    }
    expect(checkText(path, component(`  <a\n    href=\n    "/PROVENANCE"\n  >where</a>`))).toEqual([
      expect.objectContaining({ line: 8, rule: "docs-link" }),
    ]);
    for (const data of [
      `{ href: "/PROVENANCE" }`,
      `{ link: "/PROVENANCE" }`,
      `{ to: \`../PROVENANCE\` }`,
    ]) {
      expect(rulesOf(path, component("  <p>x</p>", `const route = ${data};`))).toEqual([
        "docs-link",
      ]);
    }
  });

  it("refuses a link prop the quoted-string rule does not see", () => {
    for (const line of [
      `<VPButton link=/PROVENANCE />`,
      `<VPButton link="/guides/PROVENANCE" />`,
    ]) {
      expect(rulesOf(path, component(`  ${line}`))).toEqual(["docs-link"]);
    }
  });

  it("refuses such a link anywhere in a quoted string of a site component", () => {
    for (const data of [
      `"https://example.com/x/blob/main/PROVENANCE.md"`,
      `"/reference/PROVENANCE"`,
      "`${base}/PROVENANCE`",
      `"../PROVENANCE#formats"`,
    ]) {
      expect(rulesOf(path, component("  <p>x</p>", `const page = ${data};`))).toEqual([
        "docs-link",
      ]);
    }
    expect(
      checkText(
        path,
        component(`  <a\n    href=\n    "https://example.com/x/PROVENANCE.md"\n  >x</a>`),
      ),
    ).toEqual([expect.objectContaining({ line: 8, rule: "docs-link" })]);
  });

  it("does not take the word PROVENANCE in prose for a link", () => {
    for (const data of [`"PROVENANCE rows cite the manual"`, `"See the PROVENANCE register"`]) {
      expect(rulesOf(path, component("  <p>x</p>", `const note = ${data};`))).toEqual([]);
    }
  });

  it("takes a link to a page or an image for no link to the register", () => {
    const fine = [
      `<img src="/img/provenance-chart.png" alt="A chart" />`,
      `<a href="/guide/getting-started">start</a>`,
    ];
    for (const line of fine) {
      expect(rulesOf(path, component(`  ${line}`))).toEqual([]);
    }
  });
});

describe("scannedPaths", () => {
  it("scans a Vue component", () => {
    expect(
      scannedPaths(["docs/site/.vitepress/theme/journal-trace.vue", "a.png", "a.vuex", "vue"]),
    ).toEqual(["docs/site/.vitepress/theme/journal-trace.vue"]);
  });

  it("scans every tracked text file, journal fixtures included", () => {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
    const scanned = scannedPaths(tracked);
    const journals = tracked.filter((path) => path.endsWith(".journal"));
    expect(journals).toContain("packages/cli/fixtures/frontmatter/personal.journal");
    expect(scanned).toEqual(expect.arrayContaining(journals));
    expect(scanned).toEqual(
      expect.arrayContaining(["AGENTS.md", "package.json", ".githooks/pre-push"]),
    );
    expect(scanned).not.toContain("pnpm-lock.yaml");
    expect(scanned).not.toContain("LICENSE");
  });
});

describe("checkCommitMessage", () => {
  const body = "\nThe reason the change was made.\n";

  it("accepts a Conventional Commits subject with a body", () => {
    expect(checkCommitMessage(`feat(core): read price directives${body}`)).toEqual([]);
    expect(checkCommitMessage(`fix!: refuse an empty account${body}`)).toEqual([]);
  });

  it("refuses a subject that is not a Conventional Commit", () => {
    expect(checkCommitMessage(`Read price directives${body}`)).toEqual([
      expect.objectContaining({ line: 1, rule: "commit-subject" }),
    ]);
  });

  it("refuses a message with no body, ignoring git's comment lines", () => {
    expect(checkCommitMessage("docs: tidy\n\n# Please enter the commit message\n")).toEqual([
      expect.objectContaining({ rule: "commit-body" }),
    ]);
  });

  it("scans the message text with the prose rules", () => {
    expect(
      checkCommitMessage(`docs: tidy\n\nThe behavior moved to ${usersPath}.\n`).map(
        (finding) => finding.rule,
      ),
    ).toEqual(["local-path", "spelling"]);
  });

  it("stops at git's scissors line", () => {
    const scissors = "# ------------------------ >8 ------------------------";
    expect(checkCommitMessage(`docs: tidy${body}${scissors}\n+ it${curlyApostrophe}s\n`)).toEqual(
      [],
    );
  });
});
