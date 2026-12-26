# Valuation

Show a report at market value in another commodity, or at cost, with `-V`, `-X`, `-B` and `--now`.

Provided by [`prices`](../plugins/prices.md), [`balance`](../plugins/balance.md), [`register`](../plugins/register.md), [`tags`](../plugins/tags.md), [`accounts`](../plugins/accounts.md) and [`commodities`](../plugins/commodities.md).

## Features

The flags are listed on [balance](../commands/balance.md) and [register](../commands/register.md). The examples use two journals, folded here once.

::: details Full journal: `prices.journal`
```text
P 2024-01-01 EUR 1.10 USD
P 2024-01-01 USD 1.35 SGD
P 2024-02-01 EUR 1.20 USD
P 2024-02-01 12:00:00 EUR 1.25 USD
```
:::

::: details Full journal: `personal.journal`
```text
#ledgerlib option prices from ["market"]

2024-01-01 Opening balances
    Assets:Bank:Checking     1,000.00 USD
    Assets:Bank:Travel       1,000.00 EUR
    Assets:Bank:Singapore    1,000.00 SGD
    Equity:Opening

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```
:::

### Market value, -V

`-V` takes each commodity to the commodity of its latest price at the valuation moment. A commodity that some price is written in is never valued, so here only `EUR` converts.

```sh
ledgerlib balance -V --now 2024-01-15 -j personal=personal.journal -j market=prices.journal
```

```text
        1,000.00 SGD
        2,080.00 USD  Assets:Bank
          980.00 USD    Checking
        1,000.00 SGD    Singapore
        1,100.00 USD    Travel
       -1,000.00 SGD
       -2,100.00 USD  Equity:Opening
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

### Exchange value, -X

`-X COMMODITY` converts every commodity it can into the one you name. It follows chains of prices and uses a price backwards, by division. A commodity with no chain stays as written.

```sh
ledgerlib balance -X SGD --now 2024-01-15 -j personal=personal.journal -j market=prices.journal
```

```text
        3,808.00 SGD  Assets:Bank
        1,323.00 SGD    Checking
        1,000.00 SGD    Singapore
        1,485.00 SGD    Travel
       -3,835.00 SGD  Equity:Opening
           27.00 SGD  Expenses:Groceries
--------------------
                   0
```

### The moment of valuation, --now

`--now` sets the moment a value is read at. A date alone means the start of that day; add a time after a space. Without it, `-V` and `-X` use the current time, so pass it whenever a report must repeat. The price journal has two euro prices on 2024-02-01, at 00:00:00 and at midday.

```sh
ledgerlib balance -V --now '2024-02-01 12:00:00' -j personal=personal.journal -j market=prices.journal
```

```text
        1,000.00 SGD
        2,230.00 USD  Assets:Bank
          980.00 USD    Checking
        1,000.00 SGD    Singapore
        1,250.00 USD    Travel
       -1,000.00 SGD
       -2,250.00 USD  Equity:Opening
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

`register` values each row at the start of its own transaction's date, so `--now` does not move its rows.

### At cost, -B

`-B` shows each posting at its weight, what it cost, from its `@` cost or lot price. With `-V` or `-X`, the cost is what gets valued. See [Balancing](balancing.md) for weights.

```text
2024-01-03 Currency desk
    Assets:Bank:Travel         1,000.00 EUR @ 1.05 USD
2024-02-01 Currency desk
    Assets:Bank:Travel           500.00 EUR @ 1.15 USD
```

::: details Full journal: `exchange.journal`
```text
#ledgerlib option prices from ["market"]

2024-01-02 Employer
    Assets:Bank:Checking       2,000.00 USD
    Income:Salary

2024-01-03 Currency desk
    Assets:Bank:Travel         1,000.00 EUR @ 1.05 USD
    Assets:Bank:Checking

2024-02-01 Currency desk
    Assets:Bank:Travel           500.00 EUR @ 1.15 USD
    Assets:Bank:Checking
```
:::

```sh
ledgerlib balance -B --now 2024-01-15 -j personal=exchange.journal -j market=prices.journal
```

```text
        2,000.00 USD  Assets:Bank
          375.00 USD    Checking
        1,625.00 USD    Travel
       -2,000.00 USD  Income:Salary
--------------------
                   0
```

