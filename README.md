<p align="center"><img src="docs/site/public/ledgerlib.svg" alt="" width="128" height="128"></p>

# ledgerlib

ledgerlib is a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. A core parser reads a journal into tables, and plugins balance its transactions, value its commodities, book its lots and answer reports such as balance and register. Every journal ledgerlib accepts stays valid ledger input. A command-line tool and an MCP server are built on its libraries, and the packages table shows where each runs.

Status: pre-alpha.

## Packages

| Package                                                        | Kind    | What it is                                                                                          | Runs on                |
| -------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------- | ---------------------- |
| [`@ledgerlib/cli`](./packages/cli/README.md)                   | program | The `ledgerlib` command-line tool: checks a journal, prints reports and tidies a file               | Node.js 24.3 or later  |
| [`ledgerlib`](./packages/ledgerlib/README.md)                  | program | The plain npm name, so that `npx ledgerlib` runs the command-line tool                              | Node.js 24.3 or later  |
| [`@ledgerlib/mcp`](./packages/mcp/README.md)                   | program | The `ledgerlib-mcp` server, which lets an MCP client read reports and write to journals in a folder | Node.js 24.3 or later  |
| [`@ledgerlib/core`](./packages/core/README.md)                 | library | The parser into tables, and the plugin host                                                         | any JavaScript runtime |
| [`@ledgerlib/plugins`](./packages/plugins/README.md)           | library | The built-in plugins, from balancing to every report                                                | any JavaScript runtime |
| [`@ledgerlib/orchestrator`](./packages/orchestrator/README.md) | library | Runs the core and the plugins over journals from a store, and answers with one response             | any JavaScript runtime |
| [`@ledgerlib/store`](./packages/store/README.md)               | library | The journal store contract, and a memory store                                                      | any JavaScript runtime |
| [`@ledgerlib/fs-node`](./packages/fs-node/README.md)           | library | A journal store over a folder on disk                                                               | Node.js 24.3 or later  |

## Install

Install the command-line tool from npm, and each library package by its name, as its README shows.

```sh
npm install --global @ledgerlib/cli
```

### From the repository

You need Node.js 24.3 or later and the pnpm version pinned in `package.json`. Clone the repository, build it, and name the command-line tool for the current shell:

```sh
git clone https://github.com/yeojz/ledgerlib.git
cd ledgerlib
pnpm install
pnpm build
alias ledgerlib="node $PWD/packages/cli/dist/bin.js"
```

## A first balance

Write a journal, `personal.journal`:

```text
account Assets:Bank:Checking
account Equity:Opening
account Income:Salary
account Expenses:Groceries
account Expenses:Rent

2024-01-01 * Opening balance
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-05 * Employer
    Assets:Bank:Checking    3,000.00 USD
    Income:Salary

2024-01-07 * Grocery store
    Expenses:Groceries    50.00 USD
    Assets:Bank:Checking

2024-01-10 * Landlord
    Expenses:Rent    1,200.00 USD
    Assets:Bank:Checking
```

Then ask for its balance:

```sh
ledgerlib balance personal.journal
```

```text
        2,750.00 USD  Assets:Bank:Checking
       -1,000.00 USD  Equity:Opening
        1,250.00 USD  Expenses
           50.00 USD    Groceries
        1,200.00 USD    Rent
       -3,000.00 USD  Income:Salary
--------------------
                   0
```

## Documentation

| Page                                                                | What it covers                                                               |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [Getting started](./docs/site/guide/getting-started.md)             | Write a first journal and run a spending report                              |
| [Use cases](./docs/site/use-cases/index.md)                         | Ways to keep accounts, from journal to reports                               |
| [Commands](./docs/site/commands/index.md)                           | Each command, the MCP server, and what they answer                           |
| [Developers](./docs/site/developers/index.md)                       | Use ledgerlib from TypeScript, write a plugin or build from source           |
| [Writing a plugin](./docs/site/reference/writing-a-plugin.md)       | A column, rule, report or option of your own                                 |
| [Compatibility with ledger](./docs/site/reference/compatibility.md) | What matches ledger and what differs                                         |
| [CONTRIBUTING.md](./CONTRIBUTING.md)                                | Where behaviour comes from, the workflow, the toolchain and the architecture |

## Licence

Apache-2.0. See [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
