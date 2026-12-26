# instruments

Report each placement of your deposits, bills and bonds, with its maturity, accrued interest, value and earnings as of a date.

Provided by [`instruments`](../plugins/instruments.md), [`lots`](../plugins/lots.md) and [`prices`](../plugins/prices.md).

## Usage

```sh
ledgerlib instruments [-V | -X COMMODITY] [--now DATE] <file> [pattern...]
ledgerlib instruments [-V | -X COMMODITY] [--now DATE] -j name=path [-j name=path...] [pattern...]
```

The terms and the accrual rules are on [Dated instruments](../extensions/instruments.md).

### Read the report

Rows are in order of maturity. Accrued interest is reported, never posted, and amounts are rounded only for display.

```text
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; day-count: act/365
```

::: details Full journal: `holdings.journal`
```text
account Assets:Bank:Checking
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; day-count: act/365
    ; compounding: simple
    ; payout: maturity
account Assets:Deposits:Dollar
    ; instrument: deposit
    ; maturity: 2027-01-15
    ; rate: 4.00%
    ; day-count: act/360
    ; compounding: simple
    ; payout: maturity
account Assets:Bills:Six
    ; instrument: bill
    ; maturity: 2026-08-01
    ; day-count: act/365
    ; face: SGD 1,000.00
account Assets:Bonds:Savings
    ; instrument: bond
    ; maturity: 2031-01-01
    ; rate: 2026-01-01 2.50%
    ; rate: 2027-01-01 2.75%
    ; day-count: 30/360
    ; compounding: simple
    ; payout: annual
account Equity:Opening
account Income:Interest

commodity SGD
commodity USD
commodity TBILLA

P 2026-04-01 USD SGD 1.30

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 30,000.00
    Equity:Opening

2026-01-01 Buy savings bond
    Assets:Bonds:Savings          SGD 5,000.00
    Assets:Bank:Checking

2026-01-15 Place term deposit
    Assets:Deposits:Term          SGD 10,000.00
    Assets:Bank:Checking

2026-01-15 Place dollar deposit
    Assets:Deposits:Dollar        USD 2,000.00 @ SGD 1.28
    Assets:Bank:Checking

2026-02-01 Buy treasury bill
    Assets:Bills:Six              10 TBILLA @ SGD 980.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib instruments --now 2026-04-15 holdings.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account                 Kind     Started         Principal    Accrued          Value    At maturity     Earned
2026-07-15  Assets:Deposits:Term    deposit  2026-01-15  SGD 10,000.00  SGD 86.30  SGD 10,086.30  SGD 10,173.56  SGD 86.30
2026-08-01  Assets:Bills:Six        bill     2026-02-01   SGD 9,800.00  SGD 80.66   SGD 9,880.66  SGD 10,000.00  SGD 80.66
2027-01-15  Assets:Deposits:Dollar  deposit  2026-01-15   USD 2,000.00  USD 20.00   USD 2,020.00   USD 2,081.11  USD 20.00
2031-01-01  Assets:Bonds:Savings    bond     2026-01-01   SGD 5,000.00  SGD 36.11   SGD 5,036.11   SGD 5,137.50  SGD 36.11
```

| Column        | Meaning                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------- |
| `Matures`     | The maturity date.                                                                          |
| `Account`     | The instrument account.                                                                     |
| `Kind`        | `deposit`, `bill` or `bond`.                                                                |
| `Started`     | The date of the placement, when it began to earn.                                           |
| `Principal`   | The open units: the amount for a deposit or bond, the cost of the units for a bill.         |
| `Accrued`     | Interest or discount earned on the open units and not yet paid out.                         |
| `Value`       | Principal plus accrued.                                                                     |
| `At maturity` | What the open units repay at maturity, including interest not yet paid out by then.         |
| `Earned`      | Everything earned since the start, including interest already paid out and units withdrawn. |

### Filter by account

Words after the file are case-insensitive regular expressions matched anywhere in an account name. When nothing matches, the report says `No placements to show.` A `|` in a pattern splits it into two, as ledger reads it: `'Food|Rent'` reads like `Food Rent`.

```sh
ledgerlib instruments --now 2026-04-15 holdings.journal bill bond
```

