import { describe, expect, it } from "vitest";
import { parse } from "../parser/parser.js";
import { definePlugin } from "./define-plugin.js";
import { readJournalOptions } from "./host.js";
import { defineService } from "./keys.js";
import { defineOptions } from "./options.js";

const widthKey = defineService<{ readonly width: number }>("layout/options");
const otherKey = defineService<{ readonly width: number }>("layout/other");
const transaction = "2024-01-01 Opening\n    Assets:Bank:Checking  10 USD\n    Equity:Opening\n";

const layoutPlugin = definePlugin({
  name: "layout",
  rules: {
    "invalid-width": { description: "The width is not a whole number.", severity: "error" },
  },
  options: defineOptions(
    widthKey,
    ["width"],
    (raw, context) => {
      if (raw.width === undefined) {
        return { width: 4 };
      }
      if (typeof raw.width !== "number") {
        context.diagnose("invalid-width", "width must be a whole number");
        return { width: 4 };
      }
      return { width: raw.width };
    },
    { journalOnly: true },
  ),
});

const read = (source: string) =>
  readJournalOptions({ journalName: "home", tables: parse(source).tables }, layoutPlugin, widthKey);

describe("readJournalOptions", () => {
  it("hands the options hook only the journal's name, its own name as the run's, and diagnose", () => {
    const seen: unknown[] = [];
    const watched = definePlugin({
      name: "layout",
      options: defineOptions(widthKey, ["width"], (_raw, context) => {
        seen.push([
          Reflect.ownKeys(context).toSorted(),
          context.journalName,
          [...context.journalNames],
        ]);
        return { width: 4 };
      }),
    });
    readJournalOptions(
      { journalName: "home", tables: parse(transaction).tables },
      watched,
      widthKey,
    );
    expect(seen).toEqual([[["diagnose", "journalName", "journalNames"], "home", ["home"]]]);
  });

  it("reads the plugin's options from the journal's frontmatter", () => {
    expect(read("#ledgerlib option layout width 2\n" + transaction)).toEqual({
      listed: true,
      value: { width: 2 },
      diagnostics: [],
    });
  });

  it("gives the plugin's defaults and says it is not listed when the journal has no ledgerlib lines", () => {
    expect(read(transaction)).toEqual({ listed: false, value: { width: 4 }, diagnostics: [] });
  });

  it("says it is not listed when the lines name only other plugins", () => {
    const source = "#ledgerlib plugin uses prices\n#ledgerlib rule prices/x error\n";
    expect(read(source)).toEqual({ listed: false, value: { width: 4 }, diagnostics: [] });
  });

  it("reports the plugin's own issues on its option line at the rule's severity", () => {
    const source = '#ledgerlib option layout width "wide"\n';
    expect(read(source)).toEqual({
      listed: true,
      value: { width: 4 },
      diagnostics: [
        {
          code: "layout/invalid-width",
          severity: "error",
          message: "width must be a whole number",
          span: { start: 0, end: source.length - 1 },
        },
      ],
    });
  });

  it("reports a key the plugin does not declare as core/unknown-option", () => {
    const result = read("#ledgerlib option layout colour 1\n");
    expect(result.diagnostics.map(({ code, message }) => `${code}: ${message}`)).toEqual([
      'core/unknown-option: The plugin "layout" has no option "colour". Remove it; its options are: "width".',
    ]);
  });

  it("reports a line it cannot read, and reads the defaults", () => {
    const result = read("#ledgerlib option layout width wide\n");
    expect(result.listed).toBe(false);
    expect(result.value).toEqual({ width: 4 });
    expect(result.diagnostics.map(({ code }) => code)).toEqual(["core/frontmatter-invalid-value"]);
  });

  it("lets the frontmatter tighten the plugin's rule", () => {
    const loose = definePlugin({
      ...layoutPlugin,
      rules: {
        "invalid-width": { description: "The width is not a whole number.", severity: "warning" },
      },
    });
    const source =
      '#ledgerlib option layout width "wide"\n#ledgerlib rule layout/invalid-width error\n';
    const result = readJournalOptions(
      { journalName: "home", tables: parse(source).tables },
      loose,
      widthKey,
    );
    expect(result.diagnostics.map(({ severity }) => severity)).toEqual(["error"]);
  });

  it("warns that the frontmatter cannot loosen the plugin's rule, and keeps its severity", () => {
    const source =
      '#ledgerlib option layout width "wide"\n#ledgerlib rule layout/invalid-width off\n#ledgerlib rule prices/x off\n';
    expect(read(source).diagnostics.map(({ code, severity }) => `${severity} ${code}`)).toEqual([
      "warning core/frontmatter-loosened-rule",
      "error layout/invalid-width",
    ]);
  });

  it("gives no value for a plugin without an options hook, or one stored under another key", () => {
    const { tables } = parse(transaction);
    expect(
      readJournalOptions({ journalName: "home", tables }, definePlugin({ name: "plain" }), widthKey)
        .value,
    ).toBeUndefined();
    expect(readJournalOptions({ journalName: "home", tables }, layoutPlugin, otherKey).value).toBe(
      undefined,
    );
  });
});
