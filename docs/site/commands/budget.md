# budget

Set what each account actually took beside what you planned for it, from the [periodic transactions](../features/periodic-transactions.md) in a journal, with the difference and the actual as a percent of the plan.

| Plugin                                                   | What it does for the report                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`budget`](../plugins/budget.md)                         | Reads each periodic transaction's period and amounts, and builds the report              |
| [`balancing`](../plugins/balancing.md)                   | Fills in the amount a posting leaves out, in a transaction and in a periodic transaction |
| [`accounts`](../plugins/accounts.md)                     | Reads the account names the report rolls up into a tree                                  |
| [`commodities`](../plugins/commodities.md)               | Decides how each amount prints                                                           |
| [`journal-references`](../plugins/journal-references.md) | When loaded, shows a journal posting under its `Local:@:Remote` name                     |

## Usage

```sh
ledgerlib budget <file> [pattern...]
ledgerlib budget [-b DATE] [-e DATE] [-p PERIOD] [--now DATE] <file> [pattern...]
ledgerlib budget [-D | -W | -M | --quarterly | -Y] [--depth N | --flat] <file> [pattern...]
ledgerlib budget [--add-budget | --unbudgeted] -j name=path [-j name=path...] [pattern...]
```

### Read the report

Each line is an account: what it actually took, its budget, the difference, the actual less the budget, and the actual as a percent of the budget. The accounts are indented two spaces per level, as in [balance](balance.md), and the total follows the dashes.

```text
~ monthly
    Expenses:Food                    $400.00
    Expenses:Rent                  $1,000.00
    Assets:Bank:Checking

~ yearly
    Expenses:Travel                $1,200.00
    Assets:Bank:Checking
```

::: details Full journal: `household.journal`
```text
~ monthly
    Expenses:Food                    $400.00
    Expenses:Rent                  $1,000.00
    Assets:Bank:Checking

~ yearly
    Expenses:Travel                $1,200.00
    Assets:Bank:Checking

2024-01-05 Example Grocer
    Expenses:Food:Groceries          $350.00
    Assets:Bank:Checking

2024-01-10 Example Landlord
    Expenses:Rent                  $1,000.00
    Assets:Bank:Checking

2024-02-03 Example Grocer
    Expenses:Food:Groceries          $450.00
    Assets:Bank:Checking

2024-02-10 Example Landlord
    Expenses:Rent                  $1,000.00
    Assets:Bank:Checking

2024-02-20 Example Cinema
    Expenses:Fun                      $30.00
    Assets:Bank:Checking

2024-03-02 Example Airline
    Expenses:Travel                  $300.00
    Assets:Bank:Checking
```
:::

```sh
ledgerlib budget household.journal
```

```text
  $-3,130.00   $-5,400.00    $2,270.00   58%  Assets:Bank:Checking
   $3,100.00    $5,400.00   $-2,300.00   57%  Expenses
     $800.00    $1,200.00     $-400.00   67%    Food
   $2,000.00    $3,000.00   $-1,000.00   67%    Rent
     $300.00    $1,200.00     $-900.00   25%    Travel
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

| Case                                         | Shown                                                                                                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No period given                              | The journal's first to last transaction, each budget counted over its own whole intervals: three months of food and rent, and the year's travel                              |
| A posting to an account below a budgeted one | Counted against the nearest budgeted account at or above it: the groceries count against `Food`                                                                              |
| An account no budget names                   | Left out of the lines, so the total shows what they took: `Expenses:Fun`'s $30.00                                                                                            |
| The percent                                  | The actual as a percent of the budget, rounded to a whole number, halves to the even one; blank where there is no budget to divide by, or the actual is in another commodity |
| The balancing account                        | `Assets:Bank:Checking` is named by the budgets too, so it has a line of its own                                                                                              |

### Choose a period

`-p` reads a [period](../features/periods.md), and the report covers exactly that period, budgeting every interval in it whether or not a transaction falls there. `-b` and `-e` give the period's first day and the day after its last.

```sh
ledgerlib budget -p 2024-02 household.journal
```

```text
  $-1,480.00   $-1,400.00      $-80.00  106%  Assets:Bank:Checking
   $1,450.00    $1,400.00       $50.00  104%  Expenses
     $450.00      $400.00       $50.00  112%    Food
   $1,000.00    $1,000.00            0  100%    Rent
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

