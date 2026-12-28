# @ledgerlib/mcp

The `ledgerlib-mcp` server, from [ledgerlib](https://github.com/yeojz/ledgerlib), a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own. Through the Model Context Protocol (MCP), it lets an AI assistant, or any other MCP client, check the journals in a folder, read the same reports the command-line tool prints, and add to a journal: append or replace a transaction, declare an account or a commodity, and give transactions uuids. A write that would leave an error in the journal is refused, and a write never overwrites a change it has not read.

It is a program, not a library: it exports nothing to import. It needs Node.js 24.3 or later.

## Install

```sh
npm install --global @ledgerlib/mcp
```

This puts `ledgerlib-mcp` on your `PATH`.

## Usage

```sh
ledgerlib-mcp <folder> [--config <path>]
```

The folder holds your journals. The server reads journals from that folder and the folders inside it, and nowhere else, and writes through the same folder. An MCP client starts the server itself; most clients take a list of servers in a JSON settings file, in this shape:

```json
{
  "mcpServers": {
    "ledgerlib": {
      "command": "ledgerlib-mcp",
      "args": ["/Users/example/accounts", "--config", "/Users/example/accounts/config.ledgerlib"]
    }
  }
}
```

Give the folder and the config file as full paths, since a client often starts servers from a folder of its own choosing. Leave out the last two arguments to run every built-in plugin with its defaults.

| Option            | Effect                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `<folder>`        | The folder that holds your journals. Required.                                                        |
| `--config <path>` | Read the plugins, their options, the rule severities and the server's settings from this config file. |
| `--help`, `-h`    | Print the usage text and exit.                                                                        |
| `--version`       | Print the version and the build it is, and exit.                                                      |

## Tools

| Tool                                                                                                | What it does                                                                 |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `journal_addresses`                                                                                 | Lists the journal files in the folder, with the address the other tools take |
| `validate`                                                                                          | Lists every diagnostic in the journals                                       |
| `balance`, `register`, `budget`, `lots`, `instruments`, `transactions`, `print`                     | The reports the command-line tool prints, as text and as rows                |
| `append_transaction`, `replace_transaction`, `declare_account`, `declare_commodity`, `assign_uuids` | Write to one file of a journal, after checking the journal with the change   |

Every tool answers with the same response the command-line tool prints with `--json`.

## Documentation

- [MCP server](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/mcp-server.md): starting the server, its settings and every tool's arguments.
- [Reading reports](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/mcp-server/reading.md): the report fields, rows, pages and request issues.
- [Writing to a journal](https://github.com/yeojz/ledgerlib/blob/main/docs/site/commands/mcp-server/writing.md): what each writing tool writes and where.

## Licence

Apache-2.0. See [LICENSE](https://github.com/yeojz/ledgerlib/blob/main/LICENSE) and the NOTICE file in this package.
