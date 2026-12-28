# Developers

Use ledgerlib from TypeScript to read a journal, run a report or add a transaction. Start with the [first TypeScript example](../orchestrator/index.md#a-first-answer), which runs a report on a journal held in memory.

## Use ledgerlib in an application

- [Read journals and run reports](../orchestrator/reading.md).
- [Add transactions and declarations](../orchestrator/writing.md).
- [Read from disk or supply your own journal store](../orchestrator/stores.md).
- [Run ledgerlib in a browser](../orchestrator/browser.md).
- [Look up the response](../reference/response.md) or see [how a journal is parsed into tables](../reference/tables.md).

## Extend ledgerlib

- [See the built-in plugins](../plugins/index.md).
- [Write a plugin](../reference/writing-a-plugin.md).
- [Compose plugins in a TypeScript program](../reference/composing-plugins.md) or [load a plugin from the config file](../reference/importing-plugins.md).

## Build from source

Use Node.js 24.3 or later and pnpm 12.30.1, the version pinned by the project.

```sh
git clone https://github.com/yeojz/ledgerlib.git
cd ledgerlib
pnpm install
pnpm build
```

Within the checkout, you can import the built packages by name or run the built CLI with `node packages/cli/dist/bin.js`. See the [contributing guide](https://github.com/yeojz/ledgerlib/blob/main/CONTRIBUTING.md) for the package layout and checks.
