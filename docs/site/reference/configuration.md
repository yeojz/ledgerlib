# Config

Choose which plugins run, set their options and change rule severities for every journal in a run.

Provided by the command-line tool and the [MCP server](../commands/mcp-server.md), which read the config file, and by the built-in plugins, which all load unless the file turns one off.

The built-in plugins, with what each needs and does, are listed on [Plugins](../plugins/index.md).

## Features

### The config file

A config file is a text file named `config.ledgerlib`. It holds `#ledgerlib` lines, written as a journal's [frontmatter](../extensions/frontmatter.md) writes them, with comments, comment blocks and blank lines between them. The table below lists the lines a config reads; a journal shares only its `option` and `rule` lines, and has a `plugin uses` line of its own that a config refuses. An empty file changes nothing. This one loads a plugin of your own, turns off a built-in one, sets an option and a rule, and sets how long the MCP server waits:

```text
; settings for every journal in this folder
#ledgerlib plugin import ./payees.mjs
#ledgerlib plugin disable instruments
#ledgerlib option payees top 2
#ledgerlib rule accounts/undeclared-account warning
#ledgerlib set mcp timeout 60
```

| Line                                        | Meaning                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#ledgerlib plugin import <specifier>`      | Loads a plugin from a file beside the config file, written `./` and its path, or from an installed package. See [Importing plugins](importing-plugins.md).      |
| `#ledgerlib plugin disable <name>`          | Turns a built-in plugin off. Every built-in plugin loads unless a line turns it off. See [Turning off a built-in plugin](#turning-off-a-built-in-plugin).       |
| `#ledgerlib option <plugin> <name> <value>` | Sets one option of a plugin for every journal, the value written as JSON. See [Setting plugin options](#setting-plugin-options).                                |
| `#ledgerlib rule <code> <severity>`         | Sets a rule's severity, `error`, `warning` or `off`, for every journal. See [Changing rule severities](#changing-rule-severities).                              |
| `#ledgerlib set <surface> <name> <value>`   | Sets one of a surface's own settings, the value written as JSON. Only the MCP server has settings. See [The MCP server's settings](#the-mcp-server-s-settings). |
| `#ledgerlib config <name> <value>`          | Sets one of the config's own settings, which no journal can set. See [The decimals cap](#the-decimals-cap).                                                     |

Each line holds one setting, and the order of the lines means nothing. Ledger reads the file as an empty journal, since every line in it is a comment to ledger. A transaction, a directive or an include line in a config file is refused, and so is a `#ledgerlib plugin uses` line, which belongs at the top of a journal.

A config file is read whole or refused: any issue in it, even a line repeated with the same value, stops every command that reads it before any journal is read.

Every journal of one run is read with the same config, so they are all held to the same standard. A journal can still name the plugins it needs and tighten a rule for itself in its own frontmatter.

### Finding the file

The command-line tool looks for `config.ledgerlib` in the working directory, then in the directory above it, and so on up to the top of the file system. The nearest file wins and is used alone: nothing is merged across files. A file in a parent directory, such as your home directory, applies to every folder beneath it that has no file of its own.

The [MCP server](../commands/mcp-server.md) does not search. It reads a file only when you pass one with `--config`; otherwise every built-in plugin runs with its defaults and the server's own defaults apply, and a `config.ledgerlib` in or above the folder it serves is ignored. The file's name ends in neither `.journal` nor `.ledger`, so the server never lists it as a journal.

This folder holds a file next to `home.journal` and a quiet `2023` folder below it.

```text
accounts/
  config.ledgerlib
  home.journal
  2023/
```

With this `config.ledgerlib`:

```text
#ledgerlib plugin disable register
#ledgerlib plugin disable lots
#ledgerlib plugin disable instruments
```

`ledgerlib plugins` names the file in use. Run from `accounts/2023`, it finds the one in `accounts`.

```sh
ledgerlib plugins
```

```text
Config file: accounts/config.ledgerlib
  commodities
  accounts
  balancing
  budget (reports: budget)
  journal-references
  tags
  prices
  uuid (reports: transactions)
  balance (reports: balance)
  format
  print (reports: print)
```

The tool prints the full path of the file, in this listing and in its messages; this page shows it from the folder that holds `accounts`. To use a particular file wherever you are, name it with `--config`, which skips the search.

```sh
ledgerlib balance --config ../config.ledgerlib ../home.journal
```

With no file at all, every built-in plugin runs with its default severities and `ledgerlib plugins` says `Config file: none found, so every built-in plugin runs`. `format` and `uuid` read only the journal and its frontmatter, so they do not read the config and refuse `--config`.

### Turning off a built-in plugin

Every built-in plugin loads unless a `#ledgerlib plugin disable` line names it. The file above turns off `register`, `lots` and `instruments`, so those commands are gone for this folder. Run from `accounts`:

```sh
ledgerlib register home.journal
```

```text
accounts/config.ledgerlib: error: No loaded plugin provides the "register" report. Remove the #ledgerlib plugin disable line of the plugin that provides it from the config file, or import a plugin that provides it.
```

A plugin needs the plugins that [Plugins](../plugins/index.md) lists under Needs, so a plugin another loaded plugin needs cannot be turned off alone; turn off the plugins that need it too. The `uuid` plugin cannot be turned off at all, and so neither can `tags`, which it needs: with it off, nothing would say that ledger reads two transactions of one uuid as one, so its disable line refuses the file unless a plugin you import takes its name. A disable line is also how a plugin you import takes the place of a built-in one with the same name. A plugin's declared name is its only name: there is no alias or prefix for a built-in.

### Changing rule severities

Give a rule of a loaded plugin `error`, `warning` or `off` with a `#ledgerlib rule` line, and a rule with a floor no lower than its floor. Core codes such as `core/unclaimed-directive` work too. This `config.ledgerlib` turns on the undeclared-account check, which is off by default, as a warning.

```text
#ledgerlib rule accounts/undeclared-account warning
```

::: details Full journal: `home.journal`

```text
account Assets:Bank:Checking
account Income:Salary

2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance home.journal
```

```text
home.journal:9:1: warning: The account "Expenses:Groceries" is used but never declared. Add "account Expenses:Groceries" above its first use, or check the account name for a typo. [accounts/undeclared-account]
          980.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

A journal can still tighten a rule in its own frontmatter, never loosen it; see [Rule severities](../extensions/rule-severities.md).

A few rules have a floor, the lowest severity a config may give them, because below it ledgerlib would read some journals otherwise than ledger without saying so. A line that sets one below its floor refuses the file, with the code `config/guarded-rule` in a `--json` answer and from the MCP server where any other config issue is `config/invalid`, and a line at the floor or above is read as any other. [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) lists them.

### Setting plugin options

A `#ledgerlib option` line sets one option of a plugin for every journal of the run. For a plugin the file sets options for, its options replace the options in each journal's frontmatter, and the keys are never merged, so every journal is calculated alike. Each option line of that plugin in a journal then sets nothing, and is reported with a warning. The plugin must be loaded and must take options.

The built-in plugins with options are listed on [Plugin options](../extensions/plugin-options.md). Two of them, `prices` and `format`, take them only from each journal's frontmatter, so a file that sets them is refused: a `from` read by every journal would make the price journal name itself, and one formatter style would lay out journals that ask for different ones alike. The third, `journal-references`, takes its `allow-unpaired` only from this file, because it loosens a journal's own warnings, which a journal may not do itself; each journal line that sets it is warned of and sets nothing. Other options in the file are for plugins you import; see [Importing plugins](importing-plugins.md) and [Plugin options](../extensions/plugin-options.md).

### The MCP server's settings

`#ledgerlib set mcp <name> <value>` lines hold the settings of the [MCP server](../commands/mcp-server.md). The server reads them once, when it starts.

```text
#ledgerlib set mcp timeout 60
#ledgerlib set mcp extensions [".journal", ".ledger", ".txt"]
```

`timeout` is the seconds a request may take, and `extensions` the file endings the server lists as journals. [MCP server](../commands/mcp-server.md#settings) gives each setting's limits and default.

The command-line tool ignores these settings, but it still checks them, so a mistake in one is reported by every command that reads the file.

### The decimals cap

`#ledgerlib config <name> <value>` lines hold the config's own settings, which apply to every command, the MCP server and a program alike, and which a journal cannot set. The first is the decimals cap: the decimal places a report row's amount is rounded to when its decimals never end, in the rows of `--json` and of the MCP server's answers. A row's amount is exact: a value whose decimals end, such as a written amount or lot price, is given in full whatever the cap, and a value rounded at the cap carries its exact value beside it as `fraction`. Transaction rows, a write's answer and `format` never pass through the cap.

```text
#ledgerlib config decimals-max 8
```

| Setting        | Meaning                                                                                                                                                                                                                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decimals-max` | A whole number from 0 to 18; the default is 5. The places a value whose decimals never end is rounded to, half away from zero, with its `fraction` beside it. Never fewer than the report's text shows for the commodity, so 0 gives the text's own places. A value whose decimals end is never cut. The report's text is not changed. |

A transaction row of the `transactions` report keeps every place the journal writes, whatever the cap, because a write takes it back.

### The default decimal mark

`#ledgerlib config decimal-mark` sets the decimal mark of every journal that declares none: `full-stop`, the default, reads `1,000.00`, and `comma` reads `1.000,00`. A journal declares its own with ledger's `--decimal-comma` line, which wins over this setting, so ledger reads the journal alike; each journal that the config gives a decimal comma is warned to add that line. [Commodities and amounts](../features/commodities.md#a-decimal-comma) shows both.

```text
#ledgerlib config decimal-mark comma
```

| Setting        | Meaning                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `decimal-mark` | `full-stop` or `comma`; the default is `full-stop`. The decimal mark of journals with no `--decimal-comma` line and no full-stop line. |

The command-line tool's `--decimal-comma` flag takes its place for one run.

### Plugins of your own, and programs

Some things a config can do are on pages of their own, for the readers who need them:

- [Importing plugins](importing-plugins.md): loading a plugin you or someone else wrote with a `#ledgerlib plugin import` line, where it may be loaded from, and the messages about imports.
- [Composing plugins in a program](composing-plugins.md): building the same kind of config in code, and why a config is data and never code.

## Troubleshooting

A mistake in the file prints `<file>: error: Line <n>: <message>` on stderr and exits with status 1, before any journal is read; the MCP server does the same before it starts serving. The file name is the one found, or the one given to `--config`. A line is printed for each issue.

The file is checked in two rounds, and one run shows every issue of the first. The first round needs no plugin of yours: every line's form, every repeat and near miss, disable lines, set lines, the options and rules of the built-in plugins and the core, and where each import line points: an import line in a build that runs only the built-in plugins or in a file found higher up, each `./` file's place and each package's resolution, none of which loads anything. The MCP server shows this round when it starts, as the command-line tool does. The second round runs only when the first finds nothing, once the plugins a file imports are loaded. [Importing plugins](importing-plugins.md#troubleshooting) describes both rounds in full and lists the messages about imports, of either round.

A few messages name no line, because they are about no line: the file cannot be read, a command whose report no loaded plugin provides, and a plugin's own refusal of a value it reads, which names the journal instead.

### Messages about the file and its lines

| Message                                                                                               | What to do                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `The file cannot be read. ...`, `The file was found but cannot be read. ...`                          | Check the path given to `--config`, and that you may read the file.                                                                                    |
| `A config has no ledgerlib line "...". ...`, `This line has no keyword. ...`                          | Use only the kinds of line in the table under [The config file](#the-config-file).                                                                     |
| `A plugin line in a config is ...`                                                                    | Write `#ledgerlib plugin import <specifier>` or `#ledgerlib plugin disable <name>`.                                                                    |
| `A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses ..." ...`   | Move the line to the top of the journal that needs the plugin.                                                                                         |
| `A config holds only ledgerlib lines, comments, comment blocks and blank lines, ...`                  | Move the transaction, directive or include line to a journal.                                                                                          |
| `This config already sets ...`, `This config already imports ...`, `This config already disables ...` | Keep one of the two lines, even when they say the same.                                                                                                |
| `This comment looks like a ledgerlib line but is read as an ordinary comment. ...`                    | Write the line as the message shows, starting `#ledgerlib` with no blank and in lowercase.                                                             |
| The same message for a note such as `# ledgerlib set aside some notes here`                           | A comment whose first words read like a config line is taken for a mistyped one. Reword the note, such as `; notes on ledgerlib: set aside some here`. |

### Messages about turning off a plugin

| Message                                                | What to do                                                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `There is no built-in plugin "pricez" to disable. ...` | Fix the spelling; the message lists the built-in plugins. To turn off a plugin you import, remove its import line. |
| `The plugin "prices" cannot be disabled alone, ...`    | Disable the plugins the message names too, or keep the plugin.                                                     |
| `No loaded plugin provides the "register" report. ...` | Remove the disable line of the plugin that provides the command.                                                   |

### Messages about rule severities

| Message                                                                 | What to do                                                                                                             |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `There is no rule "accounts/nope" for a loaded plugin or the core. ...` | Fix the code, or load the plugin that declares the rule.                                                               |
| `The rule "..." cannot be set to "off", below its floor "error": ...`   | Set the rule to its floor or above, or remove the line.                                                                |
| `The plugin "uuid" cannot be disabled: ...`                             | Remove the line; the `uuid` plugin and the `tags` plugin it needs stay on, unless a plugin you import is named `uuid`. |

### Messages about plugin options

| Message                                                                            | What to do                                                                                                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `The config sets options for the plugin "lots", which is not loaded. ...`          | Remove the plugin's disable line, or import it, or remove its option lines.                                        |
| `The plugin "commodities" takes no options. ...`                                   | Remove the option lines.                                                                                           |
| `The plugin "format" reads its options only from each journal's frontmatter, ...`  | Remove the option lines from the config and set them at the top of each journal. `prices` is refused the same way. |
| `journal "home": <the plugin's message about an option's value> [<plugin>/<rule>]` | A plugin refused a value the config gives it, for every journal; fix the value as the message says.                |

### Messages about the MCP server's settings

| Message                                                                                              | What to do                                                                                     |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `There is no surface "cli" to set. ...`, `The MCP server has no setting "...". ...`                  | Use only `#ledgerlib set mcp timeout` and `#ledgerlib set mcp extensions`.                     |
| `The MCP server's setting "timeout" must be ...`                                                     | Write a number of seconds of 1 or more and at most 2147483, such as `60`.                      |
| `The MCP server's setting "extensions" must be a list ...`, `The extension "journal" must start ...` | Write a JSON list of one or more extensions, each starting with a dot, such as `[".journal"]`. |

### Messages about the decimals cap

| Message                                                                                | What to do                                                                             |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `The config's setting "decimals-max" must be a whole number from 0 to 18, ...`         | Write a whole number such as `5`, without quotes.                                      |
| `The config has no setting "...". Its settings are "decimals-max" and "decimal-mark".` | Write `#ledgerlib config decimals-max <n>` or `#ledgerlib config decimal-mark <mark>`. |

### Messages about the default decimal mark

| Message                                                          | What to do                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| `The config's setting "decimal-mark" is full-stop or comma, ...` | Write `full-stop` or `comma`, without quotes, and nothing after it. |
| `This config already sets "decimal-mark" on line ...`            | Keep one `decimal-mark` line.                                       |

### Messages about the command line

| Message                                                                                  | What to do                                         |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `--config needs the path of a config file. ...` (status 2)                               | Write a path after `--config`.                     |
| `format reads only the journal and its frontmatter, so it does not read the config. ...` | Remove `--config`, or use `balance` or `register`. |

### Examples

A few of these, as they appear when run from `accounts` with `ledgerlib balance home.journal`. This file misspells a plugin name and gives the MCP server a timeout of 0, and one run reports both:

```text
#ledgerlib plugin disable pricez
#ledgerlib set mcp timeout 0
```

```text
accounts/config.ledgerlib: error: Line 1: There is no built-in plugin "pricez" to disable. The built-in plugins are commodities, accounts, balancing, budget, journal-references, tags, prices, uuid, balance, register, lots, instruments, format, print; to turn off a plugin you import, remove its import line.
accounts/config.ledgerlib: error: Line 2: The MCP server's setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.
```

This file names a rule no plugin declares:

```text
#ledgerlib rule accounts/nope warning
```

```text
accounts/config.ledgerlib: error: Line 1: There is no rule "accounts/nope" for a loaded plugin or the core. Fix the code, or load the plugin that declares it.
```

This file turns off a rule with a floor, which ledgerlib keeps an error because ledger reads an aliased commodity as the commodity it aliases:

```text
#ledgerlib rule commodities/commodity-alias off
```

```text
accounts/config.ledgerlib: error: Line 1: The rule "commodities/commodity-alias" cannot be set to "off", below its floor "error": ledgerlib would then read a journal otherwise than ledger without saying so. Set it to "error", or remove the line.
```

This file sets the MCP server's timeout on a line that only looks like a ledgerlib line:

```text
# ledgerlib set mcp timeout 60
```

```text
accounts/config.ledgerlib: error: Line 1: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib set mcp timeout 60.
```

This file turns off a plugin three others need:

```text
#ledgerlib plugin disable prices
```

```text
accounts/config.ledgerlib: error: Line 1: The plugin "prices" cannot be disabled alone, because the loaded plugins "balance", "register" and "instruments" require it. Disable them too, or remove this line.
```

This file sets a formatter style for the whole run, which only each journal's frontmatter may declare:

```text
#ledgerlib option format indent 2
```

```text
accounts/config.ledgerlib: error: Line 1: The plugin "format" reads its options only from each journal's frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.
```

This file holds a journal's line and gives the MCP server a timeout of 0:

```text
#ledgerlib plugin uses accounts
#ledgerlib set mcp timeout 0
```

```text
accounts/config.ledgerlib: error: Line 1: A config loads every built-in plugin and each one it imports, so "#ledgerlib plugin uses accounts" means nothing here. Write it at the top of a journal that needs "accounts", and remove it from the config.
accounts/config.ledgerlib: error: Line 2: The MCP server's setting "timeout" must be a number of seconds above 0 and at most 2147483, such as 60.
```

This file opens with a directive, which belongs in a journal, so the line after it comes too late as well:

```text
account Assets:Bank:Checking
#ledgerlib rule accounts/undeclared-account error
```

```text
accounts/config.ledgerlib: error: Line 1: A config holds only ledgerlib lines, comments, comment blocks and blank lines, so an "account" directive is refused here. Move it to a journal.
accounts/config.ledgerlib: error: Line 2: This ledgerlib line comes after the config's first entry, so it sets nothing. Move it above the first transaction or directive, with the config's other ledgerlib lines.
```

## Differences from ledger

| Case                                                                | ledger                                                                                     | ledgerlib                                                                                                                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Settings file](compatibility.md#what-the-extensions-add)           | Reads command-line options, one per line, from an init file such as `~/.ledgerrc`.         | Reads `config.ledgerlib`, `#ledgerlib` lines that choose plugins, options and rule severities, and has no command-line options in it. Ledger reads the file as an empty journal.                    |
| [Where the file is found](compatibility.md#what-the-extensions-add) | Tries a set of fixed places, or the file named with `--init-file`.                         | The command-line tool uses the nearest file from the working directory upward, or the file named with `--config`; the MCP server reads only the file named with `--config`. Files are never merged. |
| [Extending the tool](compatibility.md#what-the-extensions-add)      | Extends through Python, which can be embedded in a journal or loaded with `--import FILE`. | Loads plugins from installed packages, or from files inside the config file's folder, named in the file. A journal cannot cause code to load.                                                       |
