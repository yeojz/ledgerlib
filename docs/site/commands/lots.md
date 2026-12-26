# lots

List the open lots of your accounts, every disposal and the realised gain.

Provided by [`lots`](../plugins/lots.md).

## Usage

```sh
ledgerlib lots <file> [pattern...]
ledgerlib lots -j name=path [-j name=path...] [pattern...]
```

The syntax that creates lots is on [Costs](../features/costs.md) and [Lot prices](../features/lot-prices.md). Which lot a sale closes is set by the account's booking method; see [Lot booking](../extensions/booking.md).

### Read the report

Amounts are kept exact and rounded only for display, to each commodity's precision. This sale closes five of the older lot's ten units under `fifo`.

```text
2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME @ USD 30.00
```

::: details Full journal: `brokerage-fifo.journal`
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
    Assets:Brokerage              10 ACME {USD 22.00} [2024-01-20]
    Assets:Bank:Checking          USD -220.00

2024-02-15 Sell ACME
    Assets:Bank:Checking          USD 150.00
    Assets:Brokerage              -5 ACME @ USD 30.00
```
:::

```sh
ledgerlib lots brokerage-fifo.journal
```

```text
Open lots
Assets:Brokerage  ACME
  Lot date       Quantity          Lot price     Cost basis Note
  2024-01-10       5 ACME          USD 20.00     USD 100.00
  2024-01-20      10 ACME          USD 22.00     USD 220.00

Disposals
Date       Account                  Quantity Lot date         Proceeds          Basis           Gain
2024-02-15 Assets:Brokerage          -5 ACME 2024-01-10     USD 150.00     USD 100.00      USD 50.00

Realised gain
                                                                                           USD 50.00
```

| Section       | Shows                                                                                                                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open lots     | Per account and commodity, the lots that still hold units, in the order booking would close them: date, quantity, lot price (`fixated` after a fixated one, `none` without), cost basis (`unknown` if not known), note |
| Disposals     | Each sale: date, account, quantity closed, the lot's date, proceeds, basis and gain (a loss is a negative gain)                                                                                                        |
| Realised gain | The gains summed per commodity. Disposals whose gain is unknown are left out and counted in a note                                                                                                                     |

### Filter by account

Words after the file are case-insensitive regular expressions matched anywhere in an account name. With no pattern, every account is shown. A `|` in a pattern splits it into two, as ledger reads it: `'Food|Rent'` reads like `Food Rent`.

```sh
ledgerlib lots brokerage-fifo.journal Checking
```

```text
Open lots
  No open lots.

Disposals
  No disposals.

Realised gain
  No realised gain.
```

### Read the rows

With `--json` the reply carries `rows` beside `output`, so a program reads the lots without parsing the text. Pick rows by their `kind`:

| `kind`          | One for                         | Fields                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lot`           | each open lot, as listed        | `account`, `commodity`, the open `quantity`, `price` (the lot price, with `fixated`, or `null` without one), `basis` (what the open units cost, or `null` when unknown), `date`, `note` (or `null`), and the `uuid` of the transaction that opened it               |
| `disposal`      | each disposal, in journal order | `date`, `account`, `commodity`, `quantity`, `proceeds`, `basis` and `gain` (each `null` when unknown), the `lot` it closed, named by its `date`, `price`, `note` and the `uuid` of the transaction that opened it, and the `uuid` of the transaction that closed it |
| `realised-gain` | the report, always last         | `amounts`, the known gains per commodity, empty when there is none, and `disposalsLeftOut`, how many disposals have an unknown gain                                                                                                                                 |

A row names its transaction by `uuid` alone and says nothing of where the transaction is: [`transactions`](transactions.md) lists each transaction with its `uuid`, its file and its line, so look the `uuid` up there. A `uuid` is `null` when the transaction has none or when the config turns off the `uuid` plugin, and the two look the same; run [`uuid`](uuid.md) to give every transaction one. Without uuids, find a lot's posting by its date, account, commodity and lot price. Two lots bought in one transaction share its `uuid`.

```sh
ledgerlib lots --json brokerage-fifo.journal
```

