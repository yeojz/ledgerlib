# Periodic transactions

Write down what you expect to spend or earn each month, or each year, beside what you actually did. A line that starts with `~` is a periodic transaction: a plan, which the [budget](../commands/budget.md) report sets beside what you spent and every other report leaves out.

| Plugin                                     | What it does with a periodic transaction                                   |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| [`budget`](../plugins/budget.md)           | Checks its period, and that its postings carry only amounts                |
| [`balancing`](../plugins/balancing.md)     | Checks that its postings add up to zero, as for a transaction              |
| [`commodities`](../plugins/commodities.md) | Counts its amounts when it works out how each commodity prints             |
| [`accounts`](../plugins/accounts.md)       | Checks its accounts are declared, when `accounts/undeclared-account` is on |
| [`format`](../plugins/format.md)           | Lays out its postings as a transaction's                                   |

## Features

### Writing one

A periodic transaction starts with `~` and a period, in place of a date and payee, and its postings follow as in a transaction. One posting may leave out its amount, which takes up the difference.

Full journal: `budget.journal`

```text
; An invented household budget
~ monthly
    Expenses:Food                 400.00 SGD
    Expenses:Rent               1,500.00 SGD
    Assets:Bank:Checking

~ yearly
    Expenses:Insurance            600.00 SGD
    Assets:Bank:Checking

2024-01-05 * Example Grocer
    Expenses:Food                  85.50 SGD
    Assets:Bank:Checking

2024-01-31 Example Landlord
    Expenses:Rent               1,500.00 SGD
    Assets:Bank:Checking
```

The blank after `~` is optional, so `~monthly` reads the same. Comment lines and tags may follow the header or a posting, as in a transaction.

### The period

The period is everything after the `~` on its line. It needs an interval, `daily`, `weekly`, `monthly`, `quarterly` or `yearly`, and may limit it with `from`, `since`, `to`, `until` or `in` and a date written as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`:

```text
~ monthly from 2024-03
~ quarterly in 2024
~ weekly from 2024-01-01 to 2024-07-01
```

Words are read in any case, so `~ Monthly In 2024` reads too. Nothing else may follow the period on its line, not even a note: a note goes on the line below.

### Left out of every report

The balance, the register and every report but budget read only transactions, so the plan changes no total. `budget.journal` gives the same balance as it would without its first two entries:

```sh
ledgerlib balance budget.journal
```

```text
       -1,585.50 SGD  Assets:Bank:Checking
        1,585.50 SGD  Expenses
           85.50 SGD    Food
        1,500.00 SGD    Rent
--------------------
                   0
```

`Expenses:Insurance` appears only in the plan, so it has no row. To compare the plan with the spending, run [budget](../commands/budget.md), whose differences from ledger are listed on its page. The transactions listing does not list a periodic transaction, `ledgerlib uuid` gives it no uuid, and a write that names a uuid never finds one.

A periodic transaction's amounts still count toward how a commodity prints, as any posting amount does: a plan written as `400.000 SGD` makes the balance print three decimals.

## Troubleshooting

Each error below stops the command, prints the file, line and column, and exits with status 1. A config file can lower each `budget` rule to a warning, or turn it off, for a journal you also read with ledger.

| Message                                                           | What to do                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`budget/unread-period`](../reference/diagnostics.md#budget)      | Write the period as above, with days that exist and years from 1400 to 9998, or an end in 9999 beside a begin there, and move a note to the line below the header. The message says whether ledger refuses the period, fails to budget it, or reads it in a way its manual does not describe, or whether ledgerlib refuses one that ledger may budget.                         |
| [`budget/unsupported-period`](../reference/diagnostics.md#budget) | Write an interval of one unit first, then dates in full with two-digit months and days, such as `~ monthly from 2024-10-01`. A config can lower this rule to a warning, never off, since ledger budgets the period and ledgerlib does not: it reports only a period made wholly of forms ledger reads and budgets, so a note after `biweekly` is still `budget/unread-period`. |
| [`budget/no-interval`](../reference/diagnostics.md#budget)        | Start the period with an interval, such as `~ monthly in 2024`.                                                                                                                                                                                                                                                                                                                |
| [`budget/annotated-posting`](../reference/diagnostics.md#budget)  | Write the budgeted amount alone, without a cost or lot annotation.                                                                                                                                                                                                                                                                                                             |
| [`budget/empty-posting`](../reference/diagnostics.md#budget)      | Write the budgeted amount, or add the posting it balances against, such as `Assets:Bank:Checking`.                                                                                                                                                                                                                                                                             |
| [`balancing/unbalanced`](../reference/diagnostics.md#balancing)   | Change an amount, or leave one posting without an amount so it takes up the difference.                                                                                                                                                                                                                                                                                        |

A note after the period is read as part of it.

Full journal: `note.journal`

```text
~ monthly  ; groceries and rent
    Expenses:Food                 400.00 SGD
    Assets:Bank:Checking
```

```sh
ledgerlib balance note.journal
```

```text
note.journal:1:3: error: The period "monthly  ; groceries and rent" cannot be read at ";": ledger refuses it. Write an interval such as monthly, alone or followed by from, since, to, until or in and a date written as YYYY-MM-DD, YYYY-MM or YYYY; nothing may follow the period on its line, a note included. [budget/unread-period]
```

A period ledger reads and ledgerlib does not, such as `biweekly`.

Full journal: `biweekly.journal`

```text
~ biweekly
    Expenses:Food                 200.00 SGD
    Assets:Bank:Checking

2024-01-05 * Example Grocer
    Expenses:Food                  85.50 SGD
    Assets:Bank:Checking