The yearly travel budget falls whole in its first month, January, so February shows none, and `Travel` has nothing to show there. Without a period, the report ends with the interval of the last transaction, and never at today's date: the same journal gives the same report tomorrow. `--now` runs it on to a later date, as if that day had come:

```sh
ledgerlib budget --now 2024-04-30 household.journal
```

```text
  $-3,130.00   $-6,800.00    $3,670.00   46%  Assets:Bank:Checking
   $3,100.00    $6,800.00   $-3,700.00   46%  Expenses
     $800.00    $1,600.00     $-800.00   50%    Food
   $2,000.00    $4,000.00   $-2,000.00   50%    Rent
     $300.00    $1,200.00     $-900.00   25%    Travel
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

### Narrow by account

Words after the file are case-insensitive regular expressions matched anywhere in the full account name, as in [balance](balance.md). They select the budgets and the postings alike. A report of a single line has no total.

```sh
ledgerlib budget -p 2024-02 household.journal Food
```

```text
     $450.00      $400.00       $50.00  112%  Expenses:Food
```

### A block for each month

`-D`, `-W`, `-M`, `--quarterly` and `-Y` give a block of lines for each day, week, month, quarter or year, headed by its first and last days. Each block is the report for that interval alone. With an interval, the period must begin and end on the first day of one, a Sunday for weeks.

```sh
ledgerlib budget -M -p "from 2024-01 to 2024-03" household.journal
```

```text
2024-01-01 - 2024-01-31
  $-1,350.00   $-2,600.00    $1,250.00   52%  Assets:Bank:Checking
   $1,350.00    $2,600.00   $-1,250.00   52%  Expenses
     $350.00      $400.00      $-50.00   88%    Food
   $1,000.00    $1,000.00            0  100%    Rent
           0    $1,200.00   $-1,200.00     0    Travel
------------ ------------ ------------ -----
           0            0            0

2024-02-01 - 2024-02-29
  $-1,480.00   $-1,400.00      $-80.00  106%  Assets:Bank:Checking
   $1,450.00    $1,400.00       $50.00  104%  Expenses
     $450.00      $400.00       $50.00  112%    Food
   $1,000.00    $1,000.00            0  100%    Rent
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

An account with neither an actual nor a budget in a block is left out of it, and a block with nothing to show prints its heading alone. Without a period, each budget counts only over its own whole intervals: under `-Y`, a monthly budget in a journal of January to March gives its year three months of budget.

### Accounts no budget names

`--add-budget` shows the accounts no budget names beside the budgeted ones, against a budget of 0, so the total comes to the whole of what was spent less the budget. `--unbudgeted` shows them alone.

```sh
ledgerlib budget --add-budget -p 2024-02 household.journal
```

```text
  $-1,480.00   $-1,400.00      $-80.00  106%  Assets:Bank:Checking
   $1,480.00    $1,400.00       $80.00  106%  Expenses
     $450.00      $400.00       $50.00  112%    Food
      $30.00            0       $30.00          Fun
   $1,000.00    $1,000.00            0  100%    Rent
------------ ------------ ------------ -----
           0            0            0
```

```sh
ledgerlib budget --unbudgeted household.journal
```

```text
      $30.00            0       $30.00        Expenses:Fun
```

An account below a budgeted one is never unbudgeted: it counts against its budgeted ancestor, as the groceries count against `Food`. That holds whatever the account patterns select, so a pattern that leaves out `Food`'s budget leaves out the groceries too, and only the accounts no budget names remain:

