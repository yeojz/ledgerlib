# Composing plugins in a program

**In short:** a program does not read a config file. It builds the same kind of config in code, a list of plugins with their rules and options, and hands it to the plugin host.

This page is for someone writing a program that uses the library. To choose plugins for the command-line tool or the MCP server, see [Config](configuration.md).

A program that uses the library builds a plugin host from a code config. `createHost` takes a config, and `defineConfig` returns its argument unchanged, so an editor can check it. The command-line tool builds the same kind of config from the config file's lines.

| Field         | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins`     | The plugins to load. Refused: a plugin named twice, a name that is not lowercase letters, digits and single hyphens, the reserved names `core`, `syntax` and `include`, a rule id written differently, two plugins claiming one directive keyword or report name, a missing required plugin, and a cycle of requirements.                                                                                                                                                                                                     |
| `rules`       | Optional. A severity for a rule of a loaded plugin, written `"<plugin>/<rule>": "error" \| "warning" \| "off"`. Core codes such as `core/unclaimed-directive` and `core/frontmatter-*` also work. Any other key is refused, and so is a severity below a rule's floor, the lowest its owner allows because ledgerlib would otherwise read some journals differently from ledger.                                                                                                                                              |
| `decimalsMax` | Optional. The decimals cap of report rows, for values whose decimals never end, a whole number from 0 to 18; 5 when left out. Any other value is refused.                                                                                                                                                                                                                                                                                                                                                                     |
| `options`     | Optional. Options for plugins, keyed by plugin name. For a plugin listed here they replace the journal's frontmatter options in every journal of the run, with a `core/frontmatter-replaced-option` warning on each journal option line they replace; a plugin whose options are journal-only, such as `prices` or `format`, is refused. A plugin whose options are config-only, such as `journal-references`, reads them only here, with a `core/frontmatter-config-only-option` warning on each journal option line for it. |

`createHost` throws a `HostConfigError` listing every issue, and listing apart, as `lowered`, those that set a rule below its floor. An issue in the options the config set stops `host.run` with a `ConfigOptionsError`, because there is no ledgerlib line to report it on. Severities set here apply to every journal; a journal's frontmatter may only make a rule stricter for itself.

A program that finds mistakes of its own before the run, as ledgerlib's orchestrator does for include lines, declares their rules beside the config: `createHost(config, { hostRules })`, keyed by an owner that must be the reserved name `include`, the one the core does not report under itself, then rule ids, each with a description and a default severity. It passes what it found as `raised` in the journal set, each `{ journal, code, span, message }`, and the host reports each at the severity the config and the journal's frontmatter give that rule. No other owner can be added: any other name throws. The orchestrator already takes `include` for its `include/*` rules, so a program that calls the orchestrator has no owner of its own to add. `host.rules` lists every rule the plugins and the program declared, with its default. A setting of `"off"` or `"warning"` changes only what is reported: the program still does what it does.

This builds a host with what the `balance` report needs, turns on the undeclared-account check, and runs one journal.

```ts
import { createHost, defineConfig, parse } from "@ledgerlib/core";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesPlugin,
  pricesPlugin,
  tagsPlugin,
} from "@ledgerlib/plugins";

const personal = `2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries         20.00 USD
    Assets:Bank:Checking
`;

const config = defineConfig({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    tagsPlugin,
    balancePlugin,
  ],
  rules: { "accounts/undeclared-account": "warning" },
});

const host = createHost(config);
const { tables } = parse(personal);
const result = await host.run({
  focus: "personal",
  journals: new Map([["personal", tables]]),
});

for (const { journal, severity, code, message } of result.diagnostics) {
  console.log(`${journal}: ${severity}: ${message} [${code}]`);
}
process.stdout.write(result.report("balance", []).text);
```

It prints:

```text
personal: warning: The account "Assets:Bank:Checking" is used but never declared. Add "account Assets:Bank:Checking" above its first use, or check the account name for a typo. [accounts/undeclared-account]
personal: warning: The account "Income:Salary" is used but never declared. Add "account Income:Salary" above its first use, or check the account name for a typo. [accounts/undeclared-account]
personal: warning: The account "Expenses:Groceries" is used but never declared. Add "account Expenses:Groceries" above its first use, or check the account name for a typo. [accounts/undeclared-account]
          980.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

`focus` names the journal the report is about; see [Journal sets](../extensions/journal-sets.md).

## Why config is data

A journal may be written by someone other than the person who runs it, so evaluating a journal must not run anything it chooses. A journal can name plugins in its frontmatter, and the host refuses to run it when one is not loaded, but it cannot cause code to load. The config file can only name plugins, never hold their code. Running the tool in a folder, or naming a file with `--config`, is the choice to trust that file and the plugins it imports, in the way running a script from a package is.
