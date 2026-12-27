# Importing plugins

Load a plugin you or someone else wrote, from a file beside the config file or from an installed package.

Provided by the command-line tool and the [MCP server](../commands/mcp-server.md), which read the import lines of the [config file](configuration.md). [Writing a plugin](writing-a-plugin.md) is the guide to making one.

## Features

### The import line

A plugin you or someone else wrote is loaded with a `#ledgerlib plugin import` line, and is active once imported. Its default export must be a plugin factory, a function the tool calls once with the ledgerlib API and which returns the plugin, so the plugin uses the tool's own copy of ledgerlib wherever either is installed; see [Sharing a plugin](writing-a-plugin.md#sharing-a-plugin) for how to make one. What follows the word `import` follows Node.js's convention:

- A specifier that starts with `./` is a file inside the folder that holds the config file, such as `./payees.mjs` or `./plugins/payees.js`. It ends in `.js`, `.mjs` or `.cjs`, and has no empty, `.` or `..` part, no backslash, `%` or `:`. Each name must be spelled as its folder spells it, letter case and the way an accented letter is composed included, on every system, so a config that loads on macOS loads on Linux too. The file must stay inside the folder once every link is followed, and must be a regular file, not a folder. The folder is the one the config file's path names: a config file reached through a link, such as `elsewhere/c.ledgerlib` linking to `accounts/config.ledgerlib`, imports from `elsewhere`. A file name holding a blank cannot be imported, since a blank ends the specifier.
- Any other specifier is the name of an installed package, such as `@example.com/ledgerlib-payees`, optionally followed by a subpath such as `/plugin`. The package must be installed in the project that holds the file, wherever the command-line tool is installed, and must export an entry point under the `default` or `require` condition. When its `package.json` names a range for `@ledgerlib/core` among its `peerDependencies`, the tool's version of the core must be inside it. A path that does not start with `./`, a URL, a `#` alias and a module that comes with Node.js are refused.

### What the rule confines

The `./` rule confines the path written in the config file, not the plugin: it is no sandbox. A package name follows Node.js's resolution wherever it leads, and a file you import may import other files and packages of its own, which nothing confines. Import only plugins you trust.

### A build that runs only the built-in plugins

ledgerlib installed from npm can import plugins. Compiled into a single executable, it may be unable to load code from the disk, so whoever compiles it can make a build that runs only the built-in plugins. That build refuses every import line, wherever the config file is, without looking for the plugin. The rest of the config file works as in any other build:

```text
config.ledgerlib: error: Line 1: This build of ledgerlib runs only the built-in plugins, so it cannot import "./payees.mjs". Remove this import line, or use ledgerlib installed from npm, which can import plugins.
```

