# Costs

Record what a posting paid for its units, per unit with `@` or in total with `@@`.

Provided by [`balancing`](../plugins/balancing.md) and [`prices`](../plugins/prices.md).

## Features

### A cost per unit or in total

The cost is in a commodity different from the units' and is never negative. The cash posting leaves its amount out and takes up the difference.

```text
    Assets:Brokerage              10 ACME @ USD 20.00
    Assets:Brokerage              10 ACME @@ USD 220.00
```

::: details Full journal: `costs.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
account Equity:Opening

commodity ACME
commodity USD

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME at a unit cost
    Assets:Brokerage              10 ACME @ USD 20.00
    Assets:Bank:Checking

2024-01-20 Buy ACME at a total cost
    Assets:Brokerage              10 ACME @@ USD 220.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib balance costs.journal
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

The report shows units held; the cost appears when you ask for it with `-B` (see [Valuation](valuation.md)). How a cost counts toward the balance is covered by [Balancing](balancing.md).

### What a cost records

A cost records the unit price (exact for `@@`) at the date of its transaction, as a `P` line would. See [Prices](prices.md). Here the second purchase recorded USD 22.00, so 20 units are USD 440.00.

```sh
ledgerlib balance -V --now 2024-02-01 costs.journal
```

```text
       USD 10,020.00  Assets
        USD 9,580.00    Bank:Checking
          USD 440.00    Brokerage
      USD -10,000.00  Equity:Opening
--------------------
           USD 20.00
```

### Fixated costs

`@ =USD 20.00` or `@@ =USD 200.00` behaves like the plain form until valuation. Under `-V` or `-X` it values its posting at that price, whatever later prices say. A fixated cost still records its price. Under `-X` into the posting's own commodity the fixated price does not apply, and the posting stays in its own units.

```text
    Assets:Brokerage              10 ACME @ =USD 20.00
    Assets:Savings                5 ACME
```

::: details Full journal: `fixated-cost.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
account Assets:Savings
account Equity:Opening

commodity ACME
commodity USD

P 2024-03-01 ACME USD 30.00

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME, price fixed
    Assets:Brokerage              10 ACME @ =USD 20.00
    Assets:Bank:Checking

2024-01-15 Gift of ACME
    Assets:Savings                5 ACME
    Equity:Opening
```
:::

On 2024-02-01 the unpriced gift in `Savings` is valued at USD 100.00, the price the fixated cost recorded.

```sh
ledgerlib balance -V --now 2024-02-01 fixated-cost.journal
```

```text
       USD 10,100.00  Assets
        USD 9,800.00    Bank:Checking
          USD 200.00    Brokerage
          USD 100.00    Savings
      USD -10,100.00  Equity:Opening
--------------------
                   0
```

Exchanging into `ACME` leaves the ten units as they are:

```sh
ledgerlib register -X ACME --now 2024-03-15 fixated-cost.journal Brokerage
```

```text
2024-01-10 Buy ACME, price fi.. Assets:Brokerage            10 ACME      10 ACME
```

For `{=PRICE}`, which records no price, see [Lot prices](lot-prices.md).

## Troubleshooting

| Message                                                                                 | What to do                                                             |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [`syntax/invalid-cost`](../reference/diagnostics.md#syntax) "A cost cannot be negative" | Write the cost as a positive amount; the units' sign says buy or sell. |
| [`syntax/invalid-cost`](../reference/diagnostics.md#syntax) "different commodity"       | Write the cost in the commodity that was paid.                         |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "A cost needs a commodity"   | Write the commodity beside the number, as in `@ USD 20.00`.            |
| [`syntax/missing-price`](../reference/diagnostics.md#syntax)                            | Write a price after `@` or `@@`, or remove the marker.                 |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax) "A virtual cost"             | Remove the parentheses around `@` or `@@`.                             |
| [`balancing/unbalanced`](../reference/diagnostics.md#balancing)                         | The postings do not sum to zero. See [Balancing](balancing.md).        |

## Differences from ledger

| Case                                                                                                                     | ledger       | ledgerlib                   |
| ------------------------------------------------------------------------------------------------------------------------ | ------------ | --------------------------- |
| [Virtual costs `(@)` and `(@@)`](../reference/compatibility.md#virtual-costs)                                            | Accepts them | Refuses them as unsupported |
| [A cost on an amount with no commodity, or written without one](../reference/compatibility.md#price-without-a-commodity) | Accepts it   | Refuses it                  |
