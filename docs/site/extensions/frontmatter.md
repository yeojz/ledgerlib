# Frontmatter

Keep a journal's plugins, rule severities and plugin options inside the journal itself, as a few comment lines at its top.

Provided by the journal reader; no plugin is involved.

## Features

### The lines

Each setting is one line that starts with `#ledgerlib`. Ledger reads every one of them as an ordinary comment, so the journal stays a ledger journal.

```text
#ledgerlib plugin uses accounts
#ledgerlib option format indent 4
#ledgerlib option prices from ["market", "fx"]
#ledgerlib rule accounts/undeclared-account error
```

| Line                                        | Says                                                                                                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#ledgerlib plugin uses <name>`             | The journal needs this plugin. It loads nothing: the [config](../reference/configuration.md) chooses what runs.                                     |
| `#ledgerlib option <plugin> <name> <value>` | Sets one of the plugin's options, and also says the journal uses it. The value is JSON, so text is quoted. See [Plugin options](plugin-options.md). |
| `#ledgerlib rule <code> <severity>`         | Makes a rule stricter for this journal: `off`, `warning` or `error`, written without quotes. See [Rule severities](rule-severities.md).             |

Words are separated by spaces or tabs. An option's value is the rest of the line, so a list or a quoted text with spaces in it is fine, but nothing may follow it: a `;` note after the value makes the value something other than JSON. The lines describe only their own journal: they never name it (the [journal set](journal-sets.md) does), configure another journal or load code.

### Where they go

At the top of the journal, before its first transaction, directive or include line. Ordinary comments and comment blocks may sit among them. Each line starts at the first column: an indented `#ledgerlib` line is refused, because ledger reads it as part of the entry above it, and under a transaction as a posting. In a journal split into parts, only the lines of the file you name count; settings that several journals share belong in the config file.

Ledger's own `--decimal-comma` line, and the `#ledgerlib config decimal-mark full-stop` line, which say how the journal writes its numbers, belong among these lines too, as [Commodities and amounts](../features/commodities.md#a-decimal-comma) explains. Unlike the other lines, one in the wrong place is a syntax error, which no config or rule line can turn off: after the first entry it is `syntax/number-format-late`, and the two together are `syntax/number-format-conflict`, since ledger would read the journal's numbers differently.

### Using a plugin

A plugin the journal uses must be loaded, or the run fails instead of quietly lacking its checks. The command-line tool loads all the [built-in plugins](../plugins/index.md) unless the [config file](../reference/configuration.md) says otherwise. The config file is written in the same `#ledgerlib` lines; when it sets a plugin's options, they replace the journal's for that whole plugin, and each of the journal's option lines for it is reported with a warning.

```text
#ledgerlib plugin uses accounts
#ledgerlib plugin uses prices
```

::: details Full journal: `ok-fm.journal`

```text
#ledgerlib plugin uses accounts
#ledgerlib plugin uses prices

2024-03-01 Grocery store
    Expenses:Groceries    20.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance ok-fm.journal
```

```text
          -20.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

### Declaring a layout

The [`format`](../plugins/format.md) plugin reads a formatter style from these lines, so that the [format](../commands/format.md) command and the MCP server's write tools lay the journal out the same way:

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 48
```

The style, like the price journals of `prices`, describes this journal alone, so only its own lines set it: a config file that sets it is refused.

### Repeats

A setting written twice with the same value is a warning, and the extra line can go. Written twice with different values it is an error, and the first line stays in force.

## Troubleshooting

Each message points at the line it is about, and a line with a mistake sets nothing; the other lines still apply. A journal cannot change these severities; the [config](../reference/configuration.md) can.

::: details Full journal: `typo.journal`

```text
#ledgerlib plugin accounts
# ledgerlib rule accounts/undeclared-account error
#ledgerlib option format indent four

2024-03-01 Grocery store
    Expenses:Groceries    20.00 USD
    #ledgerlib plugin uses prices
    Assets:Bank:Checking
#ledgerlib plugin uses tags
```

:::

```sh
ledgerlib balance typo.journal
```

