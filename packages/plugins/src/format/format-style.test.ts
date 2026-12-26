import { ConfigOptionsError, createHost, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { formatPlugin, readFormatStyle } from "./format.js";
import { formatStyleKey } from "./format-style.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";
import { optionLines } from "../../../core/test-support/ledgerlib-lines.js";

const frontmatter = (options: string) => optionLines("format", options);
const transaction = "2024-01-01 Opening\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n";

const styleOf = (source: string) => readFormatStyle(parse(source).tables, "home");
const issuesOf = (source: string) =>
  styleOf(source).diagnostics.map(
    ({ code, severity, message }) => `${severity} ${code}: ${message}`,
  );

describe("readFormatStyle", () => {
  it("finds no style in a journal whose frontmatter does not list format", () => {
    expect(styleOf(transaction)).toEqual({ style: undefined, diagnostics: [] });
    expect(styleOf(`${frontmatter("{}").replace("format", "prices")}${transaction}`)).toEqual({
      style: undefined,
      diagnostics: [],
    });
  });

  it("reads an empty object as a four-space indent with two spaces before each amount", () => {
    expect(styleOf(frontmatter("{}") + transaction)).toEqual({
      style: { indent: 4 },
      diagnostics: [],
    });
  });

  it("reads the indent and the amount column", () => {
    expect(styleOf(frontmatter('{ "indent": 2, "amount-column": 48 }')).style).toEqual({
      indent: 2,
      amountColumn: 48,
    });
  });

  it.each([
    ['"indent": 0', "0"],
    ['"indent": 9', "9"],
    ['"indent": 2.5', "2.5"],
    ['"indent": "4"', '"4"'],
    ['"indent": [4]', "a list"],
  ])("refuses %s and keeps the default indent", (option, shown) => {
    const source = frontmatter(`{ ${option} }`);
    expect(styleOf(source).style).toEqual({ indent: 4 });
    expect(issuesOf(source)).toEqual([
      `error format/invalid-option: The format option "indent" is ${shown}, which is not a whole number of spaces from 1 to 8. Write it as #ledgerlib option format indent 4.`,
    ]);
  });

  it.each([
    ['"amount-column": 0', "0"],
    ['"amount-column": 201', "201"],
    ['"amount-column": null', "null"],
    ['"amount-column": { "at": 48 }', "an object"],
  ])("refuses %s and puts two spaces before each amount", (option, shown) => {
    const source = frontmatter(`{ ${option} }`);
    expect(styleOf(source).style).toEqual({ indent: 4 });
    expect(issuesOf(source)).toEqual([
      `error format/invalid-option: The format option "amount-column" is ${shown}, which is not a column from 1 to 200. Write it as #ledgerlib option format amount-column 48, or remove the line to put two spaces before each amount.`,
    ]);
  });

  it("reports a key the style does not have", () => {
    expect(issuesOf(frontmatter('{ "width": 80 }'))).toEqual([
      'error core/unknown-option: The plugin "format" has no option "width". Remove it; its options are: "indent", "amount-column".',
    ]);
  });

  it("reports a line it cannot read and finds no style", () => {
    const source = "#ledgerlib option format indent four\n";
    expect(styleOf(source).style).toBeUndefined();
    expect(styleOf(source).diagnostics.map(({ code }) => code)).toEqual([
      "core/frontmatter-invalid-value",
    ]);
  });
});

const runFormat = (source: string, options?: Readonly<Record<string, unknown>>) =>
  createHost({
    plugins: [formatPlugin],
    ...(options === undefined ? {} : { options: { format: options } }),
  }).run(journalSetOf(new Map([["home", parse(source)]])));

describe("formatPlugin in a run", () => {
  it("provides the journal's style with the same validator", async () => {
    const result = await runFormat(
      frontmatter('{ "indent": 2, "amount-column": "wide" }') + transaction,
    );
    expect(result.use(formatStyleKey)).toEqual({ indent: 2 });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["format/invalid-option"]);
  });

  it("claims no directive and adds no diagnostic to a journal without a style", async () => {
    expect(formatPlugin.directives).toEqual({});
    expect(formatPlugin.reports).toEqual({});
    const result = await runFormat(transaction);
    expect(result.diagnostics).toEqual([]);
    expect(result.use(formatStyleKey)).toEqual({ indent: 4 });
  });

  it("refuses a style the configuration sets for the whole run", async () => {
    await expect(runFormat(transaction, { indent: 2 })).rejects.toBeInstanceOf(ConfigOptionsError);
  });
});