```text
Instruments as of 2026-04-15

Open
Matures     Account               Kind  Started        Principal    Accrued         Value    At maturity     Earned
2026-08-01  Assets:Bills:Six      bill  2026-02-01  SGD 9,800.00  SGD 80.66  SGD 9,880.66  SGD 10,000.00  SGD 80.66
2031-01-01  Assets:Bonds:Savings  bond  2026-01-01  SGD 5,000.00  SGD 36.11  SGD 5,036.11   SGD 5,137.50  SGD 36.11
```

### Closed placements

Once the last units are withdrawn, a placement leaves the open list and appears under `Closed`, with the date it closed and what it earned.

```text
2026-07-15 Term deposit matures
    Assets:Bank:Checking          SGD 10,173.56
    Assets:Deposits:Term          SGD -10,000.00
    Income:Interest
```

::: details Full journal: `matured.journal`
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
account Income:Interest

commodity SGD

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 20,000.00
    Equity:Opening

2026-01-15 Place term deposit
    Assets:Deposits:Term          SGD 10,000.00
    Assets:Bank:Checking

2026-07-15 Term deposit matures
    Assets:Bank:Checking          SGD 10,173.56
    Assets:Deposits:Term          SGD -10,000.00
    Income:Interest
```
:::

```sh
ledgerlib instruments --now 2026-07-20 matured.journal
```

```text
Instruments as of 2026-07-20

Closed
Closed      Account               Kind     Started         Earned
2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 173.56
```

### Value the report

`-V` shows amounts at market value and `-X COMMODITY` converts to a named commodity; see [Valuation](../features/valuation.md). A fixated price applies to the amounts in the placement's own commodity, here USD. This deposit is placed at a fixated SGD 1.20 per USD while the price table says 1.30, so `-V` values every column at 1.20.

```text
2026-01-15 Place dollar deposit at a fixated price
    Assets:Deposits:Dollar        USD 2,000.00 {=SGD 1.20}
    Assets:Bank:Checking          SGD -2,400.00
```

::: details Full journal: `fixated-deposit.journal`
```text
account Assets:Bank:Checking
account Assets:Deposits:Dollar
    ; instrument: deposit
    ; maturity: 2027-01-15
    ; rate: 4.00%
    ; day-count: act/360
    ; compounding: simple
    ; payout: maturity
account Equity:Opening

commodity SGD
commodity USD

P 2026-04-01 USD SGD 1.30

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 30,000.00
    Equity:Opening

2026-01-15 Place dollar deposit at a fixated price
    Assets:Deposits:Dollar        USD 2,000.00 {=SGD 1.20}
    Assets:Bank:Checking          SGD -2,400.00