```sh
ledgerlib budget --add-budget household.journal Groceries Fun
```

```text
      $30.00            0       $30.00        Expenses:Fun
```

A journal with no periodic transaction has nothing budgeted, so `budget` alone prints nothing, and either flag shows every account against a budget of 0.

Full journal: `spending.journal`

```text
2024-01-05 Example Grocer
    Expenses:Food                    $350.00
    Assets:Bank:Checking

2024-01-10 Example Landlord
    Expenses:Rent                  $1,000.00
    Assets:Bank:Checking
```

```sh
ledgerlib budget --add-budget spending.journal
```

```text
  $-1,350.00            0   $-1,350.00        Assets:Bank:Checking
   $1,350.00            0    $1,350.00        Expenses
     $350.00            0      $350.00          Food
   $1,000.00            0    $1,000.00          Rent
------------ ------------ ------------ -----
           0            0            0
```

So does an account pattern that selects none of the budgets: `ledgerlib budget --add-budget household.journal Fun` prints the `Expenses:Fun` line above.

With no budget, the report covers the journal's own days: from its first transaction to its last, so the rows under `--json` carry `begin` 2024-01-05 and `end` 2024-01-11 here, the day after the last. A bound asked for with `-b`, `-e` or `-p` replaces its side. Once the journal has a budget, the report runs over that budget's whole intervals instead, so adding a first `~ monthly` changes the rows to 2024-01-01 and 2024-02-01. `--now` runs the report on when it is later than the last transaction, and under an interval the months after the last transaction show their heading alone, their total row empty:

```sh
ledgerlib budget --add-budget -M --now 2024-03-10 spending.journal
```

```text
2024-01-01 - 2024-01-31
  $-1,350.00            0   $-1,350.00        Assets:Bank:Checking
   $1,350.00            0    $1,350.00        Expenses
     $350.00            0      $350.00          Food
   $1,000.00            0    $1,000.00          Rent
------------ ------------ ------------ -----
           0            0            0

2024-02-01 - 2024-02-29

2024-03-01 - 2024-03-31
```

### Fold or flatten the tree

`--depth N` folds deeper accounts into their ancestor at level `N`. `--flat` lists each account with amounts of its own by its full name, its columns rolled up from the accounts beneath it.

```sh
ledgerlib budget --depth 1 -p 2024-02 household.journal
```

```text
  $-1,480.00   $-1,400.00      $-80.00  106%  Assets
   $1,450.00    $1,400.00       $50.00  104%  Expenses
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

```sh
ledgerlib budget --flat -p 2024-02 household.journal
```

```text
  $-1,480.00   $-1,400.00      $-80.00  106%  Assets:Bank:Checking
     $450.00      $400.00       $50.00  112%  Expenses:Food
   $1,000.00    $1,000.00            0  100%  Expenses:Rent
------------ ------------ ------------ -----
     $-30.00            0      $-30.00
