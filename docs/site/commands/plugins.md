# plugins

List the config in use, the plugins it loads in the order they run, and the reports each one provides.

Provided by the command-line tool itself. It reads the [config](../reference/configuration.md) and no journal, and the plugins it lists are whichever ones that config loads.

## Usage

```sh
ledgerlib plugins [--config <path>]
```

### Read the listing

The first line says which config file is in use, or that none was found. Each line after it is a plugin, with the reports it provides in brackets when it provides any. Plugins that provide a report are what make its command and its [MCP server](mcp-server.md) tool available; [Commands](index.md) lists the commands.

In a folder with no `config.ledgerlib` in it or above it, every built-in plugin runs. The listing reads the file's plugin lines; see [Config](../reference/configuration.md).

```sh
ledgerlib plugins
```

```text
Config file: none found, so every built-in plugin runs
  commodities
  accounts
  balancing
  budget (reports: budget)
  journal-references
  tags
  prices
  uuid (reports: transactions)
  balance (reports: balance)
  register (reports: register)
  lots (reports: lots)
  instruments (reports: instruments)
  format
  print (reports: print)
```

A plugin an import line loads is listed after the built-in ones. In a folder whose `config.ledgerlib` is this file, with the `payees` plugin from [Writing a plugin](../reference/writing-a-plugin.md) beside it as `payees.mjs`:

```text
#ledgerlib plugin import ./payees.mjs
```

```sh
ledgerlib plugins
```

```text
Config file: config.ledgerlib
  commodities
  accounts
  balancing
  budget (reports: budget)
  journal-references
  tags
  prices
  uuid (reports: transactions)
  balance (reports: balance)
  register (reports: register)
  lots (reports: lots)
  instruments (reports: instruments)
  format
  print (reports: print)
  payees (reports: payee-count)
```

The path of the file is printed in full; this page shows it from the folder that holds the file. The tool lists the plugins and nothing more: a report such as `payee-count` has no command of its own.

### Check a file before using it

`--config` lists what a particular file would load, wherever you are. The file's mistakes are reported as for any other command, so this is a quick way to check one.

```sh
ledgerlib plugins --config lean/config.ledgerlib
```

where `lean/config.ledgerlib` turns off four built-in plugins:

```text
#ledgerlib plugin disable register
#ledgerlib plugin disable lots
#ledgerlib plugin disable instruments
#ledgerlib plugin disable format
```

```text
Config file: lean/config.ledgerlib
  commodities
  accounts
  balancing
  budget (reports: budget)
  journal-references
  tags
  prices
  uuid (reports: transactions)
  balance (reports: balance)
  print (reports: print)
```

## Options

`plugins` takes `--config` and `-h`; see [Commands](index.md). It refuses `-j`, `-V`, `-X`, `-B`, `--now` and any word after the command, because it reads no journal.

## Troubleshooting

| Message                                                                          | What to do                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Too many arguments: home.journal.` (status 2)                                   | Remove the word; `plugins` takes no file. Use `--config <path>` to name a config file.                                                                                                                                     |
| `plugins does not read journals, so it does not take --journal. ...` (status 2)  | Remove `-j`.                                                                                                                                                                                                               |
| `plugins lists the loaded plugins, so it does not take -V, -X, -B or --now. ...` | Remove them.                                                                                                                                                                                                               |
| `--config needs the path of a config file. ...` (status 2)                       | Write a path after `--config`.                                                                                                                                                                                             |
| `<file>: error: ...` (status 1)                                                  | The config file has a mistake; every message is listed on [Config](../reference/configuration.md#troubleshooting), and those about import lines on [Importing plugins](../reference/importing-plugins.md#troubleshooting). |

## Differences from ledger

ledger has no `plugins` command and no plugins; it cannot list what it loads. See [What the extensions add](../reference/compatibility.md#what-the-extensions-add).