```
:::

```sh
ledgerlib instruments -V --now 2026-04-15 fixated-deposit.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account                 Kind     Started        Principal    Accrued         Value   At maturity     Earned
2027-01-15  Assets:Deposits:Dollar  deposit  2026-01-15  SGD 2,400.00  SGD 24.00  SGD 2,424.00  SGD 2,497.33  SGD 24.00
```

`-X SGD` gives the same figures. Exchanging into the deposit's own commodity is the exception: `-X USD` has nothing to convert, so the fixated price does not apply and the figures stay in USD.

```sh
ledgerlib instruments -X USD --now 2026-04-15 fixated-deposit.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account                 Kind     Started        Principal    Accrued         Value   At maturity     Earned
2027-01-15  Assets:Deposits:Dollar  deposit  2026-01-15  USD 2,000.00  USD 20.00  USD 2,020.00  USD 2,081.11  USD 20.00
```

### Read the rows

With `--json` the reply carries `rows` beside `output`, so a program reads the placements without parsing the text. The first row is always of kind `as-of`, with the `date` the report is made at, the `--now` date or today. Then comes one row of kind `placement` for each placement shown, the open ones by maturity, then the closed ones:

| Field                                                      | Holds                                                                                                                                                                                                    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `account`                                                  | The instrument account                                                                                                                                                                                   |
| `instrument`                                               | `deposit`, `bill` or `bond`                                                                                                                                                                              |
| `maturity`, `date`                                         | The maturity date, and the date of the placement, when it began to earn                                                                                                                                  |
| `closedOn`                                                 | The date the last open unit was withdrawn, or `null` while the placement is open                                                                                                                         |
| `quantity`                                                 | The open units: the amount for a deposit or bond, the number of units for a bill                                                                                                                         |
| `principal`, `accrued`, `value`, `maturityValue`, `earned` | The report's columns Principal, Accrued, Value, At maturity and Earned; a closed placement's are zero but `earned`                                                                                       |
| `uuid`                                                     | The uuid of the transaction that placed it, `null` without one or without the `uuid` plugin; the row says nothing of where that transaction is, so look the uuid up in [`transactions`](transactions.md) |

```sh
ledgerlib instruments --json --now 2026-04-15 holdings.journal Term
```

```text
{
  "ok": true,
  "command": "instruments",
  "output": "Instruments as of 2026-04-15\n\nOpen\nMatures     Account               Kind     Started         Principal    Accrued          Value    At maturity     Earned\n2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 10,000.00  SGD 86.30  SGD 10,086.30  SGD 10,173.56  SGD 86.30\n",
  "rows": [
    {
      "kind": "as-of",
      "date": "2026-04-15"
    },
    {
      "kind": "placement",
      "account": "Assets:Deposits:Term",
      "instrument": "deposit",
      "maturity": "2026-07-15",
      "date": "2026-01-15",
      "closedOn": null,
      "quantity": {
        "commodity": "SGD",
        "quantity": "10000.00"
      },
      "principal": {
        "commodity": "SGD",
        "quantity": "10000.00"
      },
      "accrued": {
        "commodity": "SGD",
        "quantity": "86.30137",
        "fraction": {
          "numerator": "6300",
          "denominator": "73"
        }
      },
      "value": {
        "commodity": "SGD",
        "quantity": "10086.30137",
        "fraction": {
          "numerator": "736300",
          "denominator": "73"
        }
      },
      "maturityValue": {
        "commodity": "SGD",
        "quantity": "10173.56164",
        "fraction": {
          "numerator": "742670",
          "denominator": "73"
        }
      },
      "earned": {
        "commodity": "SGD",
        "quantity": "86.30137",
        "fraction": {
          "numerator": "6300",
          "denominator": "73"
        }
      },
      "uuid": null
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "holdings",
      "address": "holdings.journal",
      "version": "c91d7761f7292f64d45da84fced5ed79"
    }
  ]
}
```

The text rounds every amount to its commodity's places; a row carries the value exactly. A value whose decimals end, such as the principal, is given in full and never with fewer places than the text shows. Interest counted over 365 days rarely ends: such a value is rounded half away from zero at the decimals cap, 5 places unless the config file sets another with `#ledgerlib config decimals-max <n>`, and carries its exact value beside it as `fraction`, a `numerator` and a `denominator` in lowest terms. So the accrued interest above is `86.30137` in the row, with the fraction `6300` over `73`, and `SGD 86.30` in the text.

### Compounding makes long fractions

Interest compounded monthly, quarterly or semiannually multiplies the balance by a fraction each period, so the exact value grows by about 6 digits a monthly period, some 75 digits a year, and a fraction has no cap on its size. A ten-year deposit compounded monthly.

Full journal: `monthly.journal`

```text
commodity SGD
    format SGD 1,000.00

account Assets:Bank:Checking
account Assets:Deposits:Long
    ; instrument: deposit
    ; maturity: 2034-01-02
    ; rate: 3.37%
    ; day-count: act/365
    ; compounding: monthly
    ; payout: maturity

2024-01-02 Long deposit
    Assets:Deposits:Long          SGD 12,345.67
    Assets:Bank:Checking
```

```sh
ledgerlib instruments --now 2025-01-02 monthly.journal
```

```text
Instruments as of 2025-01-02

Open
Matures     Account               Kind     Started         Principal     Accrued          Value    At maturity      Earned
2034-01-02  Assets:Deposits:Long  deposit  2024-01-02  SGD 12,345.67  SGD 423.71  SGD 12,769.38  SGD 17,289.67  SGD 423.71
```

With `--json`, its maturity value is `17289.66554` with a fraction of a 750-digit numerator over a 746-digit denominator, after 120 compounding periods, and the accrued interest a year in is a fraction of 80 digits over 77; the whole answer is 3,736 bytes. Read the decimal when five places are enough, and the fraction when the exact value matters. The same deposit maturing on 31 January 2034, 2044 or 2054, reported at 2025-06-15, has a maturity value of 757, 1,499 or 2,243 digits over 752, 1,495 or 2,238. Long terms are also slow to report, with or without `--json`, because each compounding period multiplies these long fractions: on one machine those three took about 0.3 s, 1.9 s and 6.5 s, and one maturing in 2084 took 61 s.

