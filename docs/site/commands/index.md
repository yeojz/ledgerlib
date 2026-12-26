# Commands

Every `ledgerlib` command except `plugins` reads journals, prints a result and reports diagnostics the same way.

| Command                           | What it does                                                        |
| --------------------------------- | ------------------------------------------------------------------- |
| [`format`](format.md)             | Print a journal back, or list its diagnostics                       |
| [`uuid`](uuid.md)                 | Print a journal with a uuid added to each transaction that has none |
| [`balance`](balance.md)           | Total every account, with parent totals                             |
| [`register`](register.md)         | List postings with a running total                                  |
| [`budget`](budget.md)             | Each budgeted account's actual amount beside its budget             |
| [`lots`](lots.md)                 | Open lots, disposals and realised gain                              |
| [`instruments`](instruments.md)   | Deposits, bills and bonds with accrued interest                     |
| [`transactions`](transactions.md) | Each transaction with its line, date, payee and uuid                |
| [`print`](print.md)               | Print the transactions a pattern or a period selects                |
| [`plugins`](plugins.md)           | The config in use and the plugins it loads                          |

The same reports are offered to AI assistants and other MCP clients by the [MCP server](mcp-server.md).

```sh
ledgerlib <command> <file> [pattern...]
ledgerlib <command> -j name=path [-j name=path...] [pattern...]
ledgerlib plugins
```

## Options