### Exact values

A value is kept as an exact fraction and rounded only when shown, to the display precision of the commodity it is shown in. A parent account's value is the value of its own total, so a parent and its children can differ in the last digit. How a commodity seen only in prices prints is on [Commodities and amounts](commodities.md).

### What stays unvalued

| Case                                                                                         | Result                                      |
| -------------------------------------------------------------------------------------------- | ------------------------------------------- |
| A commodity with no price, or no chain of prices to the one asked for                        | Stays as written                            |
| Under `-V`, a commodity that some price is written in                                        | Stays as written                            |
| An amount with no commodity                                                                  | Stays as written                            |
| A fixated price (`{=PRICE}`, `@ =PRICE`), except under `-X` into the posting's own commodity | Valued at that price, not converted further |

### Fixated prices

A fixated price values its posting at the quantity times that price, under `-V` and `-X`, whatever later prices say. See [Lot prices](lot-prices.md) and [Costs](costs.md). The exception: `-X` into the posting's own commodity leaves the amount as written, because a fixated price does not apply there.

```text
P 2024-01-05 ACME 25.00 USD
    Assets:Brokerage            10 ACME {=USD 20.00}
```

::: details Full journal: `fixed.journal`
```text
P 2024-01-05 ACME 25.00 USD

2024-01-01 Opening balance
    Assets:Bank:Checking     1,000.00 USD
    Equity:Opening

2024-01-02 Buy ACME
    Assets:Brokerage            10 ACME {=USD 20.00}
    Assets:Bank:Checking      -200.00 USD
```
:::

```sh
ledgerlib balance -V --now 2024-01-15 fixed.journal
```

```text
        1,000.00 USD  Assets
          800.00 USD    Bank:Checking
          200.00 USD    Brokerage
       -1,000.00 USD  Equity:Opening
--------------------
                   0
```

`Brokerage` is 200.00 USD, not 250.00 USD at the market price. Exchanging into `ACME` leaves the lot alone:

```sh
ledgerlib balance -X ACME --now 2024-01-15 fixed.journal
```

```text
             42 ACME  Assets
             32 ACME    Bank:Checking
             10 ACME    Brokerage
            -40 ACME  Equity:Opening
--------------------
              2 ACME
```

### A VALUE tag

Ledger lets a `VALUE` tag on a posting, or on a transaction for all its postings, set the value per unit under `-V` and `-X`, in place of prices. ledgerlib values only by prices, so it refuses a `VALUE` tag that has a value, in any casing; an empty one, `VALUE:` or `VALUE:: ""`, is accepted, as ledger values by prices then. The usual way to value a commodity is a `P` line, which applies to every holding of it, so it may not reproduce a value set for one posting.

Full journal: `value.journal`

```text
P 2024-01-01 ACME 20.00 USD

2024-01-02 Broker
    Assets:Brokerage    10 ACME  ; VALUE:: 30.00 USD
    Equity:Opening
```

```sh
ledgerlib balance -V --now 2024-01-15 value.journal
```

```text
value.journal:4:36: error: ledger values this posting by the expression "30.00 USD" per unit under -V and -X because of this tag, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the tag; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it. [tags/valuation-tag]
```

Ledger would show `Assets:Brokerage` at 300.00 USD here, from the tag, where the price says 200.00 USD.

### A value line under a declaration

Ledger also takes a `value` line under a `commodity` declaration, which values that commodity, and under an `account` declaration, which values whatever is posted to the account, both in place of prices under `-V` and `-X`. ledgerlib refuses both lines, even when no posting holds the commodity or uses the account yet, because ledger would apply them to the first one that does. The usual way to value a commodity is a `P` line, which applies to every holding of it, so it may not reproduce a value set for one account.

Full journal: `valued.journal`

```text
P 2024-01-01 ACME 20.00 USD

commodity ACME
    value 25.00 USD
account Assets:Brokerage
    value 30.00 USD

2024-01-02 Broker
    Assets:Brokerage    10 ACME
    Equity:Opening
```

```sh
ledgerlib balance -V --now 2024-01-15 valued.journal
```