### Part of a placement withdrawn

A withdrawal of part of a placement leaves it open with the units that remain. Its principal, accrued interest and value are those of the open units, while what it has earned also counts the interest the withdrawn units earned until they left.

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
ledgerlib instruments --now 2026-04-15 deposit.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account               Kind     Started        Principal    Accrued         Value   At maturity     Earned
2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 6,000.00  SGD 51.78  SGD 6,051.78  SGD 6,104.14  SGD 74.41
```

The SGD 4,000.00 withdrawn on 2026-03-15 earned SGD 22.63 in its 59 days, so the placement has earned SGD 74.41 though SGD 51.78 is accrued on what remains.

## Options

`instruments` takes `-j`, `-V`, `-X`, `--now`, `--json`, `--config`, `-h`, `--` and patterns; see [Commands](index.md). With `--json` it answers the rows above. Without `--now` the report uses the current date and time. Interest accrues to the date; prices are read at the full moment. It refuses `-B`, because it reports accrued interest and not weights.

## Troubleshooting

| Message                                                                           | What to do                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"-B" does not apply to instruments, ...`                                         | Remove `-B`; `-V` or `-X` value the amounts shown.                                                                                                                                                                                                                                                                  |
| [`instruments/invalid-terms`](../reference/diagnostics.md#instruments)            | An account's terms cannot be read, so it is left out; add or fix the term the message names.                                                                                                                                                                                                                        |
| [`instruments/unknown-kind`](../reference/diagnostics.md#instruments)             | Tag `instrument` with `deposit`, `bill` or `bond`.                                                                                                                                                                                                                                                                  |
| [`instruments/placement-after-maturity`](../reference/diagnostics.md#instruments) | Date the placement on or before the maturity, or move the maturity.                                                                                                                                                                                                                                                 |
| [`instruments/placement-before-rate`](../reference/diagnostics.md#instruments)    | Date the placement on or after the first dated rate, or add an earlier rate.                                                                                                                                                                                                                                        |
| [`instruments/bill-without-cost`](../reference/diagnostics.md#instruments)        | Place the bill with a cost in the commodity of its face value.                                                                                                                                                                                                                                                      |
| [`instruments/overdrawn`](../reference/diagnostics.md#instruments)                | Withdraw no more than the account held.                                                                                                                                                                                                                                                                             |
| A placement has earned more than its accrued interest                             | Part of it was withdrawn: `earned` also counts what the withdrawn units earned; see [Part of a placement withdrawn](#part-of-a-placement-withdrawn).                                                                                                                                                                |
| A row amount has a `fraction` beside its quantity, or a very long one             | Its value's decimals never end, so the quantity is rounded at the decimals cap and the `fraction` is the exact value; compounding makes it long. See [Compounding makes long fractions](#compounding-makes-long-fractions). Raise the cap with `#ledgerlib config decimals-max <n>` for more places in the decimal. |
| An overly complex pattern, such as `a+a+a+a+a+$`, makes the command hang          | Terminate the command, then simplify the pattern.                                                                                                                                                                                                                                                                   |

These are warnings: the report still prints, and the warning is on stderr. The one that is easy to miss is a missing term. This account has no `day-count`:

```text
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; compounding: simple
    ; payout: maturity
```

::: details Full journal: `missing-term.journal`
```text
account Assets:Bank:Checking
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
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
```
:::

```sh
ledgerlib instruments --now 2026-04-15 missing-term.journal
```

```text
missing-term.journal:2:1: warning: The account "Assets:Deposits:Term" has an instrument tag but no day-count tag. Add day-count: followed by one of act/365, act/360 or 30/360; until then the account is not read as an instrument. [instruments/invalid-terms]
Instruments as of 2026-04-15

No placements to show.
```

## Differences from ledger

ledger has no instruments and no `instruments` report. It reads the instrument tags as ordinary account metadata, so `balance` and `register` print what ledger prints. See [What the extensions add](../reference/compatibility.md#what-the-extensions-add).
