# Dated instruments

Declare the terms of a fixed-term deposit, bill or bond on its account, and report what each purchase has earned to any date.

Provided by [`instruments`](../plugins/instruments.md) and [`lots`](../plugins/lots.md).

## Features

### Declare an instrument

An `account` directive with an `instrument` tag and the tags of its terms makes an instrument. Each purchase into the account is one placement that earns from its own date. Nothing is posted for you: write the interest into the journal when it leaves the instrument. Columns and flags are on the [`instruments` command](../commands/instruments.md) page.

| Tag           | Values                                                       | Kinds         |
| ------------- | ------------------------------------------------------------ | ------------- |
| `instrument`  | `deposit`, `bill` or `bond`                                  | all           |
| `maturity`    | a date, `YYYY-MM-DD`                                         | all           |
| `day-count`   | `act/365`, `act/360` or `30/360` (read as 30E/360)           | all           |
| `rate`        | `3.50%`, or repeated as `2027-01-01 2.75%`                   | deposit, bond |
| `compounding` | `simple`, `annual`, `semiannual`, `quarterly` or `monthly`   | deposit, bond |
| `payout`      | `maturity`, `annual`, `semiannual`, `quarterly` or `monthly` | deposit, bond |
| `face`        | the amount one unit repays, such as `SGD 1,000.00`           | bill          |

In a journal with ledger's `--decimal-comma` line, a rate and a face are written with a comma before the decimals, as `3,50%` and `SGD 1.000,00`, like every other amount in it, and the full-stop forms are refused there. Every term is required and none has a default. A tag that does not belong to the kind is refused, and the tags are not inherited by sub-accounts. Interest that compounds cannot also be paid out. Dated rates ascend, each before the maturity, and cannot be mixed with an undated rate.

Compounding and payout periods are counted back in whole months from the maturity. If the maturity is a month's last day, every period ends on a last day, so a 30 June maturity pays on 31 December. Otherwise each period ends on the maturity's day, clamped in shorter months. A placement bought mid-period has a short first period.

### A deposit

Money put into the account starts a placement on that date. The interest is 10,000 x 0.035 x 90 / 365 for the 90 days to 2026-04-15.

```text
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; day-count: act/365
    ; compounding: simple
    ; payout: maturity
```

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
```
:::

```sh
ledgerlib instruments --now 2026-04-15 deposit.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account               Kind     Started         Principal    Accrued          Value    At maturity     Earned
2026-07-15  Assets:Deposits:Term  deposit  2026-01-15  SGD 10,000.00  SGD 86.30  SGD 10,086.30  SGD 10,173.56  SGD 86.30
```

Balances are untouched. When the deposit matures, post the interest to an income account; `At maturity` is what to expect.

### A bill

A bill is held as units of its own commodity bought below face with a cost. The `face` tag is what one unit repays, and the discount accretes in a straight line to maturity.

```text
account Assets:Bills:Six
    ; instrument: bill
    ; maturity: 2026-08-01
    ; day-count: act/365
    ; face: SGD 1,000.00
2026-02-01 Buy treasury bill
    Assets:Bills:Six              10 TBILLA @ SGD 980.00
```

::: details Full journal: `bill.journal`
```text
account Assets:Bank:Checking
account Assets:Bills:Six
    ; instrument: bill
    ; maturity: 2026-08-01
    ; day-count: act/365
    ; face: SGD 1,000.00
account Equity:Opening

commodity SGD
commodity TBILLA

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 20,000.00
    Equity:Opening

2026-02-01 Buy treasury bill
    Assets:Bills:Six              10 TBILLA @ SGD 980.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib instruments --now 2026-04-15 bill.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account           Kind  Started        Principal    Accrued         Value    At maturity     Earned
2026-08-01  Assets:Bills:Six  bill  2026-02-01  SGD 9,800.00  SGD 80.66  SGD 9,880.66  SGD 10,000.00  SGD 80.66
```

`Principal` is the cost of the open units. Repaying them at face also shows the discount as a gain in [`ledgerlib lots`](../commands/lots.md).

### A bond

Each dated `rate` applies from its date until the next. The report works from the terms and placement dates, not from interest you post, and posting interest into the instrument account would start a new placement.

```text
account Assets:Bonds:Savings
    ; instrument: bond
    ; maturity: 2031-01-01
    ; rate: 2026-01-01 2.50%
    ; rate: 2027-01-01 2.75%
    ; rate: 2028-01-01 3.00%
    ; payout: annual
