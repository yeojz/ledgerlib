# Getting started

Go from installing ledgerlib to your first balance and register.

## Install

Install the command-line tool from npm. You need Node.js 24.3 or later.

```sh
npm install --global @ledgerlib/cli
```

This puts `ledgerlib` on your `PATH`, the name every other page uses.

### From a clone

To run ledgerlib from a clone of the repository instead, you need Node 24.3 or later and pnpm 12.30.1, the versions in the repository's `package.json`.

```sh
git clone https://github.com/yeojz/ledgerlib.git
cd ledgerlib
pnpm install
pnpm build
```

The build writes the command-line tool to `packages/cli/dist/bin.js`. Other pages write `ledgerlib` for `node packages/cli/dist/bin.js`. To make that name work in the current shell, run this from the root of the clone, where `$PWD` is the clone:

```sh
alias ledgerlib="node $PWD/packages/cli/dist/bin.js"
```

Do not copy that line into `~/.zshrc`: a later shell expands `$PWD` to its own starting directory and the alias breaks. For a saved alias, write the clone's absolute path (`pwd` in its root) into the line, quoted so a path with spaces works:

```sh
alias ledgerlib="node '/path/to/ledgerlib/packages/cli/dist/bin.js'"
```

## Write a first journal

A journal is a plain text file. Each transaction has a date, a `*` for cleared, a payee, and postings that add up to zero; one posting leaves its amount out and takes up the difference.

```text
2024-01-05 * Employer
    Assets:Bank:Checking    3,000.00 USD
    Income:Salary
```

::: details Full journal: `personal.journal`
```ledgerlib-journal personal.journal

```
:::

Check that it parses with `ledgerlib format personal.journal`, which prints it back unchanged. See [Journal syntax](journal-syntax.md) and [format](../commands/format.md).

## Your first balance

`balance` prints each account's balance, with a total for each parent account.

```ledgerlib-run balance-personal
ledgerlib balance personal.journal
```

The last line is the sum of everything, `0` because every transaction balanced. See [balance](../commands/balance.md).

## Your first register

`register` prints each posting in journal order, with a running total.

```ledgerlib-run register-personal
ledgerlib register personal.journal
```

See [register](../commands/register.md).

## What a mistake looks like

A diagnostic goes to stderr as `file:line:column: severity: message [code]`. An error stops the report and the command exits with status 1. Here the grocery posting is 50.00 and the payment is 45.00.

Full journal: `unbalanced.journal`

```ledgerlib-journal unbalanced.journal

```

```ledgerlib-run balance-unbalanced exits-1
ledgerlib balance unbalanced.journal
```

`format` only checks syntax, so it accepts this journal; the reports run the [`balancing`](../plugins/balancing.md) plugin. Every code is listed on [Diagnostics](../reference/diagnostics.md).

## Where next

| Section                                        | What is in it                                          |
| ---------------------------------------------- | ------------------------------------------------------ |
| [Journal syntax](journal-syntax.md)            | The grammar and what is refused                        |
| [Use cases](../use-cases/index.md)             | Ways to keep accounts, from journal to reports         |
| [Commands](../commands/index.md)               | Every command and the MCP server                       |
| [Basic features](../features/index.md)         | Behaviour ledger has, so ledger reads the same journal |
| [ledgerlib extensions](../extensions/index.md) | Additions that ledger ignores                          |
| [In a program](../orchestrator/index.md)       | Calling the orchestrator from a program of your own    |
| [Plugins](../plugins/index.md)                 | The plugins the command-line tool loads by default     |
| [Reference](../reference/index.md)             | Diagnostics, config, writing a plugin, the response    |
