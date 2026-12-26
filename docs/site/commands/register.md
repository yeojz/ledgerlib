# register

List every posting of a journal in journal order, each with a running total, or add up the postings by day, week, month, quarter or year.

Provided by [`register`](../plugins/register.md), [`balancing`](../plugins/balancing.md), [`prices`](../plugins/prices.md), [`accounts`](../plugins/accounts.md) and [`journal-references`](../plugins/journal-references.md).

## Usage

```sh
ledgerlib register <file> [pattern...] [@pattern...]
ledgerlib register <file> pattern and @pattern
ledgerlib register <file> \( pattern... \) and \( @pattern... \)
ledgerlib register [-b DATE] [-e DATE] [-p PERIOD] [-D | -W | -M | --quarterly | -Y] [--depth N] [-S KEYS] <file>
ledgerlib register [-V | -X COMMODITY] [-B] [--now DATE] -j name=path [-j name=path...] [pattern...]
```

### Read the report

Each row is one posting. A transaction's first row starts with its date and payee, and later rows leave them blank. The last column is the running total, which ends at `0` for a plain report.

The report is printed 1,000 rows at a time, each as soon as it is worked out, so a register of millions of postings prints with the memory of the journal and one stretch of rows, and is never held as one piece of text. What it prints is the same however it is split. The journal is read once for the command, so changing the file while the register prints changes nothing printed. See [A large journal runs out of memory](index.md#a-large-journal-runs-out-of-memory).

```text
2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```

::: details Full journal: `home.journal`
```text
2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-03 Move to savings
    Assets:Bank:Savings        200.00 USD
    Assets:Bank:Checking

2024-01-04 Move back
    Assets:Bank:Checking       200.00 USD
    Assets:Bank:Savings

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking

2024-01-09 Landlord
    Expenses:Housing:Rent      300.00 USD
    Assets:Bank:Checking
```
:::

```sh
ledgerlib register home.journal
```

```text
2024-01-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-01-03 Move to savings      Assets:Bank:Savings      200.00 USD   200.00 USD
                                Assets:Bank:Checking    -200.00 USD            0
2024-01-04 Move back            Assets:Bank:Checking     200.00 USD   200.00 USD
                                Assets:Bank:Savings     -200.00 USD            0
2024-01-05 Grocery store        Expenses:Groceries        20.00 USD    20.00 USD
                                Assets:Bank:Checking     -20.00 USD            0
2024-01-09 Landlord             Expenses:Housing:Rent    300.00 USD   300.00 USD
                                Assets:Bank:Checking    -300.00 USD            0
```

### Layout

The report is laid out for 80 columns. Dates always print as `YYYY-MM-DD`, and a transaction with no payee shows `<Unspecified payee>`.

| Column  | Width | Behaviour                                                                            |
| ------- | ----- | ------------------------------------------------------------------------------------ |
| Date    | 10    | `YYYY-MM-DD`.                                                                        |
| Payee   | 20    | A longer payee is cut and ends in `..`.                                              |
| Account | 22    | A longer account name has its segments shortened until it fits.                      |
| Amount  | 12    | Right-aligned.                                                                       |
| Total   | 12    | Right-aligned. Further commodities of the total follow on lines ending at column 80. |

An amount or total wider than its column is printed in full and pushes the rest of the line to the right. The name in the journal is unchanged, and patterns match the full name.

```text
2024-01-06 Neighbourhood bakery and delicatessen
    Expenses:Food:Dining-Out    15.00 USD
    Assets:Bank:Checking
```

::: details Full journal: `long.journal`
```text
2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-06 Neighbourhood bakery and delicatessen
    Expenses:Food:Dining-Out    15.00 USD
    Assets:Bank:Checking

2024-01-07 Grocery store
    Expenses:Groceries:Fresh:Vegetables:Organic    25.00 USD
    Assets:Bank:Checking

2024-01-08
    Expenses:Groceries           5.00 USD
    Assets:Bank:Checking
```
:::

```sh
ledgerlib register long.journal
```

```text
2024-01-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-01-06 Neighbourhood bake.. Expens:Food:Dining-Out    15.00 USD    15.00 USD
                                Assets:Bank:Checking     -15.00 USD            0
2024-01-07 Grocery store        Ex:Gr:Fr:Veget:Organic    25.00 USD    25.00 USD
                                Assets:Bank:Checking     -25.00 USD            0
2024-01-08 <Unspecified payee>  Expenses:Groceries         5.00 USD     5.00 USD
                                Assets:Bank:Checking      -5.00 USD            0
```

### Filter by account

Words after the file are account patterns. A pattern is a regular expression, matched anywhere in the full account name without regard to case. A posting is shown when any pattern matches, and the running total counts only the rows shown.

```sh
ledgerlib register long.journal groceries checking
```

```text
2024-01-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
2024-01-06 Neighbourhood bake.. Assets:Bank:Checking     -15.00 USD   985.00 USD
2024-01-07 Grocery store        Ex:Gr:Fr:Veget:Organic    25.00 USD 1,010.00 USD
                                Assets:Bank:Checking     -25.00 USD   985.00 USD
2024-01-08 <Unspecified payee>  Expenses:Groceries         5.00 USD   990.00 USD
                                Assets:Bank:Checking      -5.00 USD   985.00 USD
```

A pattern that starts with `-` would be read as an option, so put `--` before it.

```sh
ledgerlib register long.journal -- -out
```

```text
2024-01-06 Neighbourhood bake.. Expens:Food:Dining-Out    15.00 USD    15.00 USD
```

A word starting with `@` is a payee pattern instead, described below. The words `not`, `or`, `payee`, `desc`, `code`, `note`, `tag`, `meta`, `expr`, `show`, `only`, `bold`, `for`, `since` and `until` (in any letter case) are refused, as are `(`, `)` and `&` anywhere in a pattern and `% = # / ! |` at its start. The word `and` is read only in the form `account patterns and payee patterns`.

### Dates and intervals

`-b` and `-e` set the begin and end dates of the period, `-p` takes a period expression, and an interval groups the rows by day, week, month, quarter or year. The running total starts again at the begin date. The examples use `year.journal`.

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

```sh
ledgerlib register -b 2024-02-01 -e 2024-03-01 year.journal
```

```text
2024-02-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
                                Income:Salary          -1,000.00 USD            0
2024-02-10 Example Grocer       Expenses:Groceries        55.00 USD    55.00 USD
                                Assets:Bank:Checking     -55.00 USD            0
```

An interval prints one row per interval and account, labelled with the first and last day of the interval, and the running total carries on from one interval to the next.

```sh
ledgerlib register -M year.journal Groceries Dining
```

```text
2024-01-01 - 2024-01-31         Expenses:Dining           12.00 USD    12.00 USD
                                Expenses:Groceries        40.00 USD    52.00 USD
2024-02-01 - 2024-02-29         Expenses:Groceries        55.00 USD   107.00 USD
2024-03-01 - 2024-03-31         Expenses:Groceries        30.00 USD   137.00 USD
```

The flags are `-D`, `-W` (weeks start on Sunday), `-M`, `--quarterly` and `-Y`, or the words `daily`, `weekly`, `monthly`, `quarterly` and `yearly` inside `-p`. An interval with nothing to show is skipped, and an account whose sum is zero is hidden. Under `-V` and `-X` an interval is valued at the start of its last day, and ledger's `<Adjustment>` row is left out. Dates, period expressions and intervals are on [Periods](../features/periods.md).

### Depth

`--depth N` shows each posting under its account name cut to `N` segments, and merges one transaction's postings to the same folded account into one row. A merged amount in several commodities prints one commodity per line, and a sum of zero is hidden. Rows keep the order in which each folded account first appears in the journal, an `account` declaration counting where it stands; `-S account` puts them in account-name order. `N` is 1 or more.

```sh
ledgerlib register --depth 2 -p 2024-03 year.journal
```

```text
2024-03-04 Example Grocer       Assets:Bank              -30.00 USD   -30.00 USD
                                Expenses:Groceries        30.00 USD            0
2024-03-15 Example Landlord     Assets:Bank             -400.00 USD  -400.00 USD
                                Expenses:Rent            400.00 USD            0
```

### Sort

`-S` (`--sort`) takes a comma list of `date`, `amount`, `payee` or `account`, with `-` before a key for descending order. Rows that tie keep their journal order. The rows are sorted before the running total is added, so the total follows the new order. With an interval the keys are `amount` and `account`. Amounts compare by commodity first, then by quantity. `total` is refused, as are keys and value expressions not listed here.

```sh
ledgerlib register -S -amount -p 2024-01 year.journal Expenses
```

```text
2024-01-05 Example Grocer       Expenses:Groceries        40.00 USD    40.00 USD
2024-01-19 Example Cafe         Expenses:Dining           12.00 USD    52.00 USD
```

### Filter by payee

A word that starts with `@` is a payee pattern. It is a regular expression searched in the payee of each transaction, read with the same rules as an account pattern except that a `|` is refused, and a transaction that matches is shown with every one of its postings. To narrow by account as well, join the account patterns to the payee patterns with a single `and`, bracketing either side when it holds several. The examples use `trip.journal`.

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

```sh
ledgerlib register trip.journal @Cafe
```

```text
2024-01-03 Example Cafe         Expenses:Dining            8.00 USD     8.00 USD
                                Assets:Bank:Checking      -8.00 USD            0
2024-01-04 Example Cafe         Expenses:Dining            6.00 EUR     6.00 EUR
                                Assets:Bank:Travel        -6.00 EUR            0
2024-02-06 Example Cafe         Expenses:Dining            9.00 USD     9.00 USD
                                Assets:Bank:Checking      -9.00 USD            0
```

```sh
ledgerlib register trip.journal Expenses and @Grocer
```

```text
2024-01-05 Example Grocer       Expenses:Groceries        25.00 USD    25.00 USD
                                Expenses:Household        10.00 USD    35.00 USD
2024-02-07 Example Grocer       Expenses:Groceries        30.00 USD    65.00 USD
```

Ledger's `and` joins only the two patterns beside it, so several patterns on one side go inside brackets, as a pattern group, read as any one of them matching. Put a `\` before each bracket so the shell passes it on:

```sh
ledgerlib register -b 2024-02 trip.journal Expenses and \(@Cafe @Grocer\)
```

```text
2024-02-06 Example Cafe         Expenses:Dining            9.00 USD     9.00 USD
2024-02-07 Example Grocer       Expenses:Groceries        30.00 USD    39.00 USD
```

Several patterns on one side without brackets are refused. Side by side, as in `Expenses @Grocer`, the two kinds of pattern are refused: ledger 3.4.1 reads that as either one matching, although its manual describes it as narrowing. Write `and` to narrow. More on patterns is on [Filters and sorting](../features/filters.md).

### Read the rows

With `--json` the reply carries `rows` beside `output`. Without an interval each row is a posting row: the date, payee and uuid of its transaction (`null` when it has none), the account, the amounts and the running total, each a list of commodity and a plain decimal quantity with a full stop and no group marks. The uuid is also `null` when the config turns off the `uuid` plugin, which the register reads only when it is loaded. Each quantity carries the value exactly: in full when its decimals end, however many places that takes, and never with fewer places than the text shows. A value whose decimals never end, such as a value under `-V` or `-X` converted through a price of 3, is rounded half away from zero at the decimals cap, 5 places unless the config file sets another with `#ledgerlib config decimals-max <n>`, and carries its exact value beside it as `fraction`, a `numerator` and a `denominator` in lowest terms; a `fraction` is there only when the decimal was rounded. An amount written with more places than the commodity's format line shows keeps them in its row, as the fee in `fees.journal` does below. Whether a line appears is still decided by what the text shows, so a row may hold a value the text shows as zero.

`fees.journal` declares USD with a format line of two places and charges a fee written to three:

```text
commodity USD
    format USD 1,000.00

account Assets:Bank:Checking
account Equity:Opening
account Expenses:Fees

2024-01-02 Opening balance
    Assets:Bank:Checking          USD 100.00
    Equity:Opening

2024-01-03 Card fee
    Expenses:Fees                 USD 1.005
    Assets:Bank:Checking
```

```sh
ledgerlib register --json fees.journal Fees
```

```text
{
  "ok": true,
  "command": "register",
  "output": "2024-01-03 Card fee             Expenses:Fees              USD 1.01     USD 1.01\n",
  "rows": [
    {
      "kind": "posting",
      "date": "2024-01-03",
      "payee": "Card fee",
      "uuid": null,
      "account": "Expenses:Fees",
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "1.005"
        }
      ],
      "total": [
        {
          "commodity": "USD",
          "quantity": "1.005"
        }
      ]
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "fees",
      "address": "fees.journal",
      "version": "8c0e566966d76d6e7275060b2e76b30e"
    }
  ]
}
```

The text shows the fee rounded to the format line's two places, `USD 1.01`; the row holds `1.005`, as written. Without the format line, USD takes the places its amounts are written with, so the text would show `USD 1.005` too.

```sh
ledgerlib register --json -p 2024-02-02 year.journal Salary
```

```text
{
  "ok": true,
  "command": "register",
  "output": "2024-02-02 Employer             Income:Salary          -1,000.00 USD -1,000.00 USD\n",
  "rows": [
    {
      "kind": "posting",
      "date": "2024-02-02",
      "payee": "Employer",
      "uuid": null,
      "account": "Income:Salary",
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "-1000.00"
        }
      ],
      "total": [
        {
          "commodity": "USD",
          "quantity": "-1000.00"
        }
      ]
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "year",
      "address": "year.journal",
      "version": "fa577b00dfb61c9e6d509517fdcfd541"
    }
  ]
}
```

With an interval each row is a period row instead, with `kind` set to `"period"`, a `begin` date and an `end` date, which is the day after the interval's last day, in place of the date, payee and uuid.

### Value and cost

Each row is valued at the start of its transaction's date, and its running total at that same date, so the value of an account can rise and fall down the report. A row whose valued amount rounds to nothing is left out. A cost records a price on the day of its transaction, so these exchanges price the euro at 1.05 USD and then 1.15 USD.

```text
2024-02-01 Currency desk
    Assets:Bank:Travel           500.00 EUR @ 1.15 USD
    Assets:Bank:Checking
```

::: details Full journal: `exchange.journal`
```text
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
ledgerlib register -V --now 2024-02-10 exchange.journal
```

```text
2024-01-02 Employer             Assets:Bank:Checking   2,000.00 USD 2,000.00 USD
                                Income:Salary          -2,000.00 USD            0
2024-01-03 Currency desk        Assets:Bank:Travel     1,050.00 USD 1,050.00 USD
                                Assets:Bank:Checking   -1,050.00 USD            0
2024-02-01 Currency desk        Assets:Bank:Travel       575.00 USD   675.00 USD
                                Assets:Bank:Checking    -575.00 USD   100.00 USD
```

On 2024-02-01 the 500.00 EUR bought that day are worth 575.00 USD, and the running total of 1,500.00 EUR and -1,050.00 USD is worth 675.00 USD. With `-B` each row shows its weight, in the commodity the costs are written in. See [Valuation](../features/valuation.md).

## Options

`register` takes `-j`, `-V`, `-X`, `-B`, `--now`, `-b`, `-e`, `-p`, `-D`, `-W`, `-M`, `--quarterly`, `-Y`, `--depth`, `-S`, `--config`, `--json`, `-h` and `--`; see [Commands](index.md). Differences here:

| Option                                | On `register`                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--now`                               | Accepted, but each row is valued at its own date, so it does not move the rows.                                  |
| `-b`, `--begin DATE`                  | Read postings on or after the date. The running total starts again there. See [Periods](../features/periods.md). |
| `-e`, `--end DATE`                    | Read postings before the date.                                                                                   |
| `-p`, `--period PERIOD`               | Read the postings of a period, with or without an interval. `-b` and `-e` replace its dates.                     |
| `-D`, `-W`, `-M`, `--quarterly`, `-Y` | Group by day, week (from Sunday), month, quarter or year. Give one interval only.                                |
| `--depth N`                           | Show accounts to `N` levels, merging deeper ones into their ancestor. `N` is 1 or more.                          |
| `-S`, `--sort KEYS`                   | Comma list of `date`, `amount`, `payee` or `account`, `-` before a key for descending.                           |
| `pattern`                             | Any number of account patterns, as described above.                                                              |
| `@PATTERN`                            | A payee pattern. Join it to account patterns with `and`.                                                         |

## Troubleshooting

| Message                                                                        | What to do                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ledger reads "@" in @Cafe@Rail as starting another query term...`             | Write `.` in place of the symbol, as the message shows: `@Cafe.Rail`, or give each payee as its own word: `@Cafe @Rail`.                                                                                                                                  |
| `"payee" is read as a query word or symbol, ...`                               | Write `@PATTERN` for a payee. `payee`, `or`, `not` and the other query words are not read.                                                                                                                                                                |
| `Ledger reads Expenses @Grocer as postings to Expenses or paid to Grocer. ...` | Write `Expenses and @Grocer` to narrow.                                                                                                                                                                                                                   |
| `"and" can be given only once, ...`                                            | Keep one `and`, between the account patterns and the payee patterns.                                                                                                                                                                                      |
| `A payee pattern is empty. ...`                                                | Type part of a payee after the `@`.                                                                                                                                                                                                                       |
| `"[" is not a valid account pattern. ...`                                      | Check the brackets, or escape them with a backslash. An empty pattern is refused too.                                                                                                                                                                     |
| `Unknown option "-out". ...`                                                   | Put `--` before a pattern that starts with `-`.                                                                                                                                                                                                           |
| `"last" in a period cannot be read. ...`                                       | Write dates in full. See [Periods](../features/periods.md) for the forms and the other messages.                                                                                                                                                          |
| `The report starts on 2024-01-15, which does not begin a month. ...`           | With an interval, begin and end on the first day of a day, week (Sunday), month, quarter or year.                                                                                                                                                         |
| `"--depth" needs a whole number of 1 or more after it, ...`                    | Pass 1 or more.                                                                                                                                                                                                                                           |
| `"total" is not a sort key of the register. ...`                               | Use `date`, `amount`, `payee` or `account`; with an interval, `amount` or `account`.                                                                                                                                                                      |
| An overly complex pattern, such as `a+a+a+a+a+$`, makes the command hang       | Terminate the command, then simplify the pattern.                                                                                                                                                                                                         |
| Nothing is printed, status 0                                                   | No account name or payee matches (case is ignored), no posting is in the period, or `-V` or `-X` valued every row to nothing.                                                                                                                             |
| Amounts are in the wrong commodity, or not converted                           | See [Valuation](../features/valuation.md) for what stays unvalued.                                                                                                                                                                                        |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)           | Add the price journal the first journal names with `-j`.                                                                                                                                                                                                  |
| `FATAL ERROR: ... JavaScript heap out of memory`, status 134                   | The journal needs more memory than Node allows by default. Raise it for the run, such as `NODE_OPTIONS=--max-old-space-size=6144 ledgerlib register book.journal`; see [A large journal runs out of memory](index.md#a-large-journal-runs-out-of-memory). |
| `The register report is too long to print: ...`, status 1                      | 1,000 rows are longer than one piece of text can hold, which takes a running total of thousands of commodities on every row. Print fewer commodities with an account pattern, a payee or a period. The rows before it are printed.                        |

The usage errors common to every command are on [Commands](index.md).

## Differences from ledger

| Case                                                                                     | ledger                                                                                                                           | ledgerlib                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Dates](../reference/compatibility.md#register-dates)                                    | Prints them as `%y-%b-%d` by default, such as `24-Jan-05`.                                                                       | Always prints `YYYY-MM-DD`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [A posting's own date or payee](../reference/compatibility.md#posting-date-and-payee)    | Selects a posting by its own date in brackets or `Payee:` tag.                                                                   | Selects by the transaction's date and payee only.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [Account patterns](../reference/compatibility.md#pattern-syntax)                         | Folds case for ASCII letters only, and reads ledger's own regular expression syntax.                                             | Folds case for all letters, and reads JavaScript regular expression syntax. Syntax JavaScript does not share with ledger is not translated.                                                                                                                                                                                                                                                                                                                                                          |
| [Patterns that are slow to match](../reference/compatibility.md#slow-patterns)           | Stops and reports that the pattern is too complex.                                                                               | Keeps matching, so a pattern built to be slow, such as `a+a+a+a+a+$` against a long run of one letter, can run for seconds or longer.                                                                                                                                                                                                                                                                                                                                                                |
| [`\|` in a pattern](../reference/compatibility.md#vertical-bar)                          | Reads it as or between query terms, binding more loosely than `and`; after it, a term without `@` is an account pattern.         | Reads it so in account patterns alone or in brackets; refuses it in a payee pattern, and beside `and` outside brackets.                                                                                                                                                                                                                                                                                                                                                                              |
| [`@ ! = % # /` inside a pattern](../reference/compatibility.md#symbols-inside-a-pattern) | Starts another query term at the symbol, even escaped: `@Cafe@Rail` is paid to Cafe or to Rail, `Food=x` drops every later word. | Refuses the pattern; write `.` for the symbol. In an account pattern, reads the `:@:` marker of a resolved posting as part of the name; refuses it in a payee pattern.                                                                                                                                                                                                                                                                                                                               |
| [Query language](../reference/compatibility.md#query-language)                           | Words such as `not`, `payee` and `expr`, and symbols such as `@` and `=` build queries.                                          | Reads `@PATTERN` as a payee pattern and one `and` between account patterns and payee patterns, with several on one side in brackets; ledger's `and` joins only the two patterns beside it, so several on one side without brackets are refused, and brackets are read only around one side of `and`. Refuses `Food @Rail`, which ledger 3.4.1 reads as either one matching although its manual says narrowing; write `Food and @Rail`. Refuses `payee`, `or`, `not` and the other words and symbols. |
| [`--empty`](../reference/compatibility.md#not-implemented)                               | Available.                                                                                                                       | Not implemented. Rows with a zero amount stay hidden.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| [`--sort`](../reference/compatibility.md#sort-keys)                                      | Takes any value expression.                                                                                                      | Takes the keys `date`, `amount`, `payee` and `account` (with an interval, `amount` and `account`). Other keys and value expressions are refused.                                                                                                                                                                                                                                                                                                                                                     |
| [`--flat`](../reference/compatibility.md#flat-on-register)                               | Accepts it and prints the same as without it.                                                                                    | Refuses it; only `balance` takes `--flat`.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [`--depth 0` or below](../reference/compatibility.md#depth-zero)                         | Prints nothing.                                                                                                                  | Refuses it; `N` is 1 or more.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [Relative dates, other intervals](../reference/compatibility.md#relative-dates)          | Reads `last month`, `feb`, `biweekly` and `every 2 weeks`.                                                                       | Refuses them. See [Periods](../features/periods.md) for this and the other differences in dates and intervals.                                                                                                                                                                                                                                                                                                                                                                                       |
| [`--start-of-week`, `--align-intervals`](../reference/compatibility.md#not-implemented)  | Available.                                                                                                                       | Not implemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [Long account names](../reference/compatibility.md#account-cut-in-a-register-row)        | Shortens them to fit the column.                                                                                                 | Shortens them too. For names of three or more segments, how ledger splits the cut between segments was not determined, so ledgerlib may cut differently. This is a known gap.                                                                                                                                                                                                                                                                                                                        |
| [Valuation rows](../reference/compatibility.md#revalued-and-adjustment-rows)             | Adds `<Revalued>` rows at each price date and at `--now`, and an `<Adjustment>` row when rounding disagrees.                     | Prints none of them, with or without an interval.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
