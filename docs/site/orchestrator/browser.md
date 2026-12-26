# In a browser

The core, the plugins, the orchestrator and the store package, `@ledgerlib/store`, read and write no files themselves: a journal store does. This page says what the repository's tests prove about running those four packages away from Node.js, and what it leaves for you to supply.

## Usage

Two checks in `pnpm check` hold the four packages to it:

- `pnpm check:imports` refuses a Node.js built-in, a `node:` module or `@ledgerlib/fs-node` imported by any of their sources, and any workspace package but the four in their dependencies.
- A test runs their built files in a JavaScript context that has only the language's own globals, with no `console`, no `WebAssembly` and no Node.js built-in, linking nothing but the four packages. There, over a store held in memory, the orchestrator answers `validate`, `balance`, `register`, `lots`, `instruments` and `transactions`, the listings `rules`, `plugins` and `journalAddresses`, and the five writes, and answers the request issues `config/missing-plugin`, `journal/missing`, `journal/moved`, `request/invalid` and `store/failed`. `runStoreContract` runs there too, over the memory store, and finds no case it fails. It does not run `budget` or `print` there. Another test loads two copies of the built core in such a context, and in Node.js: both load and run, warned, and a plugin, journal's tables or service key one made is refused where it reaches the other, while a context of its own holds a copy of its own, unwarned.

A program for a browser or an edge function that builds an orchestrator from those four packages, as the examples on [Reading](reading.md) and [Writing](writing.md) do, needs:

- a store that needs no Node.js: the memory store, or a store of your own over whatever the page or function keeps its journals in, which [Journal stores](stores.md) describes;
- `builtinConfig`, or a config written in code, since only the command-line tool and the MCP server load a config file from disk;
- `now`, and `newUuid` to write.

The tests do not run the packages in a browser, in an edge runtime or through a bundler, so those are not proved.

## Troubleshooting

- `@ledgerlib/fs-node` reads and writes files with Node.js, so its file store does not run in a browser. Use the memory store or a store of your own, and `builtinConfig`.
- A store of your own can be checked in Node.js with `runStoreContract` before you use it elsewhere, as [Journal stores](stores.md) shows.
- `More than one copy of @ledgerlib/core is loaded` ([`core/copies-loaded`](../reference/diagnostics.md#core)) is a warning that the program loaded the core twice on one global: two installs, a bundle that holds a copy beside an imported one, two bundles on one page, or a dev server or test runner that loads the core again in one process. The program runs. Only where one copy is handed a plugin, key, journal's tables or view the other made does it fail, with `Two copies of @ledgerlib/core ... are loaded, and ... made by ... reached ...` ([`core/second-copy`](../reference/diagnostics.md#core)). Install the core once, with every ledgerlib package at one version, so the two meet as one.
