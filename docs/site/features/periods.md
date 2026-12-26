# Periods

Read a report over a span of dates, and group the register by day, week, month, quarter or year.

Provided by [`balance`](../plugins/balance.md) and [`register`](../plugins/register.md).

## Features

The flags are listed on [balance](../commands/balance.md) and [register](../commands/register.md). The examples use two journals, folded here once.

::: details Full journal: `year.journal`
```text
2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Example Grocer
    Expenses:Groceries     40.00 USD
    Assets:Bank:Checking

2024-01-19 Example Cafe
    Expenses:Dining        12.00 USD
    Assets:Bank:Checking

2024-02-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-02-10 Example Grocer
    Expenses:Groceries     55.00 USD
    Assets:Bank:Checking

2024-03-04 Example Grocer
    Expenses:Groceries     30.00 USD
    Assets:Bank:Checking

2024-03-15 Example Landlord
    Expenses:Rent      400.00 USD
    Assets:Bank:Checking
```
:::

::: details Full journal: `trip.journal`
```text
2024-01-03 Example Cafe
    Expenses:Dining              8.00 USD
    Assets:Bank:Checking

2024-01-04 Example Cafe
    Expenses:Dining              6.00 EUR
    Assets:Bank:Travel

2024-01-05 Example Grocer
    Expenses:Groceries          25.00 USD
    Expenses:Household          10.00 USD
    Assets:Bank:Checking

2024-02-06 Example Cafe
    Expenses:Dining              9.00 USD
    Assets:Bank:Checking

2024-02-07 Example Grocer
    Expenses:Groceries          30.00 USD
    Assets:Bank:Checking
```
:::

### The period of a report

A period is the span of dates a report reads. It starts at its begin date, which is included, and stops at its end date, which is not. A posting dated outside it is left out of the report and of every total. With none of the flags below, the report reads the whole journal.

`-b` (`--begin`) and `-e` (`--end`) set the two dates. A date is written `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY-MM` or `YYYY`, and each means its first day: `2024-03` is 2024-03-01 and `2024` is 2024-01-01.

```sh
ledgerlib register -b 2024-02-01 -e 2024-03-01 year.journal
```

```text
2024-02-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-02-10 Example Grocer       Expenses:Groceries        55.00 USD    55.00 USD
                                Assets:Bank:Checking     -55.00 USD            0
```

February is the whole period. The end date 2024-03-01 leaves out anything written on that day. The register's running total starts again at the begin date, so it counts February only, not the months before it. `balance` reads the same postings:

```sh
ledgerlib balance -b 2024-02 -e 2024-03 year.journal
```

```text
          945.00 USD  Assets:Bank:Checking
           55.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

### Period expressions, -p

`-p` (`--period`) takes a period expression, which names dates, an interval or both. Words are read in any letter case.

| Form                      | Meaning                                                                 |
| ------------------------- | ----------------------------------------------------------------------- |
| `2024-02`                 | One date alone: the whole of that month. A year or a day work the same. |
| `in 2024-02`              | The same, with the word `in`.                                           |
| `from 2024-02 to 2024-04` | February and March. `since` can stand for `from`.                       |
| `to 2024-02`              | Everything before February. `until` can stand for `to`.                 |
| `since 2024-03`           | March onward.                                                           |
| `to 2024-04 from 2024-02` | The two ends can come in either order.                                  |

```sh
ledgerlib register -p 'from 2024-02 to 2024-04' year.journal Groceries
```

```text
2024-02-10 Example Grocer       Expenses:Groceries        55.00 USD    55.00 USD
2024-03-04 Example Grocer       Expenses:Groceries        30.00 USD    85.00 USD
```

`--begin` and `--end` replace the matching end of `-p`, whatever order you write them in. Here the period says March onward and `-e` ends it on the tenth:

```sh
ledgerlib register -p 'since 2024-03' -e 2024-03-10 year.journal
```

```text
2024-03-04 Example Grocer       Expenses:Groceries        30.00 USD    30.00 USD
                                Assets:Bank:Checking     -30.00 USD            0