```

```sh
ledgerlib balance biweekly.journal
```

```text
biweekly.journal:1:3: error: The period "biweekly" uses "biweekly", which ledger reads and ledgerlib does not. Write an interval such as monthly, alone or followed by from, since, to, until or in and a date written as YYYY-MM-DD, YYYY-MM or YYYY. [budget/unsupported-period]
```

A plan whose postings do not add up.

Full journal: `unbalanced.journal`

```text
~ monthly
    Expenses:Food                 400.00 SGD
    Assets:Bank:Checking         -350.00 SGD
```

```sh
ledgerlib balance unbalanced.journal
```

```text
unbalanced.journal:1:1: error: The postings do not add up to zero; they are off by 50.00 SGD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]
```

## Differences from ledger

| Case                                                                                                                                                                                                                                                                                                                                                                                                                 | ledger                                                                                                                                                                                                                                                           | ledgerlib                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [`biweekly`, `bimonthly`, `every` with a unit, a month or weekday name, a date relative to today, a date without its year or with unpadded, dotted or mixed separators, a second interval or one after the dates, `in` beside another bound, or an end before the begin, with nothing else in the period](../reference/compatibility.md#periodic-period-forms)                                                       | Reads and budgets them, relative dates against today's date.                                                                                                                                                                                                     | Refuses them, with `budget/unsupported-period`.                    |
| [A year from 32 to 1399 or from 10000 to 65535, `every 0` and a unit, a yearly interval whose second year ends after 9999, or an interval of weeks that begins less than one interval after 1400-01-01, such as `~ monthly in 1300`, `~ every 0 months`, `~ yearly from 9998-06-15` or `~ weekly from 1400-01-01`](../reference/compatibility.md#periodic-period-forms)                                              | Reads the journal, then fails or never finishes its budget report on it.                                                                                                                                                                                         | Refuses it, with `budget/unread-period`.                           |
| [A number from 1 to 31 alone, or a begin in 9999 with no end in 9999, such as `~ monthly in 24`, `~ monthly in 9999` or `~ daily from 9999-12-31`](../reference/compatibility.md#periodic-period-forms)                                                                                                                                                                                                              | Reads a number from 1 to 31 as a day of the month. Budgets some, such as `~ monthly in 24` and `~ daily from 9999-12-31`, and fails its budget report on others, such as `~ monthly in 9999`.                                                                    | Refuses them all, with `budget/unread-period`.                     |
| [An interval or a date shift of more than 100 years, a begin from which two intervals pass 9999, an interval of weeks that begins within two intervals of 1400, or a begin ledgerlib cannot date beside a year near either end, such as `~ every 101 years`, `~ monthly from 101 years ago`, `~ every 13 months from 9998-06-01` or `~ weekly from 1400-01-14`](../reference/compatibility.md#periodic-period-forms) | Budgets some, such as `~ every 3000 years`, `~ every 13 months from 9998-06-01` and `~ weekly from 1400-01-14`, fails its budget report on others, such as `~ every 4000 years` and `~ weekly from 1400-01-12`, and refuses a shifted date outside 1400 to 9999. | Refuses them all, with `budget/unread-period`.                     |
| [A word after a number, a month name or this, next or last, and other arrangements the manual does not describe, such as `~ monthly from 2024 foo` or `~ monthly 2024 2025`](../reference/compatibility.md#periodic-period-forms)                                                                                                                                                                                    | Reads some, passing over the word, and refuses others.                                                                                                                                                                                                           | Refuses them, with `budget/unread-period`.                         |
| [`2/29`, a date without its year](../reference/compatibility.md#periodic-period-forms)                                                                                                                                                                                                                                                                                                                               | Reads it in the current year, so only in a leap year.                                                                                                                                                                                                            | Refuses it, with `budget/unread-period`.                           |
| [A daily period, or one of a few days, that begins near 1400, such as `~ daily since 1401` or `~ every 3 days since 1400 December`](../reference/compatibility.md#periodic-period-forms)                                                                                                                                                                                                                             | Budgets it over a range in those years, and runs for over two minutes on a budget over 2024.                                                                                                                                                                     | Reads it, or refuses it with `budget/unsupported-period`.          |
| [A period with no interval, such as `~ 2024-02`, `~ from 2024-02 to 2024-04` or `~` alone](../reference/compatibility.md#periodic-without-interval)                                                                                                                                                                                                                                                                  | Reads the journal, then fails its budget report on it.                                                                                                                                                                                                           | Refuses it, with `budget/no-interval`.                             |
| [A period with no interval whose begin is still to come, such as `~ 2027`, `~ from 2027`, `~ 9998-06-15`, `~ next year`, `~ 12/31` or `~ 2 weeks hence`](../reference/compatibility.md#periodic-without-interval)                                                                                                                                                                                                    | Budgets it.                                                                                                                                                                                                                                                      | Refuses it, with `budget/no-interval`.                             |
| [A cost or lot annotation on a periodic posting](../reference/compatibility.md#periodic-annotated-posting)                                                                                                                                                                                                                                                                                                           | Reads it, budgets the amount, then fails a budget report that mixes the commodities.                                                                                                                                                                             | Refuses it, with `budget/annotated-posting`.                       |
| [Amounts off in two commodities, one each way, such as `10 ACME` and `-200 USD`](../reference/compatibility.md#periodic-two-commodities)                                                                                                                                                                                                                                                                             | Reads it, and records no cost or price from it.                                                                                                                                                                                                                  | Refuses it, with `balancing/unbalanced`, which a config may lower. |
| [A posting without an amount, when the other amounts add up to zero and one is a zero amount in a second commodity](../reference/compatibility.md#periodic-unfillable-posting)                                                                                                                                                                                                                                       | Reads it, then fails a budget report on the journal.                                                                                                                                                                                                             | Refuses it, with `balancing/unfillable`, as in a transaction.      |
