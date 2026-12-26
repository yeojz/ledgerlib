# Balancing

Every transaction must add up to zero in each commodity, and you may leave one amount out for ledgerlib to fill in.

Provided by [`balancing`](../plugins/balancing.md).

## Features

### Amounts must add up

The comparison is exact: `1.005 EUR` against `-1.00 EUR` does not balance, and neither does a lone posting with an amount. The message gives the difference in full, as `0.005 EUR`, even when the commodity prints with fewer decimals. When the difference is in several commodities, the message lists each one, separated by commas; in a journal with the `--decimal-comma` line, whose amounts hold commas of their own, it separates them with semicolons, as `0,50 EUR; 2 USD`.

A transaction whose amounts that are not zero are in exactly two commodities, off in them one each way, such as `10 ACME` against `-200 USD`, with no cost written on any posting, is `balancing/implied-cost`; an amount without a commodity counts as one of the two only when it is written first, before the other commodity's first amount, even one of zero. Ledger reads it as a purchase at the price the two imply, and ledgerlib infers no cost, so the rule stays an error whatever the config says: write the cost, as `10 ACME @@ 200 USD`.

### Leaving one amount out

One posting may have no amount. It takes whatever makes the others add up, with the sign reversed. If the other postings use several commodities, it receives one amount per commodity, in the order each first appears. A commodity that works out to zero gives no amount.

```text
2024-01-02 * (101) Employer  ; paid in two currencies
    Assets:Bank:Checking     1,000.00 USD
    Assets:Bank:Travel         200.00 EUR
    Income:Salary
```

::: details Full journal: `filled.journal`

```text
2024-01-02 * (101) Employer  ; paid in two currencies
    ; period: january
    Assets:Bank:Checking     1,000.00 USD  ; note: main pay
    Assets:Bank:Travel         200.00 EUR
    Income:Salary

2024-01-05 ! Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance filled.journal
```

```text
          200.00 EUR
          980.00 USD  Assets:Bank
          980.00 USD    Checking
          200.00 EUR    Travel
           20.00 USD  Expenses:Groceries
         -200.00 EUR
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

`Income:Salary` took both `-1,000.00 USD` and `-200.00 EUR`. The register lists them as two rows, with the commodities of one posting in code-point order.

### Weight: what a posting adds to the balance

A plain posting adds its amount. A posting with a cost or a lot price adds its weight instead, so a purchase balances against the cash it paid. The weight is the first row that applies:

| The posting has                                                 | Its weight is                                 |
| --------------------------------------------------------------- | --------------------------------------------- |
| A lot price, and no cost or a cost in the lot price's commodity | The lot price times the quantity              |
| A cost written with `@`                                         | The unit cost times the quantity              |
| A cost written with `@@`                                        | The total cost, with the sign of the quantity |
| Neither                                                         | The amount                                    |

A lot price in a different commodity from the cost does not count: the cost decides. See [Costs](costs.md) and [Lot prices](lot-prices.md).

A sale that writes the lot price it closes weighs at that lot price, not at the sale price, so you write the difference as a gain posting.

```text
2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME {USD 20.00} [2024-01-10] @ USD 30.00
    Income:Gains                  USD -50.00
```

::: details Full journal: `sale.journal`

```text
account Assets:Bank:Checking
account Assets:Brokerage
account Equity:Opening
account Income:Gains

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage              10 ACME {USD 20.00} [2024-01-10]
    Assets:Bank:Checking          USD -200.00

2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME {USD 20.00} [2024-01-10] @ USD 30.00
    Income:Gains                  USD -50.00
```

:::

```sh
ledgerlib balance sale.journal
```

```text
              5 ACME
        USD 9,950.00  Assets
        USD 9,950.00    Bank:Checking
              5 ACME    Brokerage
      USD -10,000.00  Equity:Opening
          USD -50.00  Income:Gains
--------------------
              5 ACME
         USD -100.00
