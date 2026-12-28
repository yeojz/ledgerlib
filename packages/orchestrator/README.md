# @ledgerlib/orchestrator

The orchestrator of [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. It reads journals from a journal store, runs the core and the plugins over them, and answers every request with one response: whether it worked, the report as text and as rows, the diagnostics, and the files it read. The command-line tool and the MCP server are built on it, and a program of your own calls it the same way.

It is a library. It imports no Node.js built-in, so it runs in Node.js, a browser or an edge function.

## Install

```sh
npm install @ledgerlib/orchestrator @ledgerlib/store @ledgerlib/core
```

`@ledgerlib/core` is a peer dependency. [`@ledgerlib/store`](https://github.com/yeojz/ledgerlib/tree/main/packages/store) gives the memory store the example uses; [`@ledgerlib/fs-node`](https://github.com/yeojz/ledgerlib/tree/main/packages/fs-node) gives a store over a folder on disk.

## Usage

```ts
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore } from "@ledgerlib/store";

const store = createMemoryStore({
  "home.journal": `2024-02-01 * Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
`,
});
const orchestrator = createOrchestrator({
  store,
  config: builtinConfig,
  now: () => new Date("2024-03-01T00:00:00Z"),
});

const answer = await orchestrator.balance({
  journals: [{ name: "home", address: "home.journal" }],
});
console.log(answer.ok);
console.log(answer.output);
console.log(JSON.stringify(answer.rows));
```

It prints:

```text
true
          -45.00 SGD  Assets:Bank:Checking
           45.00 SGD  Expenses:Groceries
--------------------
                   0

[{"kind":"account","account":"Assets:Bank:Checking","depth":0,"amounts":[{"commodity":"SGD","quantity":"-45.00"}]},{"kind":"account","account":"Expenses:Groceries","depth":0,"amounts":[{"commodity":"SGD","quantity":"45.00"}]},{"kind":"grand-total","amounts":[]}]
```

`builtinConfig` runs every built-in plugin, as the command-line tool does when it finds no config file. An orchestrator built with a store that can write and a `newUuid` function also has the write methods: append or replace a transaction, declare an account or a commodity, and give transactions uuids. A write is refused when it would leave an error in the journal.

The response type is named `Response`; in a module that imports it, that name hides the global `Response` type, so import it under another name where both are needed.

## Entry points

| Entry                              | What it holds                                                                              | Promised from one version to the next                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `@ledgerlib/orchestrator`          | `createOrchestrator`, `builtinConfig` and `builtinPlugins`, the request and response types | yes                                                               |
| `@ledgerlib/orchestrator/internal` | helpers the other ledgerlib packages share with the orchestrator                           | no: it may change in any release, so a program does not import it |

## Documentation

- [The orchestrator](https://github.com/yeojz/ledgerlib/blob/main/docs/site/orchestrator/index.md): reading, writing, journal stores and running in a browser, with examples a test runs.
- [The response](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/response.md): every field of an answer.
- [Config](https://github.com/yeojz/ledgerlib/blob/main/docs/site/reference/configuration.md): choosing plugins, options and rule severities.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