| Option                                                                                | Effect                                                                                                                                                                                                                                                                                   | Taken by                                                                                   |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `-j name=path`, `--journal`                                                           | Read a journal under a name. Repeat it to read several together. The first is the one the report is about. Use it instead of `<file>`.                                                                                                                                                   | `balance`, `register`, `budget`, `lots`, `instruments`, `transactions`, `print`            |
| `-V`, `--market`                                                                      | Show amounts at market value, in the commodity their latest price is written in.                                                                                                                                                                                                         | `balance`, `register`, `instruments`                                                       |
| `-X COMMODITY`, `--exchange`                                                          | Show amounts at market value in COMMODITY, converting through prices when needed.                                                                                                                                                                                                        | `balance`, `register`, `instruments`                                                       |
| `--now DATE[ HH:MM:SS]`                                                               | Value amounts as of this moment, written `YYYY-MM-DD` or `YYYY/MM/DD`. Without it, the current date and time. Pass it for a repeatable report. `budget` takes it alone, as the date its report may run on to without a period.                                                           | `balance`, `register`, `budget`, `instruments`                                             |
| `-B`, `--basis`                                                                       | Show amounts at cost, from their lot price or `@` cost. Combined with `-V` or `-X`, the cost is what gets valued.                                                                                                                                                                        | `balance`, `register`                                                                      |
| `-b DATE`, `--begin`                                                                  | Read postings on or after DATE, written `YYYY-MM-DD`, `YYYY-MM` or `YYYY`.                                                                                                                                                                                                               | `balance`, `register`, `budget`, `print`                                                   |
| `-e DATE`, `--end`                                                                    | Read postings before DATE, written the same way.                                                                                                                                                                                                                                         | `balance`, `register`, `budget`, `print`                                                   |
| `-p PERIOD`, `--period`                                                               | Read the postings of a period, such as `2024-03` or `monthly in 2024`. `--begin` and `--end` replace its dates.                                                                                                                                                                          | `balance`, `register`, `budget`, `print`                                                   |
| `-D`, `--daily`, `-W`, `--weekly`, `-M`, `--monthly`, `--quarterly`, `-Y`, `--yearly` | Add up each account's postings by day, week, month, quarter or year; for `budget`, a block of accounts for each.                                                                                                                                                                         | `register`, `budget`                                                                       |
| `--depth N`                                                                           | Show accounts to N levels, folding deeper accounts into them.                                                                                                                                                                                                                            | `balance`, `register`, `budget`                                                            |
| `-S KEYS`, `--sort`                                                                   | Order the rows by a comma list of keys, with `-` before a key for descending.                                                                                                                                                                                                            | `balance`, `register`                                                                      |
| `--flat`                                                                              | List each account with postings of its own by its full name instead of the tree.                                                                                                                                                                                                         | `balance`, `budget`                                                                        |
| `--add-budget`                                                                        | Show the accounts no budget names beside the budgeted ones, against a budget of 0.                                                                                                                                                                                                       | `budget`                                                                                   |
| `--unbudgeted`                                                                        | Show only the accounts no budget names.                                                                                                                                                                                                                                                  | `budget`                                                                                   |
| `--raw`                                                                               | Print each transaction as written, even when the journal declares a formatter style.                                                                                                                                                                                                     | `print`                                                                                    |
| `--decimal-comma`                                                                     | Read the journals that declare no number format with a decimal comma, as in `1.000,00`, in place of the config's `#ledgerlib config decimal-mark`; each is warned to add a `--decimal-comma` line of its own. See [Commodities and amounts](../features/commodities.md#a-decimal-comma). | every command but `plugins`                                                                |
| `--config <path>`                                                                     | Read the plugins, their options and the rule severities from this [config file](../reference/configuration.md). Without it, the nearest `config.ledgerlib` in the working directory or above it is used, and with none every built-in plugin runs.                                       | `balance`, `register`, `budget`, `lots`, `instruments`, `transactions`, `print`, `plugins` |
| `-h`, `--help`                                                                        | Print the usage text and exit with status 0.                                                                                                                                                                                                                                             | all                                                                                        |
| `--version`                                                                           | Print the version of ledgerlib, then a line naming the build, the version and the commit it was built from, and exit with status 0.                                                                                                                                                      | all                                                                                        |
| `--json`                                                                              | Print the answer as one JSON object on stdout, with diagnostics inside it instead of on stderr. See [Answer in JSON](#answer-in-json).                                                                                                                                                   | `balance`, `register`, `budget`, `lots`, `instruments`, `transactions`, `print`            |
| `--`                                                                                  | Everything after it is an account pattern, even if it starts with `-`.                                                                                                                                                                                                                   | `balance`, `register`, `budget`, `lots`, `instruments`, `print`                            |
| `PATTERN`                                                                             | An account pattern: a case-insensitive regular expression matched anywhere in the full account name.                                                                                                                                                                                     | `balance`, `register`, `budget`, `lots`, `instruments`, `print`                            |
| `@PATTERN`, `and`                                                                     | A payee pattern, matched against the payee of each transaction, and `and`, which joins account patterns to payee patterns.                                                                                                                                                               | `balance`, `register`, `print`                                                             |

`-V`, `-X`, `-B` and `--now` are explained on [Valuation](../features/valuation.md). `-j` is explained on [Journal sets](../extensions/journal-sets.md). `-b`, `-e`, `-p` and the interval flags are explained on [Periods](../features/periods.md); `--depth`, `-S` and the payee patterns below are explained on [Filters and sorting](../features/filters.md). `--config` is explained on [Config](../reference/configuration.md); `format` and `uuid` print a journal, so they do not read a config and refuse it.

A pattern written `@PATTERN` matches the payee of a transaction instead of an account name, and `and` joins account patterns to payee patterns; the table above says which commands take each. The other commands refuse the flags above, with a message that names the commands that take them.

## Naming journals

Give one file, or one or more `-j name=path`, never both. Each journal has a name, which a journal uses to refer to another (for example in the prices plugin's `from` option).

| You write                  | The journal is named                        |
| -------------------------- | ------------------------------------------- |
| `home.journal`             | `home`, the file name without its extension |
| `-j personal=home.journal` | `personal`                                  |

A name cannot hold a colon, a double space or a tab, start or end with a space, or start with `(`, `[`, `*` or `!`. Two journals cannot share a name.

A file given on its own is read before its name is checked. A path that cannot be read, such as a folder or a missing file, exits with status 1 and says so, as ledger does, and only a file that can be read is refused for its name, with status 2. To read a file whose own name cannot be used, such as `(old).journal`, name it with `-j`, for example `-j books=(old).journal`. A name written with `-j` is checked first, whatever its path.

## Exit statuses

| Status | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | The result was printed. Warnings, if any, are on stderr.                                                                                                                                                                                                                                                                                                                                                                                                      |
| 1      | A journal has an error, or a file cannot be read: diagnostics are on stderr and nothing is printed on stdout. Or the output could not all be written, as below. Or a report is too long to print: one line on stderr says so, and nothing is printed on stdout but, for `register`, the rows before it, which with `--json` are a JSON document cut short that does not parse; see [A large journal runs out of memory](#a-large-journal-runs-out-of-memory). |
| 2      | The command line is wrong, such as a journal name that cannot be used. A file given on its own is read before its name is checked, and status 1 is given if it cannot be read. A message and the usage text are on stderr.                                                                                                                                                                                                                                    |

A diagnostic is one line on stderr, `file:line:column: severity: message [code]`. Every code is listed on [Diagnostics](../reference/diagnostics.md).

Status 0 means the result was printed, so a result that was not all printed is not a success. If the program reading the output closes it before ledgerlib has written everything, as `head` can, ledgerlib stops writing, prints nothing more and exits with status 1. If the output cannot be written at all, for example because the disk is full, ledgerlib says so in one line on stderr and exits with status 1. A command that has already failed keeps its own status. ledger mostly exits 0 in both cases; see [Compatibility](../reference/compatibility.md#exit-status).

For this journal, `books.journal`:

```text
2024-01-05 Example Grocer
    Expenses:Food  12.50 USD
    Assets:Bank:Checking

2024-01-06 Example Employer
    Assets:Bank:Checking  1000.00 USD
    Income:Salary
```

a reader that closes before reading anything gives status 1:

```sh
ledgerlib register books.journal | head -c 0; echo "${PIPESTATUS[0]}"
```

```text
1
```

and an output that cannot be written gives one line and status 1. `/dev/full` is a Linux device that refuses every write as if the disk were full:

```sh
ledgerlib register books.journal > /dev/full; echo "$?"
```

```text
Cannot write to standard output: no space left on device (ENOSPC).
1
```

A short result can already be in the pipe when the reader closes, so `ledgerlib register books.journal | head -n 1` prints the first line and exits with status 0: everything was written.

## Answer in JSON

With `--json`, the commands the [options table](#options) marks for it print one JSON object, the response, instead of text. It is the same object the [MCP server](mcp-server.md) answers with, so a program reads both the same way. [The response](../reference/response.md) describes every field and who fills it. For the journal in the MCP server's [A session](mcp-server/reading.md#a-session):

```sh
ledgerlib balance --json personal.journal
```

```json
{
  "ok": true,
  "command": "balance",
  "output": "        2,850.00 USD  Assets:Bank\n        2,350.00 USD    Checking\n          500.00 USD    Savings\n       -1,000.00 USD  Equity:Opening\n          150.00 USD  Expenses:Food\n       -2,000.00 USD  Income:Salary\n--------------------\n                   0\n",
  "rows": [
    {
      "kind": "account",
      "account": "Assets:Bank",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "2850.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Assets:Bank:Checking",
      "depth": 1,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "2350.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Assets:Bank:Savings",
      "depth": 1,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "500.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Equity:Opening",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "-1000.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Expenses:Food",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "150.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Income:Salary",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "-2000.00"
        }
      ]
    },
    {
      "kind": "grand-total",
      "amounts": []
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "personal",
      "address": "personal.journal",
      "version": "6d6ab13483896b13e12c54c8fde19fe3"
    }
  ]
}
```

| Field         | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok`          | `true` when the report was made, `false` when a journal has an error or a request issue stopped the command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `command`     | The command that answered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `output`      | The report's text, exactly as the command prints it without `--json`; present only when `ok` is `true`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `rows`        | The report as plain values: each row has a `kind` and its fields, and the [Rows](mcp-server/reading.md#rows) table lists every kind of each report. Each amount is exact: in full when its decimals end, else rounded at the decimals cap, 5 places unless the config file's `#ledgerlib config decimals-max` line sets another, with its exact `fraction` beside it; see [Rows](mcp-server/reading.md#rows)                                                                                                                                                                                                                                                                                 |
| `diagnostics` | The line issues, then the request issues, each saying which in `on`. A line issue, `on: "line"`, has its `journal`, its `address` (here the journal's file path), its `line` and `column`, its `severity`, its `code` and its `message`. A request issue, `on: "request"`, is what stopped the command, with a `kind` (`config`, `journal`, `request`, `store` or `server`), a `code` such as `journal/missing` that a program reads, a `subject` (the config file, the journal's address or the command) and a `message`: a mistake in the config file, a journal that cannot be read or has an error, or a bad pattern or flag; see [Request issues](mcp-server/reading.md#request-issues) |
| `journals`    | Each journal the command read, in the order given: its `name`, its `address` and its `version`, a short code that changes whenever the journal does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

The exit status is the same as without `--json`, and nothing is written to stderr unless the output itself cannot be written. A mistake in the command line itself, such as an unknown option, is still a usage error on stderr, because there is no answer to give yet. A command the [options table](#options) does not mark for `--json` refuses it.

## Troubleshooting

These usage errors apply to every command and exit with status 2.

| Message                                                                                                                                                   | What to do                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Missing the command to run.`                                                                                                                             | Start with one of the commands in the table at the top.                                                         |
| `Unknown command "frobnicate".`                                                                                                                           | Use one of the commands in the table at the top.                                                                |
| `Missing the journal file to balance.`                                                                                                                    | Give a file, or one or more `-j name=path`.                                                                     |
| `Unknown option "-Q". ...`                                                                                                                                | Remove it. To match an account that starts with `-`, put `--` before it.                                        |
| `Give either one file or --journal options, not both.`                                                                                                    | Use a file, or `-j`, not both.                                                                                  |
| `lots does not take -b, -e, -p, -D, -W, -M, --quarterly, -Y, --depth or -S. Remove them, or use balance, register or budget, or print for -b, -e and -p.` | Remove the flags, or run `balance`, `register`, `budget` or, for `-b`, `-e` and `-p`, `print`, which take them. |
| `Too many arguments: Assets.`                                                                                                                             | `format`, `uuid` and `transactions` take no account patterns; remove the extra words.                           |
| `"home.journal" does not name a file. ...`                                                                                                                | Name the journal before the path: `-j personal=home.journal`.                                                   |
| `--journal (-j) needs a name and a file. ...`                                                                                                             | Write `-j name=path`.                                                                                           |
| `Journal "a" has no file. ...`                                                                                                                            | Write a path after the `=`.                                                                                     |
| `"..." cannot be used as a journal name. ...`                                                                                                             | Choose a name under Naming journals; for a file given on its own, use `-j books=(old).journal`.                 |
| `The journal name "a" is used twice. ...`                                                                                                                 | Give each journal its own name.                                                                                 |
| `"--now" got "2024-13-45", which is not a date. ...`                                                                                                      | Write a real date, such as `2024-01-15` or `2024-01-15 12:00:00`.                                               |
| `"--now" needs a date after it, ...`                                                                                                                      | Write a date after `--now`. A date with a time is one quoted argument.                                          |
| `"-X" needs a commodity after it, ...`                                                                                                                    | Write a commodity after `-X`, such as `-X EUR`.                                                                 |
| `"-X" can be given only once. ...`, `"--now" can be given only once. ...`                                                                                 | Keep one commodity, or one date.                                                                                |
| `--config needs the path of a config file. ...`                                                                                                           | Write a path after `--config`.                                                                                  |
| `format reads only the journal and its frontmatter, so it does not read the config. ...`                                                                  | Remove `--config`, or use `balance` or `register`.                                                              |
| `uuid only adds uuid lines to one journal, so it does not read the config. Remove --config.`                                                              | Remove `--config`, or use `balance` or `register`.                                                              |
| `Cannot read nofile.journal. ...` (status 1)                                                                                                              | Check that the path names a file, not a folder, that exists and that you may read.                              |

### A large journal runs out of memory

Every command reads the whole journal into memory. Node, which runs `ledgerlib`, caps the memory it uses for this, and on a journal of hundreds of thousands of transactions a report can need more. When it does, the command stops after a slow stretch and prints a message from Node, not from ledgerlib, that ends with:

```text
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory
```

and then a list of addresses. Nothing is printed on standard output, and the status is 134 (or the shell may say `Aborted`).

Raise the cap for that run with Node's `--max-old-space-size` setting, in mebibytes. ledgerlib never raises it itself, so this is yours to set. Set it for one command:

```sh
NODE_OPTIONS=--max-old-space-size=6144 ledgerlib balance household.journal
```

or run the tool through `node` with the setting, where `ledgerlib` is installed:

```sh
node --max-old-space-size=6144 "$(command -v ledgerlib)" balance household.journal
```

Either prints the report as usual. With this `household.journal`:

```text
2024-01-05 Example Grocer
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking

2024-01-06 Example Employer
    Assets:Bank:Checking  3,000.00 SGD
    Income:Salary
```

the first command prints:

```text
        2,955.00 SGD  Assets:Bank:Checking
           45.00 SGD  Expenses:Groceries
       -3,000.00 SGD  Income:Salary
--------------------
                   0
```

Node picks its cap from the memory the computer, or the container it runs in, lets it use:

| Memory available | Node's cap |
| ---------------: | ---------: |
|            2 GiB |  1,120 MiB |
|      4 to 14 GiB |  2,240 MiB |
|   15 GiB or more |  4,288 MiB |

These are Node 24's caps on Linux; check yours with `node -p "v8.getHeapStatistics().heap_size_limit / 2 ** 20"`. A setting above the memory the computer has does not help: the system stops the command instead when memory runs out.

How much a command needs grows with the journal, about in proportion to its transactions. As a guide for the command-line tool, on journals of two postings a transaction, one with 2 commodities and one with 26 whose running total carries them all:

| Transactions | `balance`              | `register`, 2 commodities | `register`, 26 commodities |
| -----------: | :--------------------- | :------------------------ | :------------------------- |
|      100,000 | within a 2,240 MiB cap | within a 2,240 MiB cap    | within a 2,240 MiB cap     |
|    1,000,000 | within a 2,240 MiB cap | within a 2,240 MiB cap    | within a 2,240 MiB cap     |

`register` prints 1,000 rows at a time, each as soon as they are worked out, so it holds the journal and one stretch of rows rather than every row, and its text is never one piece. Each posting prints a line for every commodity of its running total, so the register of the 26-commodity journal at 1,000,000 transactions is about 4.2 GB of text, far more than the longest piece of text Node allows, about 536 million characters, and it prints all the same. With `--json` the answer holds the whole text before the first row, so `register` asks for each stretch after the first twice, once for its text and once for its rows: on the plain journal of 1,000,000 transactions that took 7 to 11 seconds longer than printing it as one piece did, in about a quarter of the memory.

A report's text is built as one piece otherwise, so a report past that length prints a line such as this instead, with status 1:

```text
The register report is too long to print: its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way. Print fewer rows with account patterns, a payee written @PATTERN, or a period with -b, -e or -p.
```

For `register` that takes 1,000 rows longer than that, a running total of thousands of commodities on every row, and the rows before them are printed first. Narrow the report with an account pattern, a payee or a period to print fewer rows. With `--json`, the answer is the response with `request/answer-too-long`, with the same status. If `register --json` had already printed rows, standard output holds a JSON document cut short, which does not parse, the line is on stderr, and the status is 1.
