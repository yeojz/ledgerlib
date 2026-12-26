# MCP server

Let an AI assistant, or any other program that speaks the Model Context Protocol (MCP), check your journals and read their reports. The server answers with the same reports the [command-line tool](index.md) prints, and it can add to a journal: append a transaction, declare an account or a commodity, give transactions a uuid, and replace a transaction by its uuid. It writes only what ledger reads as the same journal, and it refuses a change that would leave an error.

| Tool                                                         | Provided by                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`                                                   | Every plugin the [config](../reference/configuration.md) loads; with none, [`commodities`](../plugins/commodities.md), [`accounts`](../plugins/accounts.md), [`balancing`](../plugins/balancing.md), [`journal-references`](../plugins/journal-references.md) and the rest |
| `balance`                                                    | [`balance`](../plugins/balance.md), as for [balance](balance.md)                                                                                                                                                                                                           |
| `register`                                                   | [`register`](../plugins/register.md), as for [register](register.md)                                                                                                                                                                                                       |
| `budget`                                                     | [`budget`](../plugins/budget.md), as for [budget](budget.md)                                                                                                                                                                                                               |
| `lots`                                                       | [`lots`](../plugins/lots.md), as for [lots](lots.md)                                                                                                                                                                                                                       |
| `instruments`                                                | [`instruments`](../plugins/instruments.md), as for [instruments](instruments.md)                                                                                                                                                                                           |
| `transactions`                                               | [`uuid`](../plugins/uuid.md)                                                                                                                                                                                                                                               |
| `print`                                                      | [`print`](../plugins/print.md), as for [print](print.md)                                                                                                                                                                                                                   |
| `append_transaction`, `declare_account`, `declare_commodity` | Every plugin the config loads, which checks the journal with the change; [`commodities`](../plugins/commodities.md) for how amounts are written                                                                                                                            |
| `replace_transaction`, `assign_uuids`                        | As above, and [`uuid`](../plugins/uuid.md), which finds a transaction by its uuid, as it does for `append_transaction` given a `uuid`                                                                                                                                      |

This page covers starting the server and setting it up. The pages below cover the rest, one for each kind of work:

| Page                                          | Covers                                                                                                            |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [Reading reports](mcp-server/reading.md)      | The report fields, the rows, the request issues, the resources, a whole session, and the messages a read can give |
| [Writing to a journal](mcp-server/writing.md) | What each writing tool writes and where, a worked run, and the messages a write can give                          |

## Usage

```sh
ledgerlib-mcp <folder> [--config <path>]
```

Install the server from npm, which puts `ledgerlib-mcp` on your `PATH`:

```sh
npm install --global @ledgerlib/mcp
```

From a clone of the repository, built as [Getting started](../guide/getting-started.md) describes, the build writes the server to `packages/mcp/dist/bin.js`, and `node` runs it in place of `ledgerlib-mcp`:

```sh
node packages/mcp/dist/bin.js <folder> [--config <path>]
```

The folder is the one that holds your journals. The server reads journals from that folder and the folders inside it, and nowhere else: a symbolic link that leads outside it is refused. A hard link is a second name for a file, so one inside the folder is read wherever the file lives; do not make one to a file the server should not read. The server does not search for a config file: it reads one only when you pass it with `--config`. Without `--config`, every built-in plugin runs with its defaults and the server's own settings apply, and a `config.ledgerlib` in or above the folder is ignored. The file may import plugins, both installed packages and files beside it, since you named it.

An MCP client starts the server itself. Most clients take a list of servers in a JSON settings file, in this shape:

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

Give the folder and the config file as full paths: a client often starts servers from a folder of its own choosing, so a relative path may point somewhere else. Leave out the last two arguments to run with the defaults. To run the server from a clone, make `command` `node` and put the full path of `packages/mcp/dist/bin.js` first in `args`.

### Settings

`#ledgerlib set mcp` lines in the [config file](../reference/configuration.md) hold the server's settings. The server reads them once, when it starts, so restart the server after changing them. This file allows each request 60 seconds and also lists `.txt` files as journals:

```text
#ledgerlib set mcp timeout 60
#ledgerlib set mcp extensions [".journal", ".ledger", ".txt"]
```

| Setting      | Meaning                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeout`    | Seconds a request may take, and how long the server may take to start. At least 1 and at most 2147483; the default is 30.                                                           |
| `extensions` | The file extensions listed as journals. A non-empty list of file endings, each starting with a dot, with no slash or backslash. It replaces the defaults, `.journal` and `.ledger`. |

The same file can also hold the lines that import and turn off plugins and set their options and rule severities. Restart the server after changing those too: it reads them again only when it has to start its worker afresh, such as after a request ran past the deadline.

### Tools

Start with `journal_addresses` to see which journals the folder holds, then `validate` and `balance`. `validate` lists every diagnostic in the journals; `balance` is the report the others build on, so check it first.

| Tool                  | Takes                                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `journal_addresses`   | nothing; lists the journal files in the folder and its direct subfolders, each with the address the other tools take                                                                                                                                                          |
| `validate`            | `journals`                                                                                                                                                                                                                                                                    |
| `balance`             | `journals`, `patterns`, and `market`, `exchange`, `basis`, `now` as for [balance](balance.md)'s `-V`, `-X`, `-B` and `--now`; and the [report fields](mcp-server/reading.md#report-fields)                                                                                    |
| `register`            | `journals`, `patterns`, and `market`, `exchange`, `basis`, `now` as for [register](register.md); the [report fields](mcp-server/reading.md#report-fields), with `interval`; and `offset` and `limit` for a [page](mcp-server/reading.md#pages)                                |
| `budget`              | `journals`, `patterns`, `now` as for [budget](budget.md)'s `--now`, `flat`, and `unbudgeted`, one of `hide`, `add` or `only` for its `--add-budget` and `--unbudgeted`; and the [report fields](mcp-server/reading.md#report-fields) but `sort` and `payees`, with `interval` |
| `lots`                | `journals` and `patterns`, as for [lots](lots.md), and `offset` and `limit` for a [page](mcp-server/reading.md#pages)                                                                                                                                                         |
| `instruments`         | `journals`, `patterns`, and `market`, `exchange`, `now` as for [instruments](instruments.md)                                                                                                                                                                                  |
| `transactions`        | `journals`, as for [transactions](transactions.md), and `offset` and `limit` for a [page](mcp-server/reading.md#pages); lists the first journal's transactions as rows, each with its uuid, its line and the fields a write takes; see [Rows](mcp-server/reading.md#rows)     |
| `print`               | `journals`, `patterns`, `payees`, `begin`, `end`, `period` and `raw`, as for [print](print.md), and `offset` and `limit` for a [page](mcp-server/reading.md#pages); prints the first journal's selected transactions, with a `printed-transaction` row for each               |
| `append_transaction`  | `journals`, `transaction`, and optionally `uuid`, `part` and `expectedVersion`                                                                                                                                                                                                |
| `replace_transaction` | `journals`, `uuid`, `transaction`, and optionally `expectedVersion`                                                                                                                                                                                                           |
| `declare_account`     | `journals`, `account`, such as `Expenses:Travel`, and optionally `part` and `expectedVersion`                                                                                                                                                                                 |
| `declare_commodity`   | `journals`, `commodity`, such as `EUR`, and optionally `part` and `expectedVersion`                                                                                                                                                                                           |
| `assign_uuids`        | `journals`, and optionally `part` and `expectedVersion`                                                                                                                                                                                                                       |

`journals` is a list of journals, each with a `name` and either an `address` or the journal's text as `source`. In this server a journal's address is its path inside the folder, such as `personal.journal` or `2025/cash.ledger`. The first is the journal the report is about, as with `-j` on the command line; see [Journal sets](../extensions/journal-sets.md). `patterns` is a list of account patterns.

Every tool answers with the response described in [Answer in JSON](index.md#answer-in-json), the same object `--json` prints, and so does every resource, even when the server had to stop the call. These answers come from the protocol instead: arguments a tool's input schema refuses, a tool or resource that does not exist, and a resource's answer too long to send (see [An answer too long to send](mcp-server/reading.md#an-answer-too-long-to-send)). The answer is marked as an error when a request issue stopped the tool; each request issue has a code a program can read, listed under [Request issues](mcp-server/reading.md#request-issues), and comes in `diagnostics` after the line issues. For `validate`, line issues, even errors, are the answer itself; a report or a write that an error stopped answers the request issue `journal/has-errors`. A writing tool's answer is marked as an error whenever the change was not made.

Each tool also tells the client how it behaves: the reading tools only read, every writing tool but `append_transaction` is safe to send twice, and `replace_transaction` is the one that can discard text, because a transaction may hold more than its fields can say.

## Options

| Option            | Effect                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<folder>`        | The folder that holds your journals. Required.                                                                                                                                        |
| `--config <path>` | Read the plugins, their options, the rule severities and the server's settings from this [config file](../reference/configuration.md). Without it, the server never looks for a file. |
| `--help`, `-h`    | Print the usage text and exit.                                                                                                                                                        |
| `--version`       | Print the version of ledgerlib, then a line naming the build, the version and the commit it was built from, and exit.                                                                 |

