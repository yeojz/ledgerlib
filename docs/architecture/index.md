# Architecture

**In short:** your journal is a text file. The core reads it into tables, plugins give those tables meaning, and one orchestrator answers every question about them. The command-line tool and the MCP (Model Context Protocol) server both answer through that orchestrator, and so can a program of your own.

These notes are for someone changing how the packages fit together. [CONTRIBUTING.md](../../CONTRIBUTING.md) says where the code is. Someone writing a plugin or a program finds what they need on the site's reference pages, which these notes link.

| Page                                                                     | What it explains                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [Reading](reading.md)                                                    | What happens, step by step, when you ask for a report                   |
| [Writing](writing.md)                                                    | How the MCP server adds to a journal without breaking it                |
| [Parts](parts.md)                                                        | How a journal split by include lines is read and written                |
| [The tables](../site/reference/tables.md)                                | What a parsed journal looks like, on one small journal                  |
| [Writing a plugin](../site/reference/writing-a-plugin.md)                | The steps a plugin runs in, and what each hook receives                 |
| [The response](../site/reference/response.md)                            | The one shape every answer takes, and calling the orchestrator yourself |
| [Composing plugins in a program](../site/reference/composing-plugins.md) | Building a config in code, and why a config is data                     |

## One request, start to finish

Three words first.

- A **surface** is a way ledgerlib is offered to a person or a program: the command-line tool, the MCP server, or a program of your own that calls the orchestrator.
- A **journal store** is where the orchestrator reads and writes journals by address: a folder on disk, memory, or a store you write.
- The **orchestrator** is the one set of functions every surface calls. It runs in your program's own process and has no network layer: plugins provide plugin services during a run, and the orchestrator brings them together to answer a request.

When you run `ledgerlib balance personal.journal`, the command-line tool turns your words into a request and hands it to the orchestrator. The orchestrator asks the journal store for the journal's text and gives it to the core, which parses it into tables. The plugins run over the tables: they check them, and the plugin that provides the balance report writes it. The orchestrator puts the report and anything wrong with the journal into one answer, the [response](../site/reference/response.md), and the command-line tool prints it.

## One rule

Every surface, the command-line tool, the MCP server or a program of your own, calls one orchestrator, and only the orchestrator talks to the journal store and the core.

- The **core** is ledger's grammar. It parses a journal into rows and columns and reports syntax errors. It names every piece of syntax ledger reads and computes nothing from it. It has no printer, because a journal's text is the source its tables hold.
- The **plugins** are ledger's meaning. Every behaviour beyond parsing, from balancing to the balance report, is a plugin.
- The **orchestrator** reads journals from a journal store, runs the core and the plugins over them, and answers with a [response](../site/reference/response.md).

There is one exception to the rule. The command-line tool's `format` and `uuid` skip the orchestrator: they print one file from its own tables, with the plugins' `formatJournal` and `assignUuids`. They read that file alone. A file with an include line is printed with the line as written, and the tool says on standard error that the parts it reads were left alone.

## The pieces

