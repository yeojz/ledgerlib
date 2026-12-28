# @ledgerlib/fs-node

The Node.js file store of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. `createFileStore` keeps journals as files in a folder on disk, follows their include lines there, and writes a file only at the version it read. It is the store the MCP server writes through.

It is a library, for Node.js 24.3 or later only. The other library packages run anywhere JavaScript runs; this one holds what needs a disk.

## Install

```sh
npm install @ledgerlib/fs-node @ledgerlib/orchestrator @ledgerlib/core
```

`@ledgerlib/core` is a peer dependency.

## Usage

`createFileStore` takes the folder and the file extensions to list; an address is a file's path within the folder. With `home.journal` in the current folder:

```text
2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
```

this program reads it through a file store:

```ts
import { createFileStore } from "@ledgerlib/fs-node";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";

// The folder this program runs in, holding home.journal.
const store = createFileStore(".", [".journal"]);
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const addresses = await orchestrator.journalAddresses();
console.log(JSON.stringify(addresses.rows));

const answer = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
process.stdout.write(answer.output);
```

It prints:

```text
[{"kind":"journal-address","address":"home.journal"}]
          -45.00 SGD  Assets:Bank:Checking
           45.00 SGD  Expenses:Groceries
--------------------
                   0
```

The store reads only inside its folder: a path or a symbolic link that leads outside it is refused.

A write holds a lock file beside the journal, `.<name>.lock`, from its last version check until its text is in place, so ledgerlib processes writing one journal take turns and none saves over another's change. An editor or another program that does not take the lock is caught only by that last check. [Writing to a journal from the MCP server](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/mcp-server/writing.md) says what holds on a network disk.

## Entry points

| Entry                         | What it holds                                                                                                   | Promised from one version to the next                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `@ledgerlib/fs-node`          | `createFileStore`                                                                                               | yes                                                               |
| `@ledgerlib/fs-node/internal` | finding and loading the config file and importing plugins, which the command-line tool and the MCP server share | no: it may change in any release, so a program does not import it |

## Documentation

- [Journal stores](https://github.com/yeojz/ledgerlib/blob/main/docs/site/orchestrator/stores.md): the file store beside the memory store and a store of your own.
- [Include lines](https://github.com/yeojz/ledgerlib/blob/main/docs/site/features/include.md): how a journal split into files is read and written.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
