# @ledgerlib/store

The journal store contract of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. A journal store is where the orchestrator reads and writes journals by address. This package holds what every store shares: the store types, `JournalStoreError` and its codes, the include path grammar, the version token, a memory store, and the cases every store must pass.

It is a library. It imports no other package, not even the core, so a store written for another host depends on it alone, and it runs in Node.js, a browser or an edge function.

## Install

```sh
npm install @ledgerlib/store
```

## Usage

`createMemoryStore` holds journals as text, keyed by address. A write names the version it read, so a change made in between is refused rather than overwritten:

```ts
import { createMemoryStore, isJournalStoreError } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal":
    "2024-02-01 * Example Grocer\n    Expenses:Groceries  45.00 SGD\n    Assets:Bank:Checking\n",
});

const read = await store.read("home.journal");
const text = `${read.text}\n2024-02-03 * Example Bakery\n    Expenses:Groceries  5.00 SGD\n    Assets:Bank:Checking\n`;

// A write names the version it read, so a change made in between is refused rather than lost.
const written = await store.write({ address: read.address, text, expectedVersion: read.version });
console.log(written.version !== read.version);

try {
  await store.write({ address: read.address, text, expectedVersion: read.version });
} catch (error) {
  console.log(isJournalStoreError(error) ? error.code : error);
}
```

It prints:

```text
true
journal/moved
```

A store of your own is an object with `read`, `list`, `resolveInclude` and, to be written to, `write`; the `JournalSource` and `JournalStore` types describe them. [`@ledgerlib/fs-node`](https://github.com/yeojz/ledgerlib/tree/main/packages/fs-node) gives a store over a folder on disk, and [`@ledgerlib/orchestrator`](https://github.com/yeojz/ledgerlib/tree/main/packages/orchestrator) reads and writes through any of them.

## Entry points

| Entry                       | What it holds                                                                                                            | Promised from one version to the next |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `@ledgerlib/store`          | the store types, `JournalStoreError`, the include path grammar, `versionOfText` and `createMemoryStore`                  | yes                                   |
| `@ledgerlib/store/contract` | `runStoreContract`, which runs the cases every store must pass against a store you build and answers the cases it failed | yes                                   |

## Documentation

- [Journal stores](https://github.com/yeojz/ledgerlib/blob/main/docs/site/orchestrator/stores.md): the memory store, the file store and a store of your own, with examples a test runs.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