## Troubleshooting

Messages about how the server was started are printed where the client keeps a server's log.

### Starting the server

| Message                                                                                                  | What to do                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Missing the folder that holds your journals. ...` (status 2)                                            | Add the folder after the server's path in the client's `args`, as shown under [Usage](#usage).                                                                                                          |
| `Unknown option "--timeout". Write #ledgerlib set mcp timeout <value> ...` (status 2)                    | The `--timeout` and `--extension` options are gone. Write `#ledgerlib set mcp timeout <seconds>` or `#ledgerlib set mcp extensions <list>` in the config file and pass the file with `--config <path>`. |
| `Unknown option "--verbose". The only option is --config <path>; ...` (status 2)                         | Remove the option.                                                                                                                                                                                      |
| `<file>: error: ...` (status 1)                                                                          | The config file given to `--config` has a mistake; every message is listed on [Config](../reference/configuration.md).                                                                                  |
| `ledgerlib-mcp: the worker did not start within <seconds> seconds. ...` (status 1)                       | A plugin an import line of the config file loads takes too long to load. Fix or remove it, or raise `#ledgerlib set mcp timeout` in the config file.                                                    |
| `The folder <folder> cannot be read. Check that it exists and can be read, then start the server again.` | The folder was moved or its permissions changed while the server ran. Fix it, then restart the server from the client.                                                                                  |

### A request the server stopped

These messages can come from any tool, reading or writing.

| Message                                                                                                                                       | What to do                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The request took longer than <seconds> seconds, so the server stopped it. ...`                                                               | The question took too long, often an account pattern that repeats itself, such as `a+a+a+`. Ask a narrower question, or raise it with `#ledgerlib set mcp timeout <seconds>` in the config file and restart the server. The next question starts afresh.                                                                                      |
| `The server stopped working on this request because another request took too long. Send it again.`                                            | Another question ran past the deadline, and this one was waiting behind it. Send it again.                                                                                                                                                                                                                                                    |
| `The server stopped working on every request to cancel another one, so this one was lost. Send it again.`                                     | The client cancelled another question, and the server had to stop everything to cancel it. Send this one again.                                                                                                                                                                                                                               |
| `A plugin failed while answering: ... Send the request again; if it fails again, check the plugins in the config.`                            | A plugin stopped with a mistake of its own. If it happens again with the same journals, remove that plugin from the config and tell its author.                                                                                                                                                                                               |
| `The server failed while answering <command>: ...`, `The <command> request failed (...). ...`                                                 | Something in ledgerlib or a plugin went wrong (`server/failed`). Send the request again; if it fails again with the same journals, tell the plugin's author or report it.                                                                                                                                                                     |
| `ledgerlib-mcp: the worker stopped: ... The next request starts a new one.` (in the log)                                                      | The part of the server that reads journals stopped. The next question starts it again and reads the journals afresh.                                                                                                                                                                                                                          |
| `The server ran out of memory answering this request: ...` (`server/lost`), and `ledgerlib-mcp: the worker ran out of memory: ...` in the log | The journals need more memory than Node allows the server by default. Sending the same question again fails the same way, and so does a narrower one, since every question reads the whole journal; a question about smaller journals still works. Raise the cap where the client starts the server, as shown below, then restart the server. |
| The client loses the server, and the server's log ends with `FATAL ERROR: ... JavaScript heap out of memory`                                  | The server ran out of memory sending a long answer. Raise the cap as shown below, or ask for fewer rows.                                                                                                                                                                                                                                      |

