# @ledgerlib/core

The core of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. It reads a journal into tables of rows and columns, reports syntax errors, and hosts the plugins that give those tables meaning. It computes nothing from the journal itself: balancing, prices, lots and every report are plugins, in [`@ledgerlib/plugins`](https://github.com/yeojz/ledgerlib/tree/main/packages/plugins).

It is a library. It imports no Node.js built-in, so it runs in Node.js, a browser or an edge function.

## Install

```sh
npm install @ledgerlib/core
```

## Usage

`parse` reads a journal's text into its tables and its syntax diagnostics. The tables list entries as views, which read their fields from the tables:

```ts
import { parse } from "@ledgerlib/core";

const { tables, diagnostics } = parse(`2024-01-05 * Grocery store
    Expenses:Groceries    50.00 USD
    Assets:Bank:Checking
`);

for (const transaction of tables.transactions) {
  console.log(transaction.payee);
  for (const posting of transaction.postings) {
    console.log(`  ${posting.account}`, posting.amount?.text ?? "(elided)");
  }
}
console.log(`${diagnostics.length} diagnostics`);
```

It prints:

```text
Grocery store
  Expenses:Groceries 50.00 USD
  Assets:Bank:Checking (elided)
0 diagnostics
```

`createHost` builds a plugin host from a config, a list of plugins with their rule severities and options, and runs it over one or more journals. [`@ledgerlib/plugins`](https://github.com/yeojz/ledgerlib/tree/main/packages/plugins) shows one, and `definePlugin` writes a plugin of your own.

## Entry points

| Entry                     | What it holds                                                                                                    | Promised from one version to the next                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@ledgerlib/core`         | `parse`, `parseParts`, the tables and views, frontmatter, the plugin host, `defineConfig` and the `define*` keys | yes                                                                                         |
| `@ledgerlib/core/columns` | the tables' raw columns and `viewsOf`, for plugins whose passes must be fast                                     | no: its layout may change in any release, so a plugin that imports it pins an exact version |

## Documentation

- [Writing a plugin](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/writing-a-plugin.md): the plugin interface, with an example.
- [The tables](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/tables.md): what a parsed journal looks like.
- [Composing plugins in a program](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/composing-plugins.md): building a config in code.
- [Journal syntax](https://github.com/yeojz/ledgerlib/blob/main/docs/site/guide/journal-syntax.md): what the core reads and what it refuses.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
