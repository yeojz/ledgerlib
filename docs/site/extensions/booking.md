# Lot booking

Tag an account with a booking method to choose which lots a sale closes, and read the realised gain in the `lots` report.

Provided by [`lots`](../plugins/lots.md).

## Features

### Booking methods

The tag goes on the `account` directive; sub-accounts inherit the nearest one up the tree. Balances stay what ledger prints, and the lots, sales and gains appear in [`ledgerlib lots`](../commands/lots.md).

| Method   | The sale closes                                                        |
| -------- | ---------------------------------------------------------------------- |
| `fifo`   | The oldest lot first. This is the default.                             |
| `lifo`   | The newest lot first.                                                  |
| `strict` | Refuses a sale that more than one lot fits, unless it closes them all. |

```text
account Assets:Brokerage
    ; booking: lifo
```

Average cost is not offered. Lots are tracked for an account and commodity once a posting to them has a cost or lot details, the account or a parent declares `booking`, or the account is a [dated instrument](instruments.md). For the cost and lot syntax see [Costs](../features/costs.md) and [Lot prices](../features/lot-prices.md).

### Gains in the lots report

The report lists open lots with their cost basis, then each disposal with proceeds, basis and gain.

```text
2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME {USD 20.00} [2024-01-10] @ USD 30.00
    Income:Gains                  USD -50.00
```

::: details Full journal: `booked-sale.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
    ; booking: fifo
account Equity:Opening
account Income:Gains

commodity ACME
commodity USD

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
ledgerlib lots booked-sale.journal
```

```text
Open lots
Assets:Brokerage  ACME
  Lot date       Quantity          Lot price     Cost basis Note
  2024-01-10       5 ACME          USD 20.00     USD 100.00

Disposals
Date       Account                  Quantity Lot date         Proceeds          Basis           Gain
2024-02-15 Assets:Brokerage          -5 ACME 2024-01-10     USD 150.00     USD 100.00      USD 50.00

Realised gain
                                                                                           USD 50.00
```

The gain posting is there because the sale writes its lot price and ledger needs the transaction to balance (see [Balancing](../features/balancing.md)). A sale such as `-5 ACME @ USD 30.00` needs no gain posting, and ledgerlib still reports the gain.

### Lot details narrow the lots

A sale that writes any of `{PRICE}`, `[DATE]` or `(NOTE)` can close only matching lots, and the method chooses among those. Here the sale names the second purchase by date, so it closes those units although the account is `fifo`.

```text
2024-02-15 Sell ACME from the second purchase
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME [2024-01-20] @ USD 30.00
```

::: details Full journal: `narrowed.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
    ; booking: fifo
account Equity:Opening
account Income:Gains

commodity ACME
commodity USD

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage              10 ACME {USD 20.00} [2024-01-10]
    Assets:Bank:Checking          USD -200.00

2024-01-20 Buy more ACME
    Assets:Brokerage              10 ACME {USD 22.00} [2024-01-20] (second purchase)
    Assets:Bank:Checking          USD -220.00

2024-02-15 Sell ACME from the second purchase
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME [2024-01-20] @ USD 30.00
```
:::

```sh
ledgerlib lots narrowed.journal
```

```text
Open lots
Assets:Brokerage  ACME
  Lot date       Quantity          Lot price     Cost basis Note
  2024-01-10      10 ACME          USD 20.00     USD 200.00
  2024-01-20       5 ACME          USD 22.00     USD 110.00 second purchase

Disposals
Date       Account                  Quantity Lot date         Proceeds          Basis           Gain
2024-02-15 Assets:Brokerage          -5 ACME 2024-01-20     USD 150.00     USD 110.00      USD 40.00

Realised gain
                                                                                           USD 40.00
```

### Strict booking

Under `strict`, a sale that several lots could satisfy must name the lot or close every fitting lot in full. A sale with no cost closes lots without proceeds, so moving units between accounts loses their basis; lot transfers are not designed yet.

## Troubleshooting

A booking error is printed on stderr, exits with code 1 and prints no report, not even `balance` or `register`.

| Message                                                    | What to do                                                                                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`lots/unknown-booking`](../reference/diagnostics.md#lots) | Write `fifo`, `lifo` or `strict` in the `booking` tag.                                                                                                                                     |
| [`lots/ambiguous-sale`](../reference/diagnostics.md#lots)  | Name the lot with `[date]` or `(note)`, or close every fitting lot in full. Naming it by `{price}` also needs a gain posting, because the sale then balances at that price. Example below. |
| [`lots/no-matching-lot`](../reference/diagnostics.md#lots) | Check the sale's `{price}`, `[date]` and `(note)` against the open lots in the [`lots` report](../commands/lots.md), or remove them.                                                       |

The sale below does not say which purchase it closes, and `Assets:Brokerage:Retirement` inherits `strict` from its parent.

```text
2024-02-15 Sell ACME without saying which
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage:Retirement   -5 ACME @ USD 30.00
```

::: details Full journal: `strict-ambiguous.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
    ; booking: strict
account Assets:Brokerage:Retirement
account Equity:Opening

commodity ACME
commodity USD

2024-01-01 Opening balance
    Assets:Bank:Checking          USD 10,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage:Retirement   10 ACME {USD 20.00} [2024-01-10]
    Assets:Bank:Checking          USD -200.00

2024-01-20 Buy more ACME
    Assets:Brokerage:Retirement   10 ACME {USD 22.00} [2024-01-20] (second purchase)
    Assets:Bank:Checking          USD -220.00

2024-02-15 Sell ACME without saying which
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage:Retirement   -5 ACME @ USD 30.00
```
:::

```sh
ledgerlib lots strict-ambiguous.journal
```

```text
strict-ambiguous.journal:24:1: error: The posting to "Assets:Brokerage:Retirement" closes ACME under strict booking, and more than one open lot fits it. Name the lot with {price}, [date] or (note), or close every fitting lot in full. The oldest lots were closed first for this sale. [lots/ambiguous-sale]
```

Adding `[2024-01-20]` to the sale names the lot and fixes it. Naming it by `{USD 22.00}` works too, but a lot price makes the sale balance at USD 110.00 rather than its USD 150.00 cost, so the transaction then needs an `Income:Gains` posting of USD -40.00; see [Balancing](../features/balancing.md).

## Differences from ledger

| Case                                                                                            | ledger                                               | ledgerlib                                                                                  |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [The `booking` tag](../reference/compatibility.md#what-the-extensions-add)                      | Reads it as ordinary account metadata and ignores it | Uses it to choose the booking method                                                       |
| [Open lots, disposals and realised gain](../reference/compatibility.md#what-the-extensions-add) | Computes none                                        | Reports them in the `lots` report                                                          |
| [A sale with no lot details](../reference/compatibility.md#what-the-extensions-add)             | Shows a negative lot at the sale price               | Closes lots by the booking method; `balance` and `register` still print what ledger prints |