The choice is made when the executable is compiled, as [the contributor guide](https://github.com/yeojz/ledgerlib/blob/main/CONTRIBUTING.md#compiling-an-executable-with-bun) describes, and nothing in the config file or the environment turns it on or off.

### An example

This file loads the `payees` plugin from [Writing a plugin](writing-a-plugin.md), kept as `payees.mjs` beside it, sets its `top` option and turns its unused-payee check into an error:

```text
; plugins kept beside this file
#ledgerlib plugin import ./payees.mjs
#ledgerlib option payees top 2
#ledgerlib rule payees/unused-payee error
```

::: details Full journal: `household.journal`

```text
#ledgerlib option payees top 3

payee Grocery store
payee Employer
payee Gym

2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries         20.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance household.journal
```

```text
household.journal:1:1: warning: The config sets the options of the plugin "payees" for every journal, so this line sets nothing. Remove it, or remove the plugin's options from the config. [core/frontmatter-replaced-option]
household.journal:5:1: error: The payee "Gym" is declared but has no transaction. [payees/unused-payee]
```

### Which file may import

An imported plugin cannot share a name with a built-in one unless a disable line turns the built-in off. Loading a plugin runs its code, so a file may hold import lines only when you chose that file: you named it with `--config`, or it sits in the folder you ran the command-line tool from. A file the tool finds higher up is refused if it holds an import line, because it may belong to someone else. The MCP server never searches, so every file it reads was named by you and may import plugins, both files and packages. Run the command-line tool from `accounts/2023`, in the folder shown on [Config](configuration.md#finding-the-file), where the file is `accounts/config.ledgerlib` and imports `./payees.mjs`:

```text
accounts/config.ledgerlib: error: Line 1: This import line is in a config file found in a parent of the working directory, and only a config file in the working directory or one given with --config may load plugins. Run ledgerlib from accounts, or pass --config accounts/config.ledgerlib.
```

A file found higher up can still turn off built-in plugins and set options and rules.

## Troubleshooting

A mistake in an import line is reported like any other in the config file: `<file>: error: Line <n>: <message>` on stderr, with exit status 1, before any journal is read. [Config](configuration.md#troubleshooting) lists the messages about the file's other lines.

The file is checked in two rounds. The first needs no plugin of yours and runs before any import line loads anything: every line's form, every repeat and near miss, disable lines, set lines, options and rules of the built-in plugins and the core, an import line in a build that runs only the built-in plugins or in a file found higher up, each `./` file's place, and each package's resolution and its range for `@ledgerlib/core`, which read the package's description and run none of its code. The MCP server shows this round when it starts, as the command-line tool does. One run shows every issue of this round. Only when it finds none are the imports loaded, and a second round checks what needs them: an import that fails while loading, has no plugin factory as its default export or whose factory gives no plugin, an import whose plugin has a name no plugin may have, clashes with another plugin's name or requires one nothing loads, and options, rules and disable lines that name an imported plugin or a built-in it replaces. So an issue of the second round shows only once the first round's are fixed. When an import fails, the second round checks only the option names and rules of the imports that did load, since anything else a line names the failed import may provide; the rest shows once that import loads.

| Message                                                                                                                                                                                                | What to do                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `The plugin "payees" has no option "nokey". ...`                                                                                                                                                       | Remove the line; the message lists the plugin's options.                                                                                                                                                                                                                                                                 |
| `The import "..." provides the plugin "...", which requires the plugin "...", and nothing loads it. ...`                                                                                               | Import the plugin it needs, remove that plugin's disable line, or remove the import line.                                                                                                                                                                                                                                |
| `The import "..." is not a regular file, ...`                                                                                                                                                          | Name the plugin's file itself, not a pipe or a device.                                                                                                                                                                                                                                                                   |
| `An import line names one plugin to load. ...`                                                                                                                                                         | Write one specifier after `import`. A file name holding a blank cannot be imported: rename the file.                                                                                                                                                                                                                     |
| `The plugin "..." is not built in but loaded by the import on line ...`                                                                                                                                | Remove the disable line, or the import line.                                                                                                                                                                                                                                                                             |
| `The import "..." is not a file this config may load. ...`                                                                                                                                             | Write `./` and a path inside the config file's folder, ending in `.js`, `.mjs` or `.cjs`.                                                                                                                                                                                                                                |
| `The import "..." is neither a path that starts with ./ nor an installed package's name. ...`                                                                                                          | Write a file as `./` and its path, or name a package.                                                                                                                                                                                                                                                                    |
| `The import "..." leads outside the folder that holds ...`                                                                                                                                             | Keep the plugin's file inside the config file's folder, or install it as a package.                                                                                                                                                                                                                                      |
| `Cannot find the file "..." in the folder that holds ...`, `The import "..." is a folder, not a file. ...`                                                                                             | Check the file's name, and name the file itself.                                                                                                                                                                                                                                                                         |
| `The import "..." names ..., which the folder spells ..., so it is not loaded on any system. ...`                                                                                                      | Write each name as the folder spells it, letter case included. If the two look the same, an accented letter is composed differently: copy the name from the folder.                                                                                                                                                      |
| `This build of ledgerlib runs only the built-in plugins, so it cannot import "...". ...`                                                                                                               | Remove the import line, or install ledgerlib from npm and run that, which can import plugins.                                                                                                                                                                                                                            |
| `Cannot find the package "...". ...`                                                                                                                                                                   | Install the package in the project that holds the file, or remove the import line.                                                                                                                                                                                                                                       |
| `The package "..." has no entry point that can be loaded. ...`                                                                                                                                         | The package must export under the `default` or `require` condition.                                                                                                                                                                                                                                                      |
| `The import "..." does not export a plugin factory as its default. ...`                                                                                                                                | The module's default export must be a function that takes the ledgerlib API and returns the plugin, as `export default (ledgerlib) => ledgerlib.definePlugin({ ... })`. A plugin that exports the plugin object itself was written for an earlier version; see [Writing a plugin](writing-a-plugin.md#sharing-a-plugin). |
| `The plugin factory that the import "..." exports did not return a plugin. ...`                                                                                                                        | The factory must return what `ledgerlib.definePlugin` gives.                                                                                                                                                                                                                                                             |
| `The plugin factory that the import "..." exports returned a promise. ...`                                                                                                                             | The factory is `async` or returns a promise. Make it return the plugin itself; work that has to wait belongs in the plugin's `load` hook, which may be asynchronous.                                                                                                                                                     |
| `The plugin factory that the import "..." exports returned a value that fails when it is read. ...`                                                                                                    | Reading one of the value's fields, such as its `name` or `then`, threw. The factory must return what `ledgerlib.definePlugin` gives, with no field that throws when it is read.                                                                                                                                          |
| `The plugin factory that the import "..." exports threw while making its plugin. ...`                                                                                                                  | The factory failed; check that the plugin was built for this version of ledgerlib.                                                                                                                                                                                                                                       |
| `The import "..." failed while loading. ...`                                                                                                                                                           | The plugin threw while loading; check that it was built for this version of ledgerlib.                                                                                                                                                                                                                                   |
| `The package "..." is made for @ledgerlib/core "...", and this ledgerlib is ..., outside that range. ...`                                                                                              | Install a version of the plugin made for the tool's version, or a version of the tool inside the plugin's range. The message names the version of the tool's `@ledgerlib/core`; a release gives every ledgerlib package one version, so `ledgerlib --version` prints the same one.                                       |
| `The package "..." names @ledgerlib/core "..." in its peerDependencies, which is not a version range. ...`                                                                                             | The plugin's `package.json` is wrong: its author writes a range such as `^0.1.0` there.                                                                                                                                                                                                                                  |
| `The package "..." has a package.json that is not valid JSON, so it is not loaded. ...`                                                                                                                | The plugin's `package.json` cannot be read, so neither Node.js nor the tool can load it. Install another version of the plugin.                                                                                                                                                                                          |
| `Two copies of @ledgerlib/core are loaded, ... and the plugin "..." made by ... reached ....`, `Two copies of @ledgerlib/core ... are loaded, and the plugin "..." made by one reached the other. ...` | The factory made its plugin with a copy of the core it imported itself (`core/second-copy`), not with the API it was given. Its author takes `definePlugin` and every key from the API, as [Writing a plugin](writing-a-plugin.md#sharing-a-plugin) shows.                                                               |
| `The import "..." provides a plugin named "...", which is a built-in plugin. ...`                                                                                                                      | Add a disable line for the built-in to load the import in its place, or remove the import line.                                                                                                                                                                                                                          |
| `This import line is in a config file found in a parent of the working directory ...`                                                                                                                  | Run from the folder that holds the file, or pass `--config <path>`.                                                                                                                                                                                                                                                      |

### Examples

As they appear when run from `accounts`, the folder on [Config](configuration.md#finding-the-file), with `ledgerlib balance home.journal`.

This file imports the `payees` plugin and sets an option it does not read, found once the plugin is loaded:

```text
#ledgerlib plugin import ./payees.mjs
#ledgerlib option payees nokey 2
```

```text
accounts/config.ledgerlib: error: Line 2: The plugin "payees" has no option "nokey". Remove the line; its options are "top".
```

This file imports a file from the folder above, and then one through a link that leads there, `linked.mjs`:

```text
#ledgerlib plugin import ./../shared/payees.mjs
```

```text
accounts/config.ledgerlib: error: Line 1: The import "./../shared/payees.mjs" is not a file this config may load. Write ./ and then a path inside the config file's folder, with no empty, "." or ".." part and no backslash, "%" or ":", ending in .js, .mjs or .cjs.
```

```text
#ledgerlib plugin import ./linked.mjs
```

```text
accounts/config.ledgerlib: error: Line 1: The import "./linked.mjs" leads outside the folder that holds accounts/config.ledgerlib, so it is not loaded. Keep the plugin's file inside that folder, or install it as a package.
```
