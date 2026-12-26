/*
 * The config inputs of the cross-revision run for the config file as ledgerlib lines:
 * each is a folder with a journal and a config file the command-line tool reads with --config.
 * Both revisions read the same files.
 */

/** One config input: the files both revisions read, and its config file. */
export type ConfigInput = {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly config: string;
};

/** The file name of every config input's config file, read with --config by both revisions. */
export const configFileName = "config.ledgerlib";

const opening =
  "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n\n2024-01-03 Lunch\n    Expenses:Food  12.00 USD\n    Assets:Bank:Checking\n";

/** A plugin factory whose plugin has one option and nothing else, so loading it changes no report. */
const payeesPlugin =
  'export default (ledgerlib) =>\n  ledgerlib.definePlugin({\n    name: "payees",\n    options: { names: ["top"], apply: (raw) => ({ value: raw, store: () => undefined }) },\n  });\n';

/** The plugin as an installed package beside the config file, and as a file a ./ import names. */
const payeesFiles: Readonly<Record<string, string>> = {
  "node_modules/@example.com/ledgerlib-payees/package.json": `${JSON.stringify(
    {
      name: "@example.com/ledgerlib-payees",
      version: "1.0.0",
      private: true,
      type: "module",
      exports: "./index.js",
    },
    null,
    2,
  )}\n`,
  "node_modules/@example.com/ledgerlib-payees/index.js": payeesPlugin,
  "payees.mjs": payeesPlugin,
};

/** A journal that needs the payees plugin, so a config that fails to load it is a missing-plugin error. */
const usesPayees = `#ledgerlib plugin uses payees\n\n${opening}`;

const lines = (...each: readonly string[]): string => `${each.join("\n")}\n`;

/** Every config input, in a fixed order. */
export function configCoverage(): readonly ConfigInput[] {
  return [
    {
      name: "import-package",
      files: { ...payeesFiles, "main.journal": usesPayees },
      config: lines("#ledgerlib plugin import @example.com/ledgerlib-payees"),
    },
    {
      name: "import-file",
      files: { ...payeesFiles, "main.journal": usesPayees },
      config: lines("; the plugin beside this file", "#ledgerlib plugin import ./payees.mjs"),
    },
    {
      name: "disable",
      files: { "main.journal": opening },
      config: lines("#ledgerlib plugin disable instruments", "#ledgerlib plugin disable lots"),
    },
    {
      name: "set",
      files: { "main.journal": opening },
      config: lines(
        "#ledgerlib rule accounts/undeclared-account warning",
        "#ledgerlib set mcp timeout 60",
        '#ledgerlib set mcp extensions [".journal"]',
      ),
    },
    {
      name: "refused",
      files: { "main.journal": opening },
      config: lines("#ledgerlib plugin disable pricse"),
    },
    {
      name: "replaced-options",
      files: {
        ...payeesFiles,
        "main.journal": `#ledgerlib option payees top 3\n#ledgerlib option payees order "name"\n\n${opening}`,
      },
      config: lines(
        "#ledgerlib plugin import @example.com/ledgerlib-payees",
        "#ledgerlib option payees top 2",
      ),
    },
  ];
}