```

The sale weighs `-5 x USD 20.00 = USD -100.00`, which the `USD 150.00` of cash and the `USD -50.00` gain offset. A sale that writes only a cost, as in `-5 ACME @ USD 30.00`, weighs at that cost and needs no gain posting. To have ledgerlib find the closed lots and the gain itself, see [Lot booking](../extensions/booking.md).

## Troubleshooting

Each error below stops the command, prints the file, line and column, and exits with status 1.

| Message                                                                       | What to do                                                                                                      |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`balancing/unbalanced`](../reference/diagnostics.md#balancing)               | Change an amount, or leave one posting without an amount. A sale needs its gain posting.                        |
| [`balancing/implied-cost`](../reference/diagnostics.md#balancing)             | Write the cost on the posting it belongs to, such as `10 ACME @@ 200 USD`.                                      |
| [`balancing/multiple-elided`](../reference/diagnostics.md#balancing)          | Write an amount on all but one of the postings that leave it out.                                               |
| [`balancing/unfillable`](../reference/diagnostics.md#balancing)               | Write the amount on the last posting, or remove the zero amount.                                                |
| [`balancing/elided-against-lot-price`](../reference/diagnostics.md#balancing) | Write the amount on the posting that was left out, or add a cost such as `@` to the posting with the lot price. |

A sale that writes a lot price but no gain posting is off by the gain:

```text
2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME {USD 20.00} [2024-01-10] @ USD 30.00
```

::: details Full journal: `nogain.journal`

```text
account Assets:Bank:Checking
account Assets:Brokerage
account Equity:Opening
account Income:Gains

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage              10 ACME {USD 20.00} [2024-01-10]
    Assets:Bank:Checking          USD -200.00

2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME {USD 20.00} [2024-01-10] @ USD 30.00
```

:::

```sh
ledgerlib balance nogain.journal
```

```text
nogain.journal:14:1: error: The postings do not add up to zero; they are off by USD 50.00. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]
```

Add the gain posting, as in `sale.journal`.

When the written amounts already add up and one is a zero amount in a second commodity, there is nothing to fill in:

Full journal: `unfillable.journal`

```text
2024-01-02 Odd transfer
    Assets:Bank:Checking       5 USD
    Assets:Bank:Travel        -5 USD
    Assets:Bank:Spare          0 EUR
    Equity:Opening
```

```sh
ledgerlib balance unfillable.journal
```

```text
unfillable.journal:5:1: error: This posting leaves out its amount, but the other amounts add up to zero in every commodity and one of them is a zero amount, so there is nothing to fill this posting with. Write the amount on this posting, or remove the zero amount. [balancing/unfillable]
```

## Differences from ledger

| Case                                                                                                                                                                                 | ledger                                                                                                                                                                                              | ledgerlib                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [One posting without an amount, other amounts zero in every commodity, two or more commodities written, one of them a zero amount](../reference/compatibility.md#unfillable-posting) | Accepts or refuses depending on the order of the postings. It accepts `5 USD, 0 EUR, -5 USD` and `0 EUR, 5 USD, -5 USD`, and refuses `0 USD, 0 EUR`, `5 USD, -5 USD, 0 EUR` and `5 USD, -5 USD, 0`. | Refuses every order, with `balancing/unfillable`.                                                                                            |
| [Two commodities that balance with no cost written](../reference/compatibility.md#inferred-cost)                                                                                     | Infers a cost between them.                                                                                                                                                                         | Does not infer one, and refuses the transaction with `balancing/implied-cost`, which no config can lower.                                    |
| [Amounts that differ only beyond the decimals of a commodity's `format` line](../reference/compatibility.md#exact-comparison)                                                        | Accepts `1.001 EUR` against `-1.000 EUR` under `format 1.00 EUR`, comparing at two decimals.                                                                                                        | Compares exactly and reports the transaction with `balancing/unbalanced`, off by `0.001 EUR`.                                                |
| [A posting without an amount beside a posting that has a lot price and no cost](../reference/compatibility.md#elided-amount-beside-a-lot-price)                                      | Fills it with the lot's commodity.                                                                                                                                                                  | Refuses the transaction with `balancing/elided-against-lot-price`, so that ledger never reads a journal that ledgerlib accepted differently. |