### The server runs out of memory

Node, which runs the server, caps the memory the server may use, and a journal of hundreds of thousands of transactions can need more; the commands page's [A large journal runs out of memory](index.md#a-large-journal-runs-out-of-memory) says how much. ledgerlib never raises the cap itself. To raise it, add an `env` entry beside `command` and `args` in the client's settings, with the cap in mebibytes:

```json
{
  "mcpServers": {
    "ledgerlib": {
      "command": "ledgerlib-mcp",
      "args": ["/Users/example/accounts"],
      "env": { "NODE_OPTIONS": "--max-old-space-size=6144" }
    }
  }
}
```

For a server run from a clone, change `command` and `args` as [Usage](#usage) says and keep the `env` entry. Then restart the client, so that it starts the server again with the setting. The cap applies to the whole server. Until it is raised, a question that needs more ends in one of two ways. When the part of the server that reads the journals runs out, the server answers with `server/lost` and this message, and starts afresh for the next question:

```text
The server ran out of memory answering this request: Node's memory cap is too small for these journals, so the same request fails the same way until the cap is raised. Raise it where the client starts the server, by setting NODE_OPTIONS to --max-old-space-size=<MiB> in its env, such as --max-old-space-size=6144, then restart the server.
```

A write that was under way says the same, then asks you to check the journal before sending the write again, since it may or may not have been saved.

When the part of the server that sends the answer to the client runs out instead, which a long answer such as a `register` of many transactions can cause, the whole server stops: the question is never answered, the client loses the server, and the server's log shows Node's own message, a line ending with:

```text
JavaScript heap out of memory
```

and then a list of addresses. Raising the cap is the remedy here too. On a journal of 20,000 transactions in 26 commodities, `register` stopped the server this way with caps from 200 MiB to about 900 MiB and was answered with 1,000 MiB, measured on Linux with Node 24.

## Differences from ledger

ledger has no MCP server. Every report the server gives is the command-line tool's, so the differences on each command's page apply here too.

ledger never changes a journal, so the writing tools have nothing to differ from in ledger itself; what they write is ordinary journal text that ledger reads as the same transactions, accounts and commodities. Two choices follow from ledger's own reading. A declaration goes above the transactions that use it, because ledger with `--pedantic` refuses an account or commodity declared after its first use. A note may not hold a bracketed date, because ledger reads `[2026-03-01]` in a note as the posting's date. A write refuses a journal where `alias`, an `apply` of an account, tag, fixed price or rate, `C`, `value`, a `payee` with an `alias` or `uuid` line, or a declaration line ledger applies comes before the place it writes, because ledger would read the new entry differently while ledgerlib reads none of them; see [A directive that changes the entries after it](../reference/compatibility.md#write-after-later-entry-directives). The `transactions` tool lists what ledgerlib reads and has no ledger counterpart. See [What the extensions add](../reference/compatibility.md#what-the-extensions-add).
