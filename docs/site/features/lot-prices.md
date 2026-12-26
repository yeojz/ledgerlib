# Lot prices

Describe the lot a posting buys or sells with a price, a date and a note between the amount and the cost.

Provided by [`balancing`](../plugins/balancing.md) and [`prices`](../plugins/prices.md).

## Features

### Lot details

All three parts are optional, can appear once each, and come in any order. A note may hold spaces but cannot start with `@`.

| Part      | Example             | On a purchase                                   | On a sale                            |
| --------- | ------------------- | ----------------------------------------------- | ------------------------------------ |
| `{PRICE}` | `{USD 20.00}`       | The lot price: what one unit cost.              | The lot price of the lot being sold. |
| `[DATE]`  | `[2024-01-10]`      | The lot's date, if it is not the transaction's. | The date of the lot being sold.      |
| `(NOTE)`  | `(second purchase)` | A label for the lot.                            | The label of the lot being sold.     |

```text
    Assets:Brokerage    10 ACME {USD 22.00} [2024-01-20] (second purchase)
```

::: details Full journal: `lot-details.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
account Equity:Opening

commodity ACME
commodity USD

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage              10 ACME {USD 20.00}
    Assets:Bank:Checking          USD -200.00

2024-01-20 Buy more ACME
    Assets:Brokerage              10 ACME {USD 22.00} [2024-01-20] (second purchase)
    Assets:Bank:Checking          USD -220.00
```
:::

```sh
ledgerlib balance lot-details.journal
```

```text
             20 ACME
        USD 9,580.00  Assets
        USD 9,580.00    Bank:Checking
             20 ACME    Brokerage
      USD -10,000.00  Equity:Opening
--------------------
             20 ACME
         USD -420.00
```

Lot details do not change the balance. Use `-B` to see units at cost (see [Valuation](valuation.md)). A sale that writes a lot price weighs at that price, so it needs a posting for the gain ([Balancing](balancing.md)). To have ledgerlib work out which lots a sale closes, see [Lot booking](../extensions/booking.md).

### What a lot price records

A plain lot price with no cost records itself as a price of its units, at the date of its transaction. A fixated lot price records nothing. See [Prices](prices.md).

### Fixated lot prices

`{=USD 20.00}` behaves like the plain form until valuation. Under `-V` or `-X` it values its posting at that price, whatever later prices say, so a fixated lot never shows market moves. Under `-X` into the posting's own commodity the fixated price does not apply, and the posting stays in its own units.

```text
P 2024-03-01 ACME USD 30.00
    Assets:Brokerage              10 ACME {=USD 20.00}
    Assets:Brokerage              10 ACME {USD 22.00}
```

::: details Full journal: `fixated.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
account Equity:Opening

commodity ACME
commodity USD

P 2024-03-01 ACME USD 30.00

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME, price fixed
    Assets:Brokerage              10 ACME {=USD 20.00}
    Assets:Bank:Checking          USD -200.00

2024-01-20 Buy more ACME
    Assets:Brokerage              10 ACME {USD 22.00}
    Assets:Bank:Checking          USD -220.00
```
:::

The fixated 10 units stay at USD 200.00 and the other 10 have a market value of USD 300.00.

```sh
ledgerlib balance -V --now 2024-03-15 fixated.journal
```

```text
       USD 10,080.00  Assets
        USD 9,580.00    Bank:Checking
          USD 500.00    Brokerage
      USD -10,000.00  Equity:Opening
--------------------
           USD 80.00
```

Exchanging into `ACME` is the exception, and `Brokerage` reports its 20 units:

```sh
ledgerlib register -X ACME --now 2024-03-15 fixated.journal Brokerage
```

```text
2024-01-10 Buy ACME, price fi.. Assets:Brokerage            10 ACME      10 ACME
2024-01-20 Buy more ACME        Assets:Brokerage            10 ACME      20 ACME
```

