# Prices

Write what a commodity is worth in another commodity, and the reports that show market value use it.

Provided by [`prices`](../plugins/prices.md).

## Features

### The P directive

A `P` line holds a date, an optional time, the commodity priced and its price per unit. A price without a time holds from 00:00:00 and stays in effect until a later price for the same pair replaces it.

```text
P 2024-01-01 EUR 1.10 USD
P 2024-02-01 12:00:00 EUR 1.25 USD
```

### Prices that costs and lot prices record

A cost (`@`, `@@`) or a plain lot price (`{PRICE}`) records a price at the date of its transaction. A fixated cost (`@ =PRICE`) records its price too; a fixated lot price (`{=PRICE}`) records none. See [Costs](costs.md) and [Lot prices](lot-prices.md).

### A price journal

Prices can live in a journal of their own, named with the prices plugin's `from` option in the [frontmatter](../extensions/frontmatter.md) of the journal that uses them and passed as another `-j`. Only its `P` lines count. ledgerlib never fetches quotes.

```text
#ledgerlib option prices from ["market"]
```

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

```sh
ledgerlib balance --now 2024-01-15 -j personal=personal.journal -j market=prices.journal
```

```text
        1,000.00 EUR
        1,000.00 SGD
          980.00 USD  Assets:Bank
          980.00 USD    Checking
        1,000.00 SGD    Singapore
        1,000.00 EUR    Travel
       -1,000.00 EUR
       -1,000.00 SGD
       -1,000.00 USD  Equity:Opening
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

### Which price applies

A report takes the latest price at or before its moment (see [Valuation](valuation.md)). When two lines share one moment and price the commodity in the same price commodity, the later line wins. A price journal is read before the journal that names it, so the journal's own line wins such a tie, but only within one price commodity.

Here the price journal says 1.20 USD and the cost on the same day says 1.15 USD, so the cost wins.

```text
P 2024-02-01 EUR 1.20 USD            ; in prices.journal
2024-02-01 Currency desk
    Assets:Bank:Travel     500.00 EUR @ 1.15 USD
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
ledgerlib register -V --now 2024-02-10 -j personal=exchange.journal -j market=prices.journal
```

```text
2024-01-02 Employer             Assets:Bank:Checking   2,000.00 USD 2,000.00 USD
                                Income:Salary          -2,000.00 USD            0
2024-01-03 Currency desk        Assets:Bank:Travel     1,050.00 USD 1,050.00 USD
                                Assets:Bank:Checking   -1,050.00 USD            0
2024-02-01 Currency desk        Assets:Bank:Travel       575.00 USD   675.00 USD
                                Assets:Bank:Checking    -575.00 USD   100.00 USD
```

The 500.00 EUR are valued at 575.00 USD, not 600.00 USD.

When the lines price a commodity in different price commodities, the later line does not win: the price commodity introduced earliest for that commodity does. Here `ACME` is priced in dollars first and then bought for euros on the same date, so `Brokerage` is valued at 200.00 USD, not 150.00 EUR.

```text
P 2024-01-01 ACME 20.00 USD
2024-01-01 Buy ACME
    Assets:Brokerage            10 ACME @ 15.00 EUR
```

::: details Full journal: `tie.journal`
```text
P 2024-01-01 ACME 20.00 USD

2024-01-01 Opening balance
    Assets:Bank:Checking     1,000.00 EUR
    Assets:Bank:Savings        100.00 USD
    Equity:Opening

2024-01-01 Buy ACME
    Assets:Brokerage            10 ACME @ 15.00 EUR
    Assets:Bank:Checking
```
:::

```sh
ledgerlib balance -V --now 2024-01-15 tie.journal
```

```text
          850.00 EUR
          300.00 USD  Assets
          850.00 EUR
          100.00 USD    Bank
          850.00 EUR      Checking
          100.00 USD      Savings
          200.00 USD    Brokerage
       -1,000.00 EUR
         -100.00 USD  Equity:Opening
--------------------
         -150.00 EUR
          200.00 USD
```

## Troubleshooting

| Message                                                               | What to do                                                                                        |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [`prices/self-price`](../reference/diagnostics.md#prices)             | Write the price in another commodity, or delete the line.                                         |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)  | Pass the journal that `from` names with `-j name=file`, or remove it from `from`.                 |
| [`prices/repeated-price-journal`](../reference/diagnostics.md#prices) | List each price journal once.                                                                     |
| [`prices/price-journal-is-self`](../reference/diagnostics.md#prices)  | Remove the journal's own name from `from`.                                                        |
| [`prices/invalid-option`](../reference/diagnostics.md#prices)         | Write `from` as a list of names, such as `["market"]`.                                            |
| [`core/unknown-option`](../reference/diagnostics.md#core)             | Remove the option; `from` is the only one. See [Plugin options](../extensions/plugin-options.md). |
| [`syntax/incomplete-price`](../reference/diagnostics.md#syntax)       | Give the `P` line a date, a commodity and a price.                                                |
| [`syntax/unexpected-text`](../reference/diagnostics.md#syntax)        | Remove what follows the price; only a `;` note may follow.                                        |
| A price is not the one expected                                       | Check the moment, the price commodity and the order of the lines, as above.                       |

## Differences from ledger

| Case                                                                  | ledger                                                                                                           | ledgerlib                                                                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`P` lines](../reference/compatibility.md#price-lines)                | Accepts trailing text after the price, a quoted commodity, a `;` inside the commodity word and a one-digit hour. | Refuses each as a syntax error. See [Journal syntax](../guide/journal-syntax.md).         |
| [Where prices are kept](../reference/compatibility.md#price-journals) | Reads a price file named with `--price-db`.                                                                      | Reads a price journal named with the prices plugin's `from` option, which ledger ignores. |
| [A price file](../reference/compatibility.md#price-journals)          | Refuses a price file that holds a transaction.                                                                   | Reads a price journal as an ordinary journal but uses only its `P` lines.                 |
| [Fetching quotes](../reference/compatibility.md#not-implemented)      | Can download quotes with `--download`.                                                                           | Does not fetch. Prices come from your journals.                                           |