```

### Read the rows

With `--json`, the answer holds the report's text in `output` and the same report as rows: a `budget-account` row for each account line, then a `budget-total` row for each block. A row has the block's `begin` and `end`, the day after its last day, and the `actual`, `budget` and `difference`, each a list of amounts, one per commodity. `percent` is a whole number, or `null` where the text leaves it blank. An account row also has its full `account` name and its `depth` in the printed tree. A row adds up many transactions, so it names none of them.

```sh
ledgerlib budget --json -p 2024-02 household.journal Food
```

```json
{
  "ok": true,
  "command": "budget",
  "output": "     $450.00      $400.00       $50.00  112%  Expenses:Food\n",
  "rows": [
    {
      "kind": "budget-account",
      "account": "Expenses:Food",
      "depth": 0,
      "begin": "2024-02-01",
      "end": "2024-03-01",
      "actual": [
        {
          "commodity": "$",
          "quantity": "450.00"
        }
      ],
      "budget": [
        {
          "commodity": "$",
          "quantity": "400.00"
        }
      ],
      "difference": [
        {
          "commodity": "$",
          "quantity": "50.00"
        }
      ],
      "percent": 112
    },
    {
      "kind": "budget-total",
      "begin": "2024-02-01",
      "end": "2024-03-01",
      "actual": [
        {
          "commodity": "$",
          "quantity": "450.00"
        }
      ],
      "budget": [
        {
          "commodity": "$",
          "quantity": "400.00"
        }
      ],
      "difference": [
        {
          "commodity": "$",
          "quantity": "50.00"
        }
      ],
      "percent": 112
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "household",
      "address": "household.journal",
      "version": "80151f2868db405f7db0d2d750af791d"
    }
  ]
}
```

## Options

`budget` takes `-j`, `--now`, `-b`, `-e`, `-p`, the interval flags, `--depth`, `--flat`, `--add-budget`, `--unbudgeted`, `--config`, `--json`, `-h` and `--`, and any number of account patterns; see [Commands](index.md).

| Option                                                    | Meaning                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `-b`, `--begin DATE`                                      | Start the report on the date. See [Periods](../features/periods.md).                                         |
| `-e`, `--end DATE`                                        | End the report before the date.                                                                              |
| `-p`, `--period PERIOD`                                   | Cover exactly the period. An interval in it, such as `monthly in 2024`, gives a block for each.              |
| `--now DATE`                                              | Without a period, run the report on to the interval holding the date, when it is after the last transaction. |
| `-D`, `-W`, `-M`, `--quarterly`, `-Y` and their long ones | A block for each day, week, month, quarter or year.                                                          |
| `--depth N`                                               | Show accounts to `N` levels, folding deeper ones into their ancestor. Not with `--flat`.                     |
| `--flat`                                                  | List each account with amounts of its own by its full name, its columns rolled up. Not with `--depth`.       |
| `--add-budget`                                            | Show the accounts no budget names beside the budgeted ones, against a budget of 0. Not with `--unbudgeted`.  |
| `--unbudgeted`                                            | Show only the accounts no budget names. Not with `--add-budget`.                                             |
| `--json`                                                  | Print the answer as JSON, with the report's rows. See [Answer in JSON](index.md#answer-in-json).             |

## Troubleshooting

| Message                                                                   | What to do                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The report is empty                                                       | A journal with no transaction has no period of its own. Give one with `-p`, or a date with `--now`. One with no periodic transaction, or patterns that select none of its budgets, has no budget to show: add `--add-budget` or `--unbudgeted` to see the accounts no budget names against a budget of 0. |
| A budgeted account you expected is missing                                | An account whose actual and budget are both 0 in the period is left out. A yearly budget falls in its first month, so other months show none.                                                                                                                                                             |
| `budget takes --add-budget or --unbudgeted, not both...`                  | Keep `--add-budget` to see everything against the budget, or `--unbudgeted` to see only what no budget covers.                                                                                                                                                                                            |
| `The budget report takes flat or depth, not both...`                      | Keep `--depth` for the folded tree, or `--flat` with patterns to narrow the list.                                                                                                                                                                                                                         |
| `budget compares amounts as written, so it does not take -V, -X or -B...` | Remove the valuation flag. Use [balance](balance.md) for market value or cost.                                                                                                                                                                                                                            |
| `budget prints its accounts in the order of the account tree...`          | Remove `-S`.                                                                                                                                                                                                                                                                                              |
| `budget takes no payee pattern, since a budget has no payee...`           | Remove the words written `@PATTERN`, and narrow by account pattern instead.                                                                                                                                                                                                                               |
| `The report starts on 2024-02-01, which does not begin a week...`         | With an interval, start and end the period on the first day of one: a Sunday for `-W`, the first of a quarter for `--quarterly`.                                                                                                                                                                          |
| `The budget report could give up to ... rows...`                          | The report would be too long to build. Ask for fewer rows with account patterns, a shorter period, or a longer interval such as `-M` in place of `-D`.                                                                                                                                                    |
| [`budget/empty-posting`](../reference/diagnostics.md#budget)              | Write the budgeted amount, or add the posting it balances against. See [Periodic transactions](../features/periodic-transactions.md) for the other `budget/` rules.                                                                                                                                       |

Each refusal of a flag exits with status 2 and prints its message, then the usage text. The usage errors common to every command are on [Commands](index.md).

## Differences from ledger

| Case                                                                                                                                                            | ledger                                                                                                                                                                                                                                                    | ledgerlib                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [The report's period: none given, or one without a transaction](../reference/compatibility.md#budget-period)                                                    | Runs to today's date without a period, and budgets only from where its transactions fall within one                                                                                                                                                       | Covers the journal's first to last transaction, or up to `--now`, and budgets every interval of a period                                          |
| [A posting with two named ancestors, or below a named account whose budget runs nowhere in the period](../reference/compatibility.md#budget-folding)            | Counts it by a rule that depends on the order the periodic transactions are written in, on which budgets run in the period and on the account patterns                                                                                                    | Counts it against the nearest named account, with a budget of 0 where none runs. Without account patterns, the parent's total is the same in both |
| [A period that spans a bounded budget's end](../reference/compatibility.md#budget-folding)                                                                      | Counts that budget's postings up to a cut that moves with the report's begin                                                                                                                                                                              | Counts every posting of the period                                                                                                                |
| [A parent with postings of its own outside the period, or a budget of its own with a begin, and one child shown](../reference/compatibility.md#parent-own-line) | Prints the parent on a zero line of its own                                                                                                                                                                                                               | Joins the parent's name to its child's on one line, with the same amounts                                                                         |
| [An interval flag](../reference/compatibility.md#budget-intervals)                                                                                              | Prints a budget of 0                                                                                                                                                                                                                                      | Gives each interval a block with its budget                                                                                                       |
| [`--add-budget` or `--unbudgeted` with nothing budgeted, under an interval flag](../reference/compatibility.md#budget-period)                                   | Prints one undated block, every account against a budget of 0, under `-D`, `-W`, `-M`, `--quarterly` and `-Y`                                                                                                                                             | Gives each interval its own block, the intervals after the last transaction up to a later `--now` with their total alone                          |
| [The percent for a budget of zero or in another commodity](../reference/compatibility.md#budget-percent)                                                        | Prints 0, divides the quantities, or stops                                                                                                                                                                                                                | `null`, blank in the text                                                                                                                         |
| [`--add-budget` with `--unbudgeted`](../reference/compatibility.md#budget-flags)                                                                                | Prints the `--add-budget` report                                                                                                                                                                                                                          | Refuses the two together                                                                                                                          |
| [Budget flags on balance and register, forecasting and `--budget-format`](../reference/compatibility.md#budget-flags)                                           | Reads `--budget`, `--add-budget` and `--unbudgeted` on `balance` and `register`, and has `--forecast` and `--budget-format`                                                                                                                               | Reads `--add-budget` and `--unbudgeted` in `budget` alone, and has no forecasting and no format                                                   |
| [A sort, a payee pattern, a valuation, or `--flat` with `--depth`, in the budget report](../reference/compatibility.md#budget-flags)                            | Fails on a sort, budgets 0 beside a payee pattern, values the report at market prices for `-V` and `-X`, or prints nothing when no price leads to the commodity, prints the report as without it for `-B`, and prints nothing for `--flat` with `--depth` | Refuses each                                                                                                                                      |
| [A periodic transaction whose only posting has no amount](../reference/compatibility.md#periodic-empty-posting)                                                 | Reads the journal, then stops its budget report with `Cannot negate an uninitialized amount`                                                                                                                                                              | Refuses it with `budget/empty-posting`, a rule a config can lower                                                                                 |