### Fixating a currency translation

To keep a stable translation of foreign currency, fixate the price on the currency posting, not on a security.

```text
    Assets:Savings                USD 200.00 {=SGD 1.30}
```

::: details Full journal: `fx.journal`
```text
account Assets:Bank:Checking
account Assets:Savings
account Equity:Opening

commodity SGD
commodity USD

P 2024-03-01 USD SGD 1.40

2024-01-01 Opening balance
    Assets:Bank:Checking          SGD 1,000.00
    Equity:Opening

2024-01-10 Move money to a USD account
    Assets:Savings                USD 200.00 {=SGD 1.30}
    Assets:Bank:Checking          SGD -260.00
```
:::

At the market price USD 200.00 would be SGD 280.00; the fixated price keeps it at SGD 260.00.

```sh
ledgerlib balance -X SGD --now 2024-03-15 fx.journal
```

```text
        SGD 1,000.00  Assets
          SGD 740.00    Bank:Checking
          SGD 260.00    Savings
       SGD -1,000.00  Equity:Opening
--------------------
                   0
```

## Troubleshooting

| Message                                                                                                                     | What to do                                                                             |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`syntax/duplicate-lot-annotation`](../reference/diagnostics.md#syntax)                                                     | Keep one `{...}`, one `[date]` and one `(note)`.                                       |
| [`syntax/missing-price`](../reference/diagnostics.md#syntax)                                                                | Write a price inside the braces, or remove them.                                       |
| [`syntax/invalid-date`](../reference/diagnostics.md#syntax)                                                                 | Write a full, real lot date such as `[2024-01-10]`.                                    |
| [`syntax/invalid-lot-note`](../reference/diagnostics.md#syntax)                                                             | Start the note with a character other than `@`.                                        |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "after the cost"                                                 | Write lot details between the amount and the cost.                                     |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "A total lot price"                                              | Write the price of one unit in single braces, `{USD 20.00}`.                           |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "A lot value expression"                                         | Remove the `((...))`; write a lot price if you need one.                               |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "needs a commodity"                                              | Write the commodity beside the number.                                                 |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "negative lot price" or "in the commodity of the posting amount" | Write a positive price in the commodity that was paid.                                 |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "A fixated cost with a lot price that is not fixated"            | Fixate both the lot price and the cost, or neither.                                    |
| [`balancing/elided-against-lot-price`](../reference/diagnostics.md#balancing)                                               | Write the missing amount, or add a cost such as `@` to the posting with the lot price. |

## Differences from ledger

| Case                                                                                                                                                       | ledger                                                  | ledgerlib                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| [<code v-pre>{{PRICE}}</code> (a total lot price) and `((...))` (value expressions)](../reference/compatibility.md#total-lot-prices-and-value-expressions) | Accepts them                                            | Refuses them as unsupported                              |
| [Lot details written after the cost](../reference/compatibility.md#lot-details-after-the-cost)                                                             | Accepts them                                            | Refuses them; write them between the amount and the cost |
| [A negative lot price, or a lot price in the amount's own commodity](../reference/compatibility.md#negative-or-self-priced-lots)                           | Accepts them                                            | Refuses them                                             |
| [A lot price on an amount with no commodity, or written without one](../reference/compatibility.md#price-without-a-commodity)                              | Accepts it                                              | Refuses it                                               |
| [A lot date such as `[2024-1-1]`](../reference/compatibility.md#lot-dates)                                                                                 | Accepts it                                              | Needs the same form as a transaction date                |
| [A plain lot price beside a fixated cost](../reference/compatibility.md#plain-lot-price-beside-a-fixated-cost)                                             | Makes the lot price fixated                             | Refuses it                                               |
| [A fixated lot beside other units of its commodity, without valuation](../reference/compatibility.md#fixated-lots-merged)                                  | Sometimes shows it on a line apart, sometimes merges it | Always merges it                                         |
