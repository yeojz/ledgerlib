# ledgerlib

The plain npm name of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. This package holds no code of its own: it runs the `ledgerlib` command-line tool from [`@ledgerlib/cli`](https://github.com/yeojz/ledgerlib/tree/main/packages/cli), at the same version.

It is a program, not a library: it exports nothing to import. It needs Node.js 24.3 or later.

## Usage

Run the tool without installing it. With `personal.journal` in the current folder:

```sh
npx ledgerlib balance personal.journal
```

The [`@ledgerlib/cli` README](https://github.com/yeojz/ledgerlib/tree/main/packages/cli#readme) covers the commands and options.

## Install

To keep the tool, install `@ledgerlib/cli`, which puts the same `ledgerlib` on your `PATH`:

```sh
npm install --global @ledgerlib/cli
```

Install one of the two packages globally, not both: npm refuses the second, because both provide the command `ledgerlib`.

A program of your own uses the libraries instead, such as [`@ledgerlib/orchestrator`](https://github.com/yeojz/ledgerlib/tree/main/packages/orchestrator) or [`@ledgerlib/core`](https://github.com/yeojz/ledgerlib/tree/main/packages/core).

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