```text
{
  "ok": true,
  "command": "lots",
  "output": "Open lots\nAssets:Brokerage  ACME\n  Lot date       Quantity          Lot price     Cost basis Note\n  2024-01-10       5 ACME          USD 20.00     USD 100.00\n  2024-01-20      10 ACME          USD 22.00     USD 220.00\n\nDisposals\nDate       Account                  Quantity Lot date         Proceeds          Basis           Gain\n2024-02-15 Assets:Brokerage          -5 ACME 2024-01-10     USD 150.00     USD 100.00      USD 50.00\n\nRealised gain\n                                                                                           USD 50.00\n",
  "rows": [
    {
      "kind": "lot",
      "account": "Assets:Brokerage",
      "commodity": "ACME",
      "quantity": {
        "commodity": "ACME",
        "quantity": "5"
      },
      "price": {
        "commodity": "USD",
        "quantity": "20.00",
        "fixated": false
      },
      "basis": {
        "commodity": "USD",
        "quantity": "100.00"
      },
      "date": "2024-01-10",
      "note": null,
      "uuid": null
    },
    {
      "kind": "lot",
      "account": "Assets:Brokerage",
      "commodity": "ACME",
      "quantity": {
        "commodity": "ACME",
        "quantity": "10"
      },
      "price": {
        "commodity": "USD",
        "quantity": "22.00",
        "fixated": false
      },
      "basis": {
        "commodity": "USD",
        "quantity": "220.00"
      },
      "date": "2024-01-20",
      "note": null,
      "uuid": null
    },
    {
      "kind": "disposal",
      "date": "2024-02-15",
      "account": "Assets:Brokerage",
      "commodity": "ACME",
      "quantity": {
        "commodity": "ACME",
        "quantity": "-5"
      },
      "proceeds": {
        "commodity": "USD",
        "quantity": "150.00"
      },
      "basis": {
        "commodity": "USD",
        "quantity": "100.00"
      },
      "gain": {
        "commodity": "USD",
        "quantity": "50.00"
      },
      "lot": {
        "date": "2024-01-10",
        "price": {
          "commodity": "USD",
          "quantity": "20.00",
          "fixated": false
        },
        "note": null,
        "uuid": null
      },
      "uuid": null
    },
    {
      "kind": "realised-gain",
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "50.00"
        }
      ],
      "disposalsLeftOut": 0
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "brokerage-fifo",
      "address": "brokerage-fifo.journal",
      "version": "a6373cf0f33c4db5f75fc1fe01ad6747"
    }
  ]
}
```

### Amounts in the rows

The text rounds every amount to its commodity's places; a row carries the value exactly. A value whose decimals end is given in full, however many places that takes and never fewer than the text shows. A cost shared over several units can have decimals that never end: such a value is rounded half away from zero at the decimals cap, 5 places unless the config file sets another with `#ledgerlib config decimals-max <n>`, and carries its exact value beside it as `fraction`, a `numerator` and a `denominator` in lowest terms. So each disposal's rounded gain need not add up to the realised gain, which is rounded once from the exact sum, while the fractions add up exactly. Three units bought for SGD 100.00 in all and sold one at a time:

::: details Full journal: `thirds.journal`
```text
account Assets:Bank:Checking
account Assets:Brokerage
    ; booking: fifo
account Equity:Opening
account Income:Gains

commodity SGD
commodity ACME

2024-01-01 Opening balance
    Assets:Bank:Checking          SGD 1,000.00
    Equity:Opening

2024-01-10 Buy ACME
    Assets:Brokerage              3 ACME @@ SGD 100.00
    Assets:Bank:Checking

2024-02-01 Sell ACME
    Assets:Brokerage              -1 ACME @ SGD 40.00
    Assets:Bank:Checking

2024-03-01 Sell ACME
    Assets:Brokerage              -1 ACME @ SGD 40.00
    Assets:Bank:Checking

2024-04-01 Sell ACME
    Assets:Brokerage              -1 ACME @ SGD 40.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib lots thirds.journal
```

```text
Open lots
  No open lots.

Disposals
Date       Account                  Quantity Lot date         Proceeds          Basis           Gain
2024-02-01 Assets:Brokerage          -1 ACME 2024-01-10      SGD 40.00      SGD 33.33       SGD 6.67
2024-03-01 Assets:Brokerage          -1 ACME 2024-01-10      SGD 40.00      SGD 33.33       SGD 6.67
2024-04-01 Assets:Brokerage          -1 ACME 2024-01-10      SGD 40.00      SGD 33.33       SGD 6.67

Realised gain
                                                                                           SGD 20.00
```

Each disposal's row holds a basis of `33.33333` with the fraction `100` over `3`, and a gain of `6.66667` with the fraction `20` over `3`, while the realised gain row holds `20.00`, whose decimals end, so it has no fraction. Three gains of 20 over 3 add up to 20 exactly; three of `6.66667` do not. Read the total from the `realised-gain` row, and add up the fractions when you need the parts.

A lot price written with more places than the cap is never cut: the rows carry it as written. In `cut.journal`, whose format line shows USD to two places, the text rounds the price to two places and the rows carry all seven:

```text
commodity USD
    format USD 1,000.00

account Assets:Brokerage
account Assets:Bank:Checking

2024-01-10 Buy
    Assets:Brokerage   10 ACME {USD 1.2345678} @ USD 1.2345678
    Assets:Bank:Checking
```

```sh
ledgerlib lots --json cut.journal
```

```text
{
  "ok": true,
  "command": "lots",
  "output": "Open lots\nAssets:Brokerage  ACME\n  Lot date       Quantity          Lot price     Cost basis Note\n  2024-01-10      10 ACME           USD 1.23      USD 12.35\n\nDisposals\n  No disposals.\n\nRealised gain\n  No realised gain.\n",
  "rows": [
    {
      "kind": "lot",
      "account": "Assets:Brokerage",
      "commodity": "ACME",
      "quantity": {
        "commodity": "ACME",
        "quantity": "10"
      },
      "price": {
        "commodity": "USD",
        "quantity": "1.2345678",
        "fixated": false
      },
      "basis": {
        "commodity": "USD",
        "quantity": "12.345678"
      },
      "date": "2024-01-10",
      "note": null,
      "uuid": null
    },
    {
      "kind": "realised-gain",
      "amounts": [],
      "disposalsLeftOut": 0
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "cut",
      "address": "cut.journal",
      "version": "120f8e928ec4327fdd8d938c7cdb31d5"
    }
  ]
}
```

