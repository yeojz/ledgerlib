# @ledgerlib/plugins

The built-in plugins of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. The core, [`@ledgerlib/core`](https://github.com/yeojz/ledgerlib/tree/main/packages/core), only parses; these plugins give a journal its meaning. They balance transactions, build the account tree, collect prices, book lots, check uuids and tags, and provide the reports.

It is a library. It imports no Node.js built-in, so it runs in Node.js, a browser or an edge function.

## Install

```sh
npm install @ledgerlib/plugins @ledgerlib/core
```

`@ledgerlib/core` is a peer dependency: install the version this package names.

## Plugins

Each plugin runs after the plugins it needs. A basic plugin provides behaviour ledger has; an extension adds behaviour ledger ignores.

| Plugin                                                                                                       | Export                    | Kind      | What it does                                                             | Needs                                                                  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------- | --------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| [`commodities`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/commodities.md)               | `commoditiesPlugin`       | Basic     | Reads the `commodity` directive and works out how each commodity prints. | Nothing                                                                |
| [`accounts`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/accounts.md)                     | `accountsPlugin`          | Basic     | Builds the tree of accounts.                                             | Nothing                                                                |
| [`balancing`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/balancing.md)                   | `balancingPlugin`         | Basic     | Fills in amounts and checks balance.                                     | `commodities`                                                          |
| [`journal-references`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/journal-references.md) | `journalReferencesPlugin` | Extension | Matches postings between journals.                                       | `accounts`, `balancing`                                                |
| [`budget`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/budget.md)                         | `budgetPlugin`            | Basic     | Checks each periodic transaction and provides the `budget` report.       | `balancing`, `accounts`, `commodities`                                 |
| [`tags`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/tags.md)                             | `tagsPlugin`              | Basic     | Reads the `tag` directive and comment tags.                              | Nothing                                                                |
| [`prices`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/prices.md)                         | `pricesPlugin`            | Basic     | Collects the prices valuation reads.                                     | `tags`                                                                 |
| [`uuid`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/uuid.md)                             | `uuidPlugin`              | Extension | Checks the uuid that names each transaction.                             | `tags`                                                                 |
| [`balance`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/balance.md)                       | `balancePlugin`           | Basic     | Provides the `balance` report.                                           | `balancing`, `accounts`, `journal-references`, `prices`, `commodities` |
| [`register`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/register.md)                     | `registerPlugin`          | Basic     | Provides the `register` report.                                          | `balancing`, `accounts`, `journal-references`, `prices`, `commodities` |
| [`lots`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/lots.md)                             | `lotsPlugin`              | Extension | Books sales against lots.                                                | `accounts`, `balancing`, `commodities`                                 |
| [`instruments`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/instruments.md)               | `instrumentsPlugin`       | Extension | Reports earnings on deposits, bills and bonds.                           | `accounts`, `balancing`, `lots`, `prices`, `commodities`               |
| [`format`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/format.md)                         | `formatPlugin`            | Extension | Reads the journal's formatter style.                                     | Nothing                                                                |
| [`print`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/print.md)                           | `printPlugin`             | Basic     | Provides the `print` report.                                             | `accounts`                                                             |

## Usage

A program builds a plugin host from the plugins it wants, with the core's `createHost`, and runs it over a journal. This one loads what the `balance` report needs and turns on the undeclared-account check:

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

To read journals from files or answer with JSON, the orchestrator, [`@ledgerlib/orchestrator`](https://github.com/yeojz/ledgerlib/tree/main/packages/orchestrator), runs every built-in plugin as `builtinConfig`.

## Entry points

| Entry                         | What it holds                                                                                                       | Promised from one version to the next                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `@ledgerlib/plugins`          | every plugin above, the keys of the plugin services they provide, amount helpers, `formatJournal` and `assignUuids` | yes                                                               |
| `@ledgerlib/plugins/internal` | helpers the other ledgerlib packages share with the plugins                                                         | no: it may change in any release, so a program does not import it |

## Documentation

- [Plugins](https://github.com/yeojz/ledgerlib/blob/main/docs/site/plugins/index.md): each plugin's rules, options and reports.
- [Composing plugins in a program](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/composing-plugins.md): the config a host takes.
- [Writing a plugin](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/writing-a-plugin.md): a plugin of your own beside these.
- [Diagnostics](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/diagnostics.md): every rule's code, with its meaning and fix.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