```text
valued.journal:4:1: error: ledger values "ACME" by the expression "25.00 USD" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it. [commodities/commodity-value]
valued.journal:6:1: error: ledger values every commodity posted to "Assets:Brokerage" by the expression "30.00 USD" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it. [accounts/account-value]
```

Ledger would show `Assets:Brokerage` at 300.00 USD, from the account's line, and `Equity:Opening` at -250.00 USD, from the commodity's, where the price says 200.00 USD for both.

### A default commodity

Ledger reads a `default` line under a `commodity` declaration as marking the default commodity, and then leaves some commodities unconverted under `-V`, whatever their prices say. ledgerlib does not apply the line, so it refuses it.

Full journal: `default.journal`

```text
P 2024-01-01 ACME 20.00 USD

commodity ACME
    default

2024-01-02 Broker
    Assets:Brokerage    10 ACME
    Equity:Opening
```

```sh
ledgerlib balance -V --now 2024-01-15 default.journal
```

```text
default.journal:4:1: error: ledger marks "ACME" as the default commodity because of this line, which changes what -V converts, and ledgerlib does not apply it, so the two would report different values. Remove the line. [commodities/commodity-default]
```

Ledger would show `Assets:Brokerage` as `10 ACME` here, unconverted, where the price says 200.00 USD.

## Troubleshooting

| Message                                                                                                                                    | What to do                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| A commodity is not converted                                                                                                               | Add the missing price, check the commodity name, and pass `--now` on or after the price.                              |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)                                                                       | Pass the price journal with `-j name=file`.                                                                           |
| `"--now" got "...", which is not a date`                                                                                                   | Write a real date, such as `2024-01-15`, optionally followed by a time. See [Commands](../commands/index.md).         |
| `"-X" needs a commodity after it`                                                                                                          | Put the commodity right after `-X`, or the next word is taken as the commodity. See [Commands](../commands/index.md). |
| Values change from run to run                                                                                                              | Pass `--now`; without it the moment is the time you run the report.                                                   |
| [`accounts/account-value`](../reference/diagnostics.md#accounts), [`commodities/commodity-value`](../reference/diagnostics.md#commodities) | Remove the `value` line; the usual way to value a commodity is a `P` line, which applies to every holding of it.      |
| [`commodities/commodity-default`](../reference/diagnostics.md#commodities)                                                                 | Remove the `default` line.                                                                                            |
| [`tags/valuation-tag`](../reference/diagnostics.md#tags)                                                                                   | Remove the `VALUE` tag; the usual way to value a commodity is a `P` line, which applies to every holding of it.       |

## Differences from ledger

| Case                                                                                   | ledger                                                                                                       | ledgerlib                                                                                                                                 |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`-X`](../reference/compatibility.md#exchange-to-one-commodity)                        | Takes a comma list of commodities, or `COMMODITY1:COMMODITY2`.                                               | Takes one commodity only.                                                                                                                 |
| [`value` lines under a declaration](../reference/compatibility.md#value-lines)         | Values a commodity, or what is posted to an account, by the line in place of prices.                         | Refuses the line as `commodities/commodity-value` or `accounts/account-value`.                                                            |
| [A default commodity](../reference/compatibility.md#default-commodity)                 | Leaves some commodities unconverted under `-V` after a `default` line under `commodity`.                     | Refuses the line as `commodities/commodity-default`.                                                                                      |
| [`VALUE` tags](../reference/compatibility.md#value-metadata)                           | Values a posting by its `VALUE` tag, or its transaction's, in place of prices.                               | Refuses the tag as `tags/valuation-tag`.                                                                                                  |
| [`--historical`](../reference/compatibility.md#not-implemented)                        | Changes how `-V` values amounts.                                                                             | Not implemented.                                                                                                                          |
| [Register under valuation](../reference/compatibility.md#revalued-and-adjustment-rows) | Adds `<Revalued>` rows at each price date and at `--now`, and an `<Adjustment>` row when rounding disagrees. | Prints neither; see [register](../commands/register.md).                                                                                  |
| [Choosing between chains](../reference/compatibility.md#choice-between-price-chains)   | Chooses by a rule the manual does not document.                                                              | Uses the newest price, then the chain whose oldest price is newest, then the shorter chain. Equally ranked chains may differ from ledger. |