Its decimals end, so no cap cuts it, not even `#ledgerlib config decimals-max 0`, and it has no `fraction`. Without the format line, USD takes the places its amounts are written with, and the text shows them too.

### Deposits and other plain currency

An account that holds plain currency, such as a deposit tracked as an [instrument](../extensions/instruments.md), has lots with no cost, so a withdrawal is a disposal whose gain is unknown. The `lots` report counts it as left out, and the [`instruments`](instruments.md) report is where its interest is reported.

::: details Full journal: `deposit.journal`
```text
account Assets:Bank:Checking
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; day-count: act/365
    ; compounding: simple
    ; payout: maturity
account Equity:Opening

commodity SGD

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 20,000.00
    Equity:Opening

2026-01-15 Place term deposit
    Assets:Deposits:Term          SGD 10,000.00
    Assets:Bank:Checking

2026-03-15 Withdraw part of the deposit
    Assets:Bank:Checking          SGD 4,000.00
    Assets:Deposits:Term          SGD -4,000.00
```
:::

```sh
ledgerlib lots deposit.journal
```

```text
Open lots
Assets:Deposits:Term  SGD
  Lot date       Quantity          Lot price     Cost basis Note
  2026-01-15 SGD 6,000.00               none        unknown

Disposals
Date       Account                  Quantity Lot date         Proceeds          Basis           Gain
2026-03-15 Assets:Deposits:Term SGD -4,000.00 2026-01-15        unknown        unknown        unknown

Realised gain
  No realised gain.
  Left out: 1 disposal with an unknown gain.
```

Its `realised-gain` row is `{ "kind": "realised-gain", "amounts": [], "disposalsLeftOut": 1 }`.

## Options

`lots` takes `-j`, `--json`, `--config`, `-h`, `--` and patterns; see [Commands](index.md). With `--json` it answers the rows above. It refuses `-V`, `-X`, `-B` and `--now`, because it reports quantities and cost.

## Troubleshooting

Booking diagnostics are errors, so the journal prints diagnostics on stderr, exits with status 1, and prints no report.

| Message                                                                      | What to do                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`lots/unknown-booking`](../reference/diagnostics.md#lots)                   | Write `fifo`, `lifo` or `strict` as the `booking` tag.                                                                                                                                                                                                        |
| [`lots/ambiguous-sale`](../reference/diagnostics.md#lots)                    | Name the lot with `[date]` or `(note)`, or close every fitting lot in full. Naming it by `{price}` also needs a gain posting, because the sale then balances at that price.                                                                                   |
| [`lots/no-matching-lot`](../reference/diagnostics.md#lots)                   | Check the sale's details against the open lots in this report.                                                                                                                                                                                                |
| `lots reports quantities and cost, so it does not take -V, -X, -B or --now.` | Remove those options. To value what an account holds, use `balance` or `register`.                                                                                                                                                                            |
| `"(" is read as a query word or symbol, ...`                                 | Only account patterns are supported; match part of the account name instead.                                                                                                                                                                                  |
| The disposal rows' gains do not add up to the `realised-gain` row            | Each disposal's gain is rounded on its own; read the total from the `realised-gain` row. See [Amounts in the rows](#amounts-in-the-rows).                                                                                                                     |
| A row amount has a `fraction` beside its quantity                            | Its value's decimals never end, so the quantity is rounded at the decimals cap and the `fraction` is the exact value. Read the fraction when the exact value matters; raise the cap with `#ledgerlib config decimals-max <n>` for more places in the decimal. |
| `disposalsLeftOut` is not 0                                                  | Those disposals closed lots without a cost or were sold without one, such as a withdrawal from a deposit; see [Deposits and other plain currency](#deposits-and-other-plain-currency).                                                                        |
| An overly complex pattern, such as `a+a+a+a+a+$`, makes the command hang     | Terminate the command, then simplify the pattern.                                                                                                                                                                                                             |

## Differences from ledger

| Case                                                                                                      | ledger                                               | ledgerlib                                                                                  |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [The `lots` report, booking and the realised gain](../reference/compatibility.md#what-the-extensions-add) | Has none                                             | Provides them                                                                              |
| [The `booking` tag](../reference/compatibility.md#what-the-extensions-add)                                | Reads it as ordinary account metadata and ignores it | Uses it to choose which lots a sale closes                                                 |
| [A sale with no lot details](../reference/compatibility.md#what-the-extensions-add)                       | Shows a negative lot at the sale price               | Closes lots by the booking method; `balance` and `register` still print what ledger prints |