```

Relative dates such as `last month`, `this year` and `today`, month names such as `feb`, and short dates such as `2/3` are refused, with a message naming the word. ledger reads them against the current date, which would make a report change from day to day, so write the date out.

### Intervals

An interval groups the register by a length of time. Give it as a flag, or as a word in `-p`:

| Flag              | Word in `-p` | Groups by                             |
| ----------------- | ------------ | ------------------------------------- |
| `-D`, `--daily`   | `daily`      | Day.                                  |
| `-W`, `--weekly`  | `weekly`     | Week, starting on Sunday.             |
| `-M`, `--monthly` | `monthly`    | Calendar month.                       |
| `--quarterly`     | `quarterly`  | Quarter: January to March, and so on. |
| `-Y`, `--yearly`  | `yearly`     | Calendar year.                        |

The register then prints one row per interval and account, in place of one row per posting. A period row is labelled with the first and last day of its interval across the date and payee columns, and later rows of the same interval leave the label blank. Accounts are in code-point order, and the running total carries across intervals.

```sh
ledgerlib register -M year.journal Groceries Dining
```

```text
2024-01-01 - 2024-01-31         Expenses:Dining           12.00 USD    12.00 USD
                                Expenses:Groceries        40.00 USD    52.00 USD
2024-02-01 - 2024-02-29         Expenses:Groceries        55.00 USD   107.00 USD
2024-03-01 - 2024-03-31         Expenses:Groceries        30.00 USD   137.00 USD
```

An interval combines with a period. This lists every month of 2024 with the accounts of each:

```sh
ledgerlib register -p 'monthly in 2024' year.journal
```

```text
2024-01-01 - 2024-01-31         Assets:Bank:Checking     948.00 USD   948.00 USD
                                Expenses:Dining           12.00 USD   960.00 USD
                                Expenses:Groceries        40.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-02-01 - 2024-02-29         Assets:Bank:Checking     945.00 USD   945.00 USD
                                Expenses:Groceries        55.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-03-01 - 2024-03-31         Assets:Bank:Checking    -430.00 USD  -430.00 USD
                                Expenses:Groceries        30.00 USD  -400.00 USD
                                Expenses:Rent            400.00 USD            0
```

Weeks begin on Sunday. This lists the weeks of January that hold an expense:

```sh
ledgerlib register -W -b 2023-12-31 -e 2024-01-21 year.journal Expenses
```

```text
2023-12-31 - 2024-01-06         Expenses:Groceries        40.00 USD    40.00 USD
2024-01-14 - 2024-01-20         Expenses:Dining           12.00 USD    52.00 USD
```

An interval with nothing to show is skipped, which is why the week of 2024-01-07 does not appear. Quarters and years work the same way:

```sh
ledgerlib register --quarterly year.journal Expenses
```

```text
2024-01-01 - 2024-03-31         Expenses:Dining           12.00 USD    12.00 USD
                                Expenses:Groceries       125.00 USD   137.00 USD
                                Expenses:Rent            400.00 USD   537.00 USD
```

#### Several commodities and zero sums

When an account's sum in an interval holds more than one commodity, each commodity gets its own line, and the running total starts on the last of them. An account whose sum is zero is not shown.

```sh
ledgerlib register -M trip.journal Expenses
```

```text
2024-01-01 - 2024-01-31         Expenses:Dining            6.00 EUR
                                                           8.00 USD     6.00 EUR
                                                                        8.00 USD
                                Expenses:Groceries        25.00 USD     6.00 EUR
                                                                       33.00 USD
                                Expenses:Household        10.00 USD     6.00 EUR
                                                                       43.00 USD
2024-02-01 - 2024-02-29         Expenses:Dining            9.00 USD     6.00 EUR
                                                                       52.00 USD
                                Expenses:Groceries        30.00 USD     6.00 EUR
                                                                       82.00 USD
```

#### Begin and end with an interval

With an interval, a begin or end date has to fall on the first day of a day, a week (a Sunday), a month, a quarter or a year, so that no interval is cut short. The message names a date that would do (see Troubleshooting).

`balance` takes no interval, because ledger's `balance -M` ignores it. Use `register` for totals by period.

### Intervals under valuation

Under `-V` and `-X` an interval's sum and the running total are valued at the start of the interval's last day, whatever `--now` says. See [Valuation](valuation.md) for the flags. The journal here has no prices, so every amount stays as written:

```sh
ledgerlib register -V -M year.journal Expenses
```

```text
2024-01-01 - 2024-01-31         Expenses:Dining           12.00 USD    12.00 USD
                                Expenses:Groceries        40.00 USD    52.00 USD