Each piece and the package it lives in. [Packages and imports](#packages-and-imports) says where each package runs.

| Piece                                                         | Package                   |
| ------------------------------------------------------------- | ------------------------- |
| command-line tool                                             | `@ledgerlib/cli`          |
| MCP server, protocol thread                                   | `@ledgerlib/mcp`          |
| MCP server, orchestrator thread                               | `@ledgerlib/mcp`          |
| a program of your own                                         | yours                     |
| orchestrator: `createOrchestrator`                            | `@ledgerlib/orchestrator` |
| config file reader and builder, built-in plugins              | `@ledgerlib/orchestrator` |
| journal store types, refusals, include grammar, version token | `@ledgerlib/store`        |
| memory store, store contract                                  | `@ledgerlib/store`        |
| core: `parse`, `parseParts`, tables, views, plugin host       | `@ledgerlib/core`         |
| plugins                                                       | `@ledgerlib/plugins`      |
| config loader and plugin importer                             | `@ledgerlib/fs-node`      |
| file store                                                    | `@ledgerlib/fs-node`      |
| command-line tool's store, a journal source with no write     | `@ledgerlib/cli`          |
| a deployer's own store                                        | yours                     |

What moves between them:

| From                              | To                              | What goes, and what comes back                                     |
| --------------------------------- | ------------------------------- | ------------------------------------------------------------------ |
| MCP server, protocol thread       | MCP server, orchestrator thread | requests and responses as plain data, across the thread            |
| command-line tool                 | orchestrator                    | a request; a response                                              |
| MCP server, orchestrator thread   | orchestrator                    | a request; a response                                              |
| a program of your own             | orchestrator                    | a request; a response                                              |
| command-line tool                 | core                            | `format` and `uuid` only: text; tables                             |
| config loader and plugin importer | config file reader and builder  | the text of `config.ledgerlib`, and the imported plugins           |
| config file reader and builder    | orchestrator                    | the Config: plugins, options, rule severities                      |
| orchestrator                      | journal store                   | addresses, include lines, new text; text, versions, part addresses |
| orchestrator                      | core                            | each journal's parts; tables and syntax diagnostics                |
| orchestrator                      | core                            | a journal set; a run result                                        |
| core                              | plugins                         | hook contexts: tables, views, plugin services                      |
| plugins                           | core                            | columns, plugin services, diagnostics, report text and rows        |

The journal store is a contract: `read`, `list`, `resolveInclude` (with `assumePresent`) and a write at an expected version. The memory store, the file store, the command-line tool's store and a deployer's own store each implement it.

- **Surfaces.** The command-line tool builds a read-only orchestrator over its own store for each run. The MCP server's protocol thread holds a proxy of the orchestrator type that forwards each call to one long-lived worker thread, which builds the orchestrator over the file store with writes enabled and holds the run result cache. A program of your own calls `createOrchestrator({ store, config, now })`, adding `newUuid` with a store that can write to get the write methods.
- **The journal store** is the only thing that knows what an address means; its types are `JournalSource` and `JournalStore`. A store writes only at the version the caller read, so a change made in between is noticed, not overwritten. The contract has a package of its own, `@ledgerlib/store`, which imports nothing, not even the core, so a store written for another host depends on it alone. Every store ledgerlib ships passes one shared contract test, `runStoreContract` from `@ledgerlib/store/contract`. It needs no test library and answers the cases a store fails, so a store of your own can run it in its own tests. It checks that a read of an address with nothing there is refused as missing, that two reads with no write between give one version, and that the store lists sorted addresses it can read. It checks how include lines resolve. For a store that writes, it checks that a write lands only at the version read and answers the version the next read gives, that a write at a version that has moved is refused as moved and leaves the text as it was, that a create where a journal is already there and a write at a version where nothing is are refused as moved and change nothing, and that every change to the text, down to one line ending, changes the version. `resolveInclude` takes an optional `assumePresent`, an address to treat as holding an empty journal, so a write can ask whether an include line would read a part it is about to create; the store then names that address under `assumed` in its answer.
- **The config** is built once per orchestrator. The orchestrator holds the reader and builder of the config file and the built-in plugins: the reader parses `config.ledgerlib` with the core and reads its `#ledgerlib` lines with the core's frontmatter reader, which hands it the `plugin import`, `plugin disable`, `set` and `config` lines a journal does not read; a `config decimals-max` line becomes the config's `decimalsMax`, the decimals cap every report row's amounts are held to. fs-node finds the file, reads it from disk and imports the plugins it names, a `./` file only from inside the file's folder by real path, any other specifier as an installed package, refusing a package whose `peerDependencies` range for `@ledgerlib/core` excludes the core's `coreVersion` before running any of its code. A built-ins-only build, one compiled with the constant `LEDGERLIB_BUILD_BUILTINS_ONLY` set to true, refuses every import line before looking for its plugin. Each imported module's default export is a plugin factory, which the builder calls once with `ledgerlib`, the API `@ledgerlib/plugins` assembles from the core, its columns and the built-in plugins' keys, so an imported plugin uses the host's copy of every package wherever it is installed. See [Config](../site/reference/configuration.md) and [Importing plugins](../site/reference/importing-plugins.md).

## Packages and imports

The core, the plugins, the orchestrator and the store import no Node.js built-in and no fs-node, so they bundle for any JavaScript runtime. `pnpm check:imports` holds that line.

| Package        | Runs on                | Holds                                                                                                                            |
| -------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `core`         | any JavaScript runtime | the lexer and reader into tables, views, the parts tables, frontmatter, the plugin host, `defineConfig` and the `define*` keys   |
| `plugins`      | any JavaScript runtime | the built-in plugins, one folder each, and the helpers they share                                                                |
| `orchestrator` | any JavaScript runtime | `createOrchestrator`, the response and its diagnostics, the run result cache, the write path, the config file reader and builder |
| `store`        | any JavaScript runtime | the journal store's types and refusals, the include path grammar, the version token, the memory store and the store contract     |
| `fs-node`      | Node.js                | the file store, include resolution on a disk, finding and loading the config file, importing plugins from files and packages     |
| `cli`          | Node.js                | the `ledgerlib` binary, its store, argument reading and response rendering                                                       |
| `ledgerlib`    | Node.js                | the plain npm name: a `ledgerlib` binary that runs `cli`'s, for `npx ledgerlib`                                                  |
| `mcp`          | Node.js                | the `ledgerlib-mcp` binary, the tools and resources, the worker thread and its deadline                                          |
| `bench`        | Node.js                | benchmarks; not part of any surface                                                                                              |

The orchestrator, the plugins and fs-node each have an internal entry, such as `@ledgerlib/orchestrator/internal`, for what the other packages share with them and a program should not use. It may change in any release, and what a version promises covers only the public entries: `@ledgerlib/core`, `@ledgerlib/plugins`, `@ledgerlib/orchestrator`, `@ledgerlib/store` and its `contract`, and `@ledgerlib/fs-node`. The core's `columns` entry is documented for plugins, and its layout may change in any release. The command-line tool and the MCP server are programs and export nothing. `pnpm check:surface` keeps every name on one entry of its package, and refuses a public type that names one only an internal entry exports.

Which package imports which, and what for:

| Package        | Imports                                    | For                                                                                                                   |
| -------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `plugins`      | `core`                                     | `definePlugin`, views, `columnsOf`, `viewsOf`                                                                         |
| `orchestrator` | `core`                                     | `parse`, `createHost`                                                                                                 |
| `orchestrator` | `plugins`                                  | the built-in plugins; layout and uuid helpers from its internal entry                                                 |
| `orchestrator` | `store`                                    | store types and refusals                                                                                              |
| `fs-node`      | `store`                                    | store types and refusals, the include grammar                                                                         |
| `fs-node`      | `orchestrator`                             | the config reader and builder, from its internal entry                                                                |
| `cli`          | `orchestrator`                             | `createOrchestrator`, the response; request issue and request helpers from its internal entry                         |
| `cli`          | `fs-node`                                  | loading the config and resolving include lines on a disk, from its internal entry                                     |
| `cli`          | `store`                                    | store types and refusals                                                                                              |
| `cli`          | `core`                                     | `parse`, `readIncludeLines`, for `format` and `uuid`                                                                  |
| `cli`          | `plugins`                                  | `formatJournal`, `assignUuids`; word splitting from its internal entry                                                |
| `mcp`          | `orchestrator`                             | `createOrchestrator`, the response; request issues, request helpers and the config's settings from its internal entry |
| `mcp`          | `fs-node`                                  | `createFileStore`; loading the config, from its internal entry                                                        |
| `ledgerlib`    | `cli`                                      | its built binary, `dist/bin.js`                                                                                       |
| `bench`        | `orchestrator`, `core`, `plugins`, `store` | measuring them, as a development dependency                                                                           |
