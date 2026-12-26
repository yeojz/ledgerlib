# The orchestrator

The orchestrator, `@ledgerlib/orchestrator`, is the package the command-line tool and the MCP server are built on, and a program of your own can call it the same way. It opens journals through a journal store, runs the core and the plugins over them, and answers each request in a [response](../reference/response.md), the JSON the command-line tool's `--json` prints. It runs in your program's process: it sends nothing over a network and keeps no queue of its own.

Use it when a program needs a report's rows or needs to write to a journal. To read reports at a terminal, the [commands](../commands/index.md) give the same answers.

## Install

```sh
npm install @ledgerlib/orchestrator @ledgerlib/store @ledgerlib/core
```

`@ledgerlib/core` is a peer dependency. The file store is in `@ledgerlib/fs-node`; install it as well for a program that reads journals from disk.

### From a clone

To use the packages from a clone of the repository instead, clone it and build it, as [getting started](../guide/getting-started.md) does:

```sh
git clone https://github.com/yeojz/ledgerlib.git
cd ledgerlib
pnpm install
pnpm build
```

A program inside the clone then imports the built packages by name, as the examples on these pages do. Node runs a TypeScript file such as these examples directly, with `node first.ts`.

A program imports only the public entries: `@ledgerlib/core`, `@ledgerlib/plugins`, `@ledgerlib/orchestrator`, `@ledgerlib/store` and its `contract`, and `@ledgerlib/fs-node`. What a version promises covers only those. The orchestrator, the plugins and fs-node also each have an internal entry, such as `@ledgerlib/orchestrator/internal`, for what the packages share with each other; a program should not use it, and it may change in any release. The core's `columns` entry is documented for plugins, and its layout may change in any release too. The command-line tool and the MCP server are programs and export nothing.

## A first answer

<<< ./examples/first.ts

It prints:

<<< ./examples/first.out.txt

- `store` is where journals live. The memory store holds them as text; [Journal stores](stores.md) covers the file store and writing your own.
- `config` says which plugins run. `builtinConfig` runs every built-in plugin, as the command-line tool does when it finds no config file.
- `now` supplies the moment a valuation or the `instruments` report needs when the request gives none. A fixed date keeps an answer the same from day to day.
- Adding `newUuid`, with a store that can write, gives the orchestrator its write methods. See [Writing](writing.md).

Every answer has the type `Response`, which the package exports beside its request types. In a module that imports it, that name hides the global `Response` type, so a program that also uses the global type, such as one calling `fetch` or answering HTTP, imports it under another name:

```ts
import type { Response as LedgerResponse } from "@ledgerlib/orchestrator";
```

Each example on these pages is a file beside them. `pnpm typecheck` compiles it against the packages, and a test in `pnpm check` runs it and refuses an output shown here that it did not print.

## The pages

| Page                        | What it covers                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| [Reading](reading.md)       | Reports and listings, a request's journals, pages of rows, and the request issues a read answers |
| [Writing](writing.md)       | The write methods, versions, uuids, and the request issues a write answers                       |
| [Journal stores](stores.md) | The memory store, the file store, and a store of your own                                        |
| [In a browser](browser.md)  | What runs without Node.js, and which store to use there                                          |
