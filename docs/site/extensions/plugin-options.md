# Plugin options

Set a plugin's options for one journal with `#ledgerlib option` lines in its frontmatter. The built-in plugins in the table below take options: [`prices`](../plugins/prices.md), whose `from` reads prices from other journals of the set, and [`format`](../plugins/format.md), whose formatter style lays the journal out, both set in a journal; and [`journal-references`](../plugins/journal-references.md), whose `allow-unpaired` only the config sets.

| Plugin                                                   | Options                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [`prices`](../plugins/prices.md)                         | `from`, the journals whose `P` lines count as prices                                  |
| [`format`](../plugins/format.md)                         | `indent` and `amount-column`; see [format](../commands/format.md)                     |
| [`journal-references`](../plugins/journal-references.md) | `allow-unpaired`, in the config only; see [Journal references](journal-references.md) |

## Features

### The prices option from

A line `#ledgerlib option prices from [...]` in the [frontmatter](frontmatter.md) lists journal names in the [set](journal-sets.md), as one JSON list. This journal then reads their `P` lines as prices, in addition to its own. Only the `P` lines count; their transactions record no prices, even with a cost.

Full journal: `market.journal`

```text
P 2024-01-02 ACME $20.00
P 2024-02-01 ACME $25.00
```

```text
#ledgerlib option prices from ["market"]
```

::: details Full journal: `holdings.journal`

```text
#ledgerlib option prices from ["market"]

2024-01-02 Buy shares
    Assets:Brokerage    10 ACME @ $20.00
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance -V --now 2024-03-01 -j holdings=holdings.journal -j market=market.journal
```

```text
                 $50  Assets
               $-200    Bank:Checking
                $250    Brokerage
--------------------
                 $50
```

The shares are worth $250 at the February price. Price journals are read before the journal's own lines, so in one price commodity the journal's own line wins a tie; [Prices](../features/prices.md) covers ties across commodities.

### Options only a journal sets

The options of `prices` and `format` describe one journal, so only that journal's frontmatter sets them. A config file that sets them for the whole run is refused before any journal is read, rather than ignored: one `from` for every journal would make the price journal name itself, and one style for every journal would lay out journals that ask for different ones alike.

This file tries to stop every journal from reading another journal's prices:

```text
#ledgerlib option prices from []
```

```sh
ledgerlib balance -V --now 2024-03-01 -j holdings=holdings.journal -j market=market.journal --config no-sources.ledgerlib
```

```text
no-sources.ledgerlib: error: Line 1: The plugin "prices" reads its options only from each journal's frontmatter, so the config cannot set them. Remove its option lines from the config and set them at the top of each journal.
```

To read a journal without another's prices, remove its own `from` line. The config file still sets options, with the same option lines, for plugins you import that take them for the whole run; see [Config](../reference/configuration.md).

### Options only the config sets

The journal-references plugin's `allow-unpaired` turns off a warning for the journals it names, and a journal may not loosen its own rules, so only the [config file](../reference/configuration.md) sets it, with this line:

```text
#ledgerlib option journal-references allow-unpaired ["household"]
```

The same line at the top of a journal is warned of as `core/frontmatter-config-only-option` and sets nothing. [Journal references](journal-references.md) shows the option in the config file.

A plugin you write reads its options the same way ([Writing a plugin](../reference/writing-a-plugin.md)).

## Troubleshooting

Every mistake in a `prices` option is an error, reported as a diagnostic on the option's line. The [format](../commands/format.md) page lists the mistakes a style can hold.

| Message                                                                         | What to do                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)            | Add the journal with `-j`, or fix its name.                                    |
| [`core/unknown-option`](../reference/diagnostics.md#core)                       | Remove the option; the only one is `from`.                                     |
| [`prices/invalid-option`](../reference/diagnostics.md#prices)                   | Write `from` as a list of quoted journal names.                                |
| [`prices/repeated-price-journal`](../reference/diagnostics.md#prices)           | Remove the repeated name.                                                      |
| [`prices/price-journal-is-self`](../reference/diagnostics.md#prices)            | Remove this journal's own name; it reads its own prices.                       |
| `The plugin "prices" reads its options only from each journal's frontmatter...` | Remove the config file's `prices` option lines and set `from` in each journal. |

A misspelt option is reported with the options the plugin does have. This line says `frm` for `from`:

```text
#ledgerlib option prices frm ["market"]
```

::: details Full journal: `typo.journal`

```text
#ledgerlib option prices frm ["market"]

2024-01-02 Buy shares
    Assets:Brokerage    10 ACME @ $20.00
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance typo.journal
```

```text
typo.journal:1:1: error: The plugin "prices" has no option "frm". Remove it; its options are: "from". [core/unknown-option]
```

## Differences from ledger

| Case                                                                               | ledger                                      | ledgerlib                                                                                              |
| ---------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Prices kept in a file of their own](../reference/compatibility.md#price-journals) | Reads a price file named with `--price-db`. | Has no `--price-db`; a journal names price journals of the set with the prices plugin's `from` option. |
