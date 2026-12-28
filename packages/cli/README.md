# @ledgerlib/cli

The `ledgerlib` command-line tool, from [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. It checks a journal, prints reports such as `balance`, `register` and `budget`, and tidies a file with `format`. Every journal it accepts stays valid ledger input.

It is a program, not a library: it exports nothing to import. It needs Node.js 24.3 or later.

## Install

```sh
npm install --global @ledgerlib/cli
```

This puts `ledgerlib` on your `PATH`.

## Usage

```sh
ledgerlib <command> <file> [pattern...]
ledgerlib <command> -j name=path [-j name=path...] [pattern...]
ledgerlib plugins
```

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

A mistake in the journal is printed with its file, line and a code, and the command exits with status 1. `ledgerlib --help` lists every command and option.

## Commands

| Command                                                                                           | What it does                                                        |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [`format`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/format.md)             | Print a journal back, or list its diagnostics                       |
| [`uuid`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/uuid.md)                 | Print a journal with a uuid added to each transaction that has none |
| [`balance`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/balance.md)           | Total every account, with parent totals                             |
| [`register`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/register.md)         | List postings with a running total                                  |
| [`budget`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/budget.md)             | Each budgeted account's actual amount beside its budget             |
| [`lots`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/lots.md)                 | Open lots, disposals and realised gain                              |
| [`instruments`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/instruments.md)   | Deposits, bills and bonds with accrued interest                     |
| [`transactions`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/transactions.md) | Each transaction with its line, date, payee and uuid                |
| [`print`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/print.md)               | Print the transactions a pattern or a period selects                |
| [`plugins`](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/plugins.md)           | The config in use and the plugins it loads                          |

With `--json`, a report prints one JSON object, the same response the MCP server answers with. A config file, `config.ledgerlib`, chooses the plugins, their options and rule severities; without one, every built-in plugin runs.

## Documentation

- [Getting started](https://github.com/yeojz/ledgerlib/blob/main/docs/site/guide/getting-started.md): a first journal, its first reports and what a mistake looks like.
- [Commands](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/index.md): every command's options, exit statuses and JSON answer.
- [Config](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/configuration.md): the config file and its lines.
- [Compatibility with ledger](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/compatibility.md): what matches ledger and what differs.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