```

::: details Full journal: `bond.journal`
```text
account Assets:Bank:Checking
account Assets:Bonds:Savings
    ; instrument: bond
    ; maturity: 2031-01-01
    ; rate: 2026-01-01 2.50%
    ; rate: 2027-01-01 2.75%
    ; rate: 2028-01-01 3.00%
    ; day-count: 30/360
    ; compounding: simple
    ; payout: annual
account Equity:Opening
account Income:Interest

commodity SGD

2026-01-01 Opening balance
    Assets:Bank:Checking          SGD 20,000.00
    Equity:Opening

2026-01-01 Buy savings bond
    Assets:Bonds:Savings          SGD 5,000.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib instruments --now 2026-04-15 bond.journal
```

```text
Instruments as of 2026-04-15

Open
Matures     Account               Kind  Started        Principal    Accrued         Value   At maturity     Earned
2031-01-01  Assets:Bonds:Savings  bond  2026-01-01  SGD 5,000.00  SGD 36.11  SGD 5,036.11  SGD 5,150.00  SGD 36.11
```

## Troubleshooting

Instrument diagnostics are warnings, because an instrument never changes a balance. A placement dated outside its terms, or a bill bought without a cost, is left out of the report whatever the severity. [Rule severities](rule-severities.md) explains how to raise them.

| Message                                                                           | What to do                                                                                 |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`instruments/unknown-kind`](../reference/diagnostics.md#instruments)             | Write `deposit`, `bill` or `bond` in the `instrument` tag.                                 |
| [`instruments/invalid-terms`](../reference/diagnostics.md#instruments)            | Add, fix or remove the term the message names. Example below.                              |
| [`instruments/placement-after-maturity`](../reference/diagnostics.md#instruments) | Date the purchase on or before the maturity, or use an account that matures later.         |
| [`instruments/placement-before-rate`](../reference/diagnostics.md#instruments)    | Add a rate that starts on or before the purchase, or write the rate without a date.        |
| [`instruments/bill-without-cost`](../reference/diagnostics.md#instruments)        | Write the price paid in the commodity of `face`, such as `@ SGD 980.00`.                   |
| [`instruments/overdrawn`](../reference/diagnostics.md#instruments)                | Withdraw no more than the account holds, or place the missing amount first. Example below. |

The first account leaves out `day-count`, so it is not read as an instrument.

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

An overdrawn account still reports what it can.

```text
2026-03-01 Withdraw more than was placed
    Assets:Deposits:Term          SGD -12,000.00
    Assets:Bank:Checking          SGD 12,000.00
```

::: details Full journal: `overdrawn.journal`
```text
account Assets:Bank:Checking
account Assets:Deposits:Term
    ; instrument: deposit
    ; maturity: 2026-07-15
    ; rate: 3.50%
    ; day-count: act/365
    ; compounding: simple
    ; payout: maturity

commodity SGD

2026-01-15 Place term deposit
    Assets:Deposits:Term          SGD 10,000.00
    Assets:Bank:Checking          SGD -10,000.00

2026-03-01 Withdraw more than was placed
    Assets:Deposits:Term          SGD -12,000.00
    Assets:Bank:Checking          SGD 12,000.00
```
:::

```sh
ledgerlib instruments --now 2026-04-15 overdrawn.journal
```

```text
overdrawn.journal:17:1: warning: A withdrawal took more SGD out of "Assets:Deposits:Term" than the account held. Withdraw no more than the account holds, or place the missing amount in it first. [instruments/overdrawn]
Instruments as of 2026-04-15

Closed
Closed      Account               Kind     Started        Earned
2026-03-01  Assets:Deposits:Term  deposit  2026-01-15  SGD 43.15
```

## Differences from ledger

| Case                                                                                                                   | ledger                                                                                                                                             | ledgerlib                                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Instruments, placements, accrual and the `instruments` report](../reference/compatibility.md#what-the-extensions-add) | Has no such feature.                                                                                                                               | The feature and the report are ledgerlib's own.                                        |
| [The instrument tags on a posting](../reference/compatibility.md#undeclared-tags)                                      | Under `--pedantic`, refuses each undeclared tag; with `tag` declarations, `csv` carries them in its note column, so the journal reads differently. | Reads the terms only from an `account` directive, where ledger's reading is unchanged. |