2024-02-01 - 2024-02-29         Expenses:Groceries        55.00 USD   107.00 USD
2024-03-01 - 2024-03-31         Expenses:Groceries        30.00 USD   137.00 USD
                                Expenses:Rent            400.00 USD   537.00 USD
```

### Periods for programs

With `--json`, each interval is a period row with its `begin`, its `end` (the day after the interval's last day) and its account, amounts and total. Without an interval each row is a posting row. See [register](../commands/register.md#read-the-rows).

## Troubleshooting

| Message                                                              | What to do                                                                                                         |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `The begin date "2024-1-1" cannot be read. ...`                      | Write the date as `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY-MM` or `YYYY`, and check that the day exists.                  |
| `"last" in a period cannot be read. ...`                             | Write the date out, such as `2024-02`. Relative dates, month names and short dates are not read.                   |
| `"from" needs a date after it, ...`                                  | Put a date after `from`, `to`, `since`, `until` or `in`.                                                           |
| `"biweekly" in a period cannot be read. ...`                         | Use `daily`, `weekly`, `monthly`, `quarterly` or `yearly`. `biweekly`, `bimonthly` and `every N ...` are not read. |
| `An interval can be given only once, ...`                            | Keep one interval: either the flag or the word in `-p`.                                                            |
| `The report starts on 2024-01-15, which does not begin a month. ...` | Begin and end on the first day of the interval, or drop the interval.                                              |
| `The report ends before it begins, on 2024-02-01. ...`               | Give an end date after the begin date.                                                                             |
| `The balance report has no intervals, ...`                           | Use `register` for totals by interval.                                                                             |
| `Unknown option "--start-of-week". ...`                              | Weeks always start on Sunday. `--start-of-week` and `--align-intervals` are not implemented.                       |
| Nothing is printed, status 0                                         | No posting falls inside the period, or every account in each interval sums to zero.                                |
| The running total does not match the balance                         | A register's total starts again at the begin date, so it counts only what the period reads.                        |

The usage errors common to every command are on [Commands](../commands/index.md).

## Differences from ledger

| Case                                                                                                                     | ledger                                                                                            | ledgerlib                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Relative dates](../reference/compatibility.md#relative-dates)                                                           | Reads `last month`, `this year`, `today`, month names and `2/3` against `--now`.                  | Refuses them, naming the word. Write dates in full.                                               |
| [Date forms](../reference/compatibility.md#period-date-forms)                                                            | Reads many forms of a date.                                                                       | Reads `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY-MM` and `YYYY` only.                                      |
| [`biweekly`, `bimonthly`, `every N ...`](../reference/compatibility.md#odd-intervals)                                    | Aligns the intervals by the first posting, in ways its manual does not document.                  | Refuses them.                                                                                     |
| [An interval given twice](../reference/compatibility.md#interval-given-twice)                                            | Keeps the later one.                                                                              | Refuses it.                                                                                       |
| [Begin or end off a unit](../reference/compatibility.md#loose-dates-beside-an-interval)                                  | Labels the first interval from the start of its unit but reads postings only from the begin date. | Refuses a begin or end that is not the first day of a day, week (Sunday), month, quarter or year. |
| [`balance` with an interval](../reference/compatibility.md#interval-on-balance)                                          | Ignores it.                                                                                       | Refuses it.                                                                                       |
| [`--start-of-week`, `--align-intervals`](../reference/compatibility.md#not-implemented)                                  | Available.                                                                                        | Not implemented. Weeks start on Sunday.                                                           |
| [Interval under `-V` or `-X`](../reference/compatibility.md#revalued-and-adjustment-rows)                                | Also prints an `<Adjustment>` row.                                                                | Leaves the `<Adjustment>` row out.                                                                |
| [`--begin` or `--end` given twice, or an end before the begin](../reference/compatibility.md#repeated-or-backward-dates) | Keeps the later one, and accepts an end on or before the begin.                                   | Refuses both.                                                                                     |