```text
typo.journal:1:1: error: A plugin line says what the journal does with the plugin. Write it as #ledgerlib plugin uses accounts. [core/frontmatter-invalid-line]
typo.journal:2:1: warning: This comment looks like a ledgerlib line but is read as an ordinary comment. Write it as #ledgerlib rule accounts/undeclared-account error. [core/frontmatter-near-miss]
typo.journal:3:1: error: The value of the option "indent" of the plugin "format" is not JSON. Write it as "four" if it is text. [core/frontmatter-invalid-value]
typo.journal:7:5: error: This ledgerlib line is indented, so ledger reads it as part of the entry above it, under a transaction as a posting. Move it to the top of the journal and start it at the first column. [core/frontmatter-indented-line]
typo.journal:8:1: error: This posting and an earlier one both leave out their amount. Only one posting in a transaction can do that; write the amount on all but one of them. [balancing/multiple-elided]
typo.journal:9:1: error: This ledgerlib line comes after the journal's first entry, so it sets nothing. Move it above the first transaction or directive, with the journal's other ledgerlib lines. [core/frontmatter-late-line]
```

| Message                                                                   | What to do                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`core/frontmatter-unknown-keyword`](../reference/diagnostics.md#core)    | Use `plugin uses`, `option` or `rule`; other ledgerlib lines belong in the config file.                                                                                                                                                            |
| [`core/frontmatter-invalid-line`](../reference/diagnostics.md#core)       | Write the line the message shows, with every word it needs and no more.                                                                                                                                                                            |
| [`core/frontmatter-invalid-value`](../reference/diagnostics.md#core)      | Write the value as JSON, with quotes around text, or the severity as a bare word.                                                                                                                                                                  |
| [`core/frontmatter-late-line`](../reference/diagnostics.md#core)          | Move the line to the top of the journal.                                                                                                                                                                                                           |
| [`core/frontmatter-indented-line`](../reference/diagnostics.md#core)      | Move the line to the top of the journal and start it at the first column.                                                                                                                                                                          |
| [`core/frontmatter-near-miss`](../reference/diagnostics.md#core)          | Spell the line as the message shows, with an ordinary space after `#ledgerlib`, or reword the comment.                                                                                                                                             |
| [`core/frontmatter-conflict`](../reference/diagnostics.md#core)           | Keep one of the two lines.                                                                                                                                                                                                                         |
| [`core/frontmatter-repeated`](../reference/diagnostics.md#core)           | Remove the extra line; it sets the same value again.                                                                                                                                                                                               |
| [`core/frontmatter-missing-plugin`](../reference/diagnostics.md#core)     | Fix the plugin's spelling, load it in the config, or remove the lines that name it.                                                                                                                                                                |
| [`core/frontmatter-unknown-rule`](../reference/diagnostics.md#core)       | Fix the rule code's spelling, load the plugin that declares it, or remove the line; a journal cannot set the frontmatter's own codes.                                                                                                              |
| [`core/frontmatter-loosened-rule`](../reference/diagnostics.md#core)      | Remove the line: a journal may only make a rule stricter than the config sets it.                                                                                                                                                                  |
| [`core/frontmatter-replaced-option`](../reference/diagnostics.md#core)    | The config file sets this plugin's options for every journal, so the line sets nothing: remove it, or remove the plugin's option lines from the config.                                                                                            |
| [`core/frontmatter-config-only-option`](../reference/diagnostics.md#core) | The plugin reads this option only from the config file, so the line sets nothing: move it to the config file. The same line written twice is reported as `core/frontmatter-repeated` or `core/frontmatter-conflict` first, like any repeated line. |

## Differences from ledger

| Case                                                                                   | ledger                                                                                                                                           | ledgerlib                                                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| [A `#ledgerlib` line](../reference/compatibility.md#what-the-extensions-add)           | Ignores it, as it ignores any comment line.                                                                                                      | Reads the setting on it; what it sets is ledgerlib's own.                                          |
| [An indented `#ledgerlib` line](../reference/compatibility.md#indented-ledgerlib-line) | Reads it as a posting under a transaction, ignores it under an `account` directive, and refuses it at the top of a file or after a comment line. | Refuses it wherever it sits.                                                                       |
| [A first line after a byte order mark](../reference/compatibility.md#byte-order-mark)  | Ignores a marked comment line of two or more words, refuses one of one word, and loses any other marked line.                                    | Reads a marked comment line of two or more words, such as a ledgerlib line, and refuses any other. |
