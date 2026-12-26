# Commodities and amounts

Write amounts in any currency, share or unit, and let the reports work out how to print them.

Provided by [`commodities`](../plugins/commodities.md) and [`balance`](../plugins/balance.md).

## Features

### Writing an amount

A commodity goes before the number (`$20.00`) or after it (`20.00 EUR`), with an optional space. The sign goes before the whole amount, or between a prefix commodity and the number. A full stop starts the decimals, and a comma may stand between groups of exactly three digits, as in `1,000.00`. A journal that declares the decimal comma writes the two the other way round, as [A decimal comma](#a-decimal-comma) shows.

```text
2024-01-01 * Forms
    Assets:Wallet    $1,000.00
    Assets:Wallet    -$5.00
    Assets:Wallet    12.50 EUR
    Assets:Wallet    SGD 6
```

::: details Full journal: `forms.journal`

```text
2024-01-01 * Forms
    Assets:Wallet    $1,000.00
    Assets:Wallet    $-20.00
    Assets:Wallet    -$5.00
    Assets:Wallet    12.50 EUR
    Assets:Wallet    -3.00 EUR
    Assets:Wallet    4 SGD
    Assets:Wallet    SGD 6
    Equity:Opening
```

:::

```sh
ledgerlib balance forms.journal
```

```text
             $975.00
            9.50 EUR
              10 SGD  Assets:Wallet
            $-975.00
           -9.50 EUR
             -10 SGD  Equity:Opening
--------------------
                   0
```

`$1,000.00`, `$-20.00` and `-$5.00` count in one commodity, as do `4 SGD` and `SGD 6`.

### Commodity names

A name is a run of characters with no whitespace, digits or control characters, and none of these:

```text
. , ; : ? ! - + * / ^ & | = < > [ ] ( ) { } @ ~ "
```

`$`, `USD` and `ACME` are fine. A name in double quotes is refused.

### How a commodity prints

The style comes from the amounts in the journal, one commodity at a time. The [`commodities`](../plugins/commodities.md) plugin works it out, and every report and message prints that commodity the same way.

| Style      | Rule                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Position   | If any amount uses a suffix, a space, or a group mark, the printed style uses it, in any order.                                                               |
| Decimals   | The most any amount of that commodity shows.                                                                                                                  |
| Price only | A commodity seen only in `P` lines, costs or lot prices, with no format line, prints as a prefix with no space, no group mark and no decimals, as `SGD12346`. |

A `format` line can set the style instead, as [Declaring a style](#declaring-a-style) shows.

```text
2024-01-01 * First sight
    Assets:Wallet    5 EUR
    Assets:Wallet    $2
2024-01-02 * More digits and a space
    Assets:Wallet    1,000.255 EUR
    Assets:Wallet    $ 3.5
```

::: details Full journal: `style.journal`

```text
2024-01-01 * First sight
    Assets:Wallet    5 EUR
    Assets:Wallet    $2
    Equity:Opening   -5 EUR
    Equity:Opening   $-2

2024-01-02 * More digits and a space
    Assets:Wallet    1,000.255 EUR
    Assets:Wallet    $ 3.5
    Equity:Opening   -1,000.255 EUR
    Equity:Opening   $-3.5
```

:::

```sh
ledgerlib balance style.journal
```

```text
               $ 5.5
       1,005.255 EUR  Assets:Wallet
              $ -5.5
      -1,005.255 EUR  Equity:Opening
--------------------
                   0
```

Every euro prints with three decimals and a comma, even the bare `5`; every dollar with one decimal and a space.

### Declaring a style

A `format` line under a `commodity` directive sets that commodity's style with a sample amount: where the commodity goes, the space, the group mark and the number of decimals. Amounts written with more decimals print rounded to it, a format without a group mark prints none, and a commodity that only appears in prices prints this way too. The sign and the digits of the sample do not matter.

Where the line sits matters. Amounts written before it are combined with it by the rules above, and from the line on, no amount changes the style. Put the `commodity` directive at the top of the journal so its format is the whole story. Only the first format of a commodity counts.

```text
commodity EUR
    format EUR 1,000.00
```

::: details Full journal: `format.journal`

```text
commodity EUR
    format EUR 1,000.00

2024-01-01 * Opening
    Assets:Wallet    1234.5678 EUR
    Equity:Opening

2024-01-02 * Gold
    Assets:Vault    1.5 GLD
    Equity:Opening

commodity GLD
    format 1,000.000 GLD

2024-01-03 * More gold
    Assets:Vault    GLD 1000
    Equity:Opening
```

:::

```sh
ledgerlib balance format.journal
```

```text
        EUR 1,234.57
       1,001.500 GLD  Assets
       1,001.500 GLD    Vault
        EUR 1,234.57    Wallet
       EUR -1,234.57
      -1,001.500 GLD  Equity:Opening
--------------------
                   0
```

Euros print as the format says, rounded to two decimals. Gold was first written as `1.5 GLD`, so its format keeps the commodity after the number with a space, adds the comma and three decimals, and the later `GLD 1000` changes nothing.

### A decimal comma

A journal written with a comma before the decimals and a full stop between groups of three digits, as in `1.000,00 EUR`, says so with ledger's own `--decimal-comma` line, on a line of its own at the top of the journal:

```ledger
--decimal-comma

2024-01-01 Opening balance
    Assets:Bank:Checking    1.000,00 EUR
    Equity:Opening

2024-01-05 Fuel
    Expenses:Fuel    12,500 EUR
    Assets:Bank:Checking
```

```console
$ ledgerlib balance decimal-comma.journal
         987,500 EUR  Assets:Bank:Checking
      -1.000,000 EUR  Equity:Opening
          12,500 EUR  Expenses:Fuel
--------------------
                   0
```

The line covers the whole journal, the parts it includes as well, and ledger reads it the same way. Under it `1.000 EUR` is one thousand and `1,5 EUR` is one and a half, and a full stop before the decimals or a comma between groups is refused. A `format` line under a `commodity` directive is written in the same marks, as in `format 1.000,00 EUR`. Report rows, `--json` and the MCP server still give each quantity with a full stop, such as `12.500`, so a program reads one notation from every journal. The MCP server's write tools take quantities with a full stop too, and write them into such a journal in its marks.

Put the line at the top of the journal, among its ledgerlib lines and above its first transaction, directive or include line, and only in the journal's own file, never in a part it includes. Below the first of those it is refused, and no config can let it through, as ledger would read the journal's numbers differently. A journal may also say it uses the full stop, with `#ledgerlib config decimal-mark full-stop` among its ledgerlib lines; ledger reads that line as a comment.

When most of your journals use a decimal comma, the config file can make it the default for every journal that declares none, with `#ledgerlib config decimal-mark comma`, and the command-line tool's `--decimal-comma` flag does the same for one run. Each journal read with a decimal comma that way is warned to add the line, because ledger reading the file on its own would read its amounts with a full stop:

```console
$ ledgerlib balance --decimal-comma undeclared.journal
undeclared.journal:1:1: warning: This journal is read with a decimal comma only because the run's default says so, and ledger reading it alone would read its amounts with a full stop. Write --decimal-comma on a line of its own at the top of the journal. [core/number-format-from-default]
        1.000,00 EUR  Assets:Bank:Checking
       -1.000,00 EUR  Equity:Opening
--------------------
                   0
```

Here `undeclared.journal` is the opening balance above without its `--decimal-comma` line. A journal that holds `#ledgerlib config decimal-mark full-stop` keeps the full stop under either default; under the flag it is warned as `core/number-format-flag-not-applied`, so that a journal the flag does not reach is not missed.

### Amounts without a commodity

A bare number prints as its exact value, with trailing zeros dropped and no group mark.

Full journal: `bare.journal`

```text
2024-01-01 * Bare
    Assets:Counter    1,000.50
    Assets:Counter    2.250
    Equity:Opening
```

```sh
ledgerlib balance bare.journal
```

```text
             1002.75  Assets:Counter
            -1002.75  Equity:Opening
--------------------
                   0
```

In a journal with the `--decimal-comma` line a bare number prints with a comma before its decimals, still with no group mark, as ledger prints it.

Full journal: `bare-comma.journal`

```text
--decimal-comma

2024-01-01 * Bare
    Assets:Counter    1.000,50
    Assets:Counter    2,250
    Equity:Opening
```

```sh
ledgerlib balance bare-comma.journal
```

```text
             1002,75  Assets:Counter
            -1002,75  Equity:Opening
--------------------
                   0
```

### Rounding

Amounts are kept exactly and rounded only for display. A value exactly halfway rounds away from zero, and totals still add up because they use the exact amounts. `-V` is explained on [Valuation](valuation.md).

```text
P 2024-01-01 ACME 0.125 USD
```

::: details Full journal: `ties.journal`

```text
P 2024-01-01 ACME 0.125 USD

2024-01-02 * Holdings
    Assets:Shed    1 ACME
    Equity:Opening

2024-01-03 * Cash
    Assets:Cash    1.00 USD
    Equity:Cash
```

:::

```sh
ledgerlib balance -V --now 2024-03-01 ties.journal
```

```text
            1.13 USD  Assets
            1.00 USD    Cash
            0.13 USD    Shed
           -1.13 USD  Equity
           -1.00 USD    Cash
           -0.13 USD    Opening
--------------------
                   0
```

### The commodity directive

`commodity USD` declares a commodity. The name is required. A `format` line under it sets the style, as above. An `alias` line is refused: ledger reads amounts written in the alias as the declared commodity, and ledgerlib does not, so the two would show other balances. A `value` line is refused too: ledger values the commodity by it in place of prices, as [Valuation](valuation.md#a-value-line-under-a-declaration) shows. Either line is refused even when no posting writes the alias or holds the commodity, because ledger would apply it to the first one that does. A `default` line is refused as well: ledger marks the commodity as the default one, which changes what `-V` converts, as [Valuation](valuation.md#a-default-commodity) shows. Other indented lines, such as `note`, are kept when printing but not read.

Full journal: `alias.journal`

```text
commodity USD
    alias UNIT

2024-01-05 Grocery store
    Expenses:Groceries    20.00 UNIT
    Assets:Bank:Checking
```

```sh
ledgerlib balance alias.journal
```

```text
alias.journal:2:1: error: ledger reads amounts written in "UNIT" as "USD" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write those amounts in "USD", or declare "commodity UNIT" if it is a commodity of its own. [commodities/commodity-alias]
```

## Troubleshooting

| Message                                                                            | What to do                                                                                                                                                                       |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`commodities/missing-commodity-name`](../reference/diagnostics.md#commodities)    | Write the name, as in `commodity EUR`.                                                                                                                                           |
| [`commodities/invalid-format`](../reference/diagnostics.md#commodities)            | Write one amount after `format`, as in `format 1,000.00 EUR`, with nothing after it but a comment.                                                                               |
| [`commodities/format-commodity-mismatch`](../reference/diagnostics.md#commodities) | Write the format in the commodity the directive names: `format 1,000.00 EUR` under `commodity EUR`.                                                                              |
| [`commodities/commodity-alias`](../reference/diagnostics.md#commodities)           | Remove the `alias` line and write the amounts in the declared commodity, or declare the alias as a commodity of its own.                                                         |
| [`commodities/commodity-value`](../reference/diagnostics.md#commodities)           | Remove the `value` line; the usual way to value a commodity is a `P` line, which applies to every holding of it.                                                                 |
| [`commodities/commodity-default`](../reference/diagnostics.md#commodities)         | Remove the `default` line.                                                                                                                                                       |
| [`syntax/invalid-amount`](../reference/diagnostics.md#syntax)                      | A lone comma, as in `1,5 EUR`, is not a quantity in a journal with no `--decimal-comma` line. Write `1.5 EUR`, or add the line. Under the line, write `1,5 EUR`, not `1.5 EUR`.  |
| [`syntax/unexpected-text`](../reference/diagnostics.md#syntax)                     | Write `1000.00 EUR`, not `1.000,00 EUR`, or add a `--decimal-comma` line, and drop the double quotes from a commodity name.                                                      |
| [`syntax/number-format-after-amount`](../reference/diagnostics.md#syntax)          | Move the `--decimal-comma` line, or the full-stop line, above the journal's first amount and its first include line.                                                             |
| [`syntax/number-format-late`](../reference/diagnostics.md#syntax)                  | Move the `--decimal-comma` line above the journal's first transaction, directive or include line, with its ledgerlib lines.                                                      |
| [`syntax/number-format-in-part`](../reference/diagnostics.md#syntax)               | Remove the line from the included part and write it once, at the top of the journal that includes it.                                                                            |
| [`syntax/number-format-conflict`](../reference/diagnostics.md#syntax)              | Keep one declaration: a `--decimal-comma` line or a full-stop line, not both.                                                                                                    |
| [`core/number-format-from-default`](../reference/diagnostics.md#core)              | Write `--decimal-comma` on a line of its own at the top of the journal, so ledger reads it the same way.                                                                         |
| [`core/number-format-flag-not-applied`](../reference/diagnostics.md#core)          | The journal states the full stop, so `--decimal-comma` leaves it alone. Remove the full-stop line if the journal uses a decimal comma, and write `--decimal-comma` in its place. |

## Differences from ledger

| Case                                                                                              | ledger                                                                                  | ledgerlib                                                                                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [A decimal comma nothing declares](../reference/compatibility.md#european-numbers)                | Reads a lone comma as a decimal comma, as in `1,5 EUR`, with no `--decimal-comma` line  | Refuses it; a journal declares a decimal comma with its `--decimal-comma` line                       |
| [Where `--decimal-comma` goes](../reference/compatibility.md#decimal-comma-line)                  | Reads the line anywhere, from there on, into every later file                           | Reads it only at the top of the journal's root file, and refuses it elsewhere                        |
| [The `--decimal-comma` flag and the default](../reference/compatibility.md#decimal-comma-default) | The flag reads every file with a decimal comma                                          | The flag and the config's default apply only to journals that declare no format, each with a warning |
| [Quantities in rows](../reference/compatibility.md#decimal-comma-rows)                            | Its csv writes `12,5` under the option                                                  | Rows, `--json` and the MCP server write `12.5`                                                       |
| [Quoted commodities](../reference/compatibility.md#quoted-commodities)                            | Accepts a name in double quotes, such as `"MUTUAL 1"`                                   | Refused as `syntax/unexpected-text`                                                                  |
| [Rounding ties](../reference/compatibility.md#rounding-ties)                                      | Is not consistent when a value is exactly halfway                                       | Always rounds away from zero                                                                         |
| [Text after a format](../reference/compatibility.md#text-after-a-format)                          | Ignores anything after the sample amount, as in `format 1,000.00 EUR 3`                 | Refused as `commodities/invalid-format`                                                              |
| [`alias` under `commodity`](../reference/compatibility.md#declaration-lines)                      | Reads the alias as the declared commodity, so `10 UNIT` under `alias UNIT` is `10 USD`. | Refuses the line as `commodities/commodity-alias`.                                                   |
| [`value` under `commodity`](../reference/compatibility.md#value-lines)                            | Values the commodity by the line, in place of prices, under `-V` and `-X`.              | Refuses the line as `commodities/commodity-value`.                                                   |
| [`default` under `commodity`](../reference/compatibility.md#default-commodity)                    | Marks the default commodity, which leaves some commodities unconverted under `-V`.      | Refuses the line as `commodities/commodity-default`.                                                 |
