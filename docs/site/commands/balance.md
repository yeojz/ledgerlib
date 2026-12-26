# balance

Total every account in a journal, with each parent account's total rolled up from the accounts beneath it.

Provided by [`balance`](../plugins/balance.md), [`balancing`](../plugins/balancing.md), [`prices`](../plugins/prices.md), [`accounts`](../plugins/accounts.md) and [`journal-references`](../plugins/journal-references.md).

## Usage

```sh
ledgerlib balance <file> [pattern...] [@pattern...]
ledgerlib balance <file> pattern and @pattern
ledgerlib balance <file> \( pattern... \) and \( @pattern... \)
ledgerlib balance [-b DATE] [-e DATE] [-p PERIOD] [--depth N] [-S KEYS] <file>
ledgerlib balance --flat [-S KEYS] <file> [pattern...]
ledgerlib balance [-V | -X COMMODITY] [-B] [--now DATE] -j name=path [-j name=path...] [pattern...]
```

### Read the report

Each line is an account's total, then its name, indented two spaces per level. Amounts line up in a column 20 characters wide.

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
ledgerlib balance home.journal
```

```text
          680.00 USD  Assets:Bank:Checking
          320.00 USD  Expenses
           20.00 USD    Groceries
          300.00 USD    Housing:Rent
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

| Case                                              | Shown                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| An account with a zero total and nothing beneath  | Left out (`Assets:Bank:Savings` took 200.00 USD in and sent it back)                            |
| A parent with one account to show and no postings | Joined to its child (`Assets:Bank:Checking`, `Housing:Rent`)                                    |
| A parent with two or more accounts to show        | Its own line above them (`Expenses`)                                                            |
| The grand total                                   | Under 20 dashes, and `0` when every transaction balances; a report of a single line has neither |

### Narrow the report

Words after the file are case-insensitive regular expressions matched anywhere in the full account name. The report shows the matching accounts with their parents rolled up.

```sh
ledgerlib balance home.journal expenses
```

```text
          320.00 USD  Expenses
           20.00 USD    Groceries
          300.00 USD    Housing:Rent
--------------------
          320.00 USD
```

A word that starts with `@` matches the payee of each transaction and selects every posting of it, so both ends move:

```sh
ledgerlib balance home.journal @Landlord
```

```text
         -300.00 USD  Assets:Bank:Checking
          300.00 USD  Expenses:Housing:Rent
--------------------
                   0
```

Join account patterns to payee patterns with `and` to keep the postings that match both: `ledgerlib balance home.journal Expenses and @Landlord` reports only `Expenses:Housing:Rent`. For several patterns on one side, put them in brackets, each with a `\` before it for the shell; any one of them may match:

```sh
ledgerlib balance home.journal \(Checking Rent\) and @Landlord
```

```text
         -300.00 USD  Assets:Bank:Checking
          300.00 USD  Expenses:Housing:Rent
--------------------
                   0
```

`-b` and `-e` read the postings from one date up to, not including, another, and `-p` reads a period; both are on [Periods](../features/periods.md). `balance` reads only the span of a period and refuses an interval such as `-M`.

```sh
ledgerlib balance home.journal -b 2024-01-04 -e 2024-01-09
```

```text
          -20.00 USD  Assets:Bank
          180.00 USD    Checking
         -200.00 USD    Savings
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

`--depth N` folds every deeper account into its ancestor at depth `N`, and `-S` orders the accounts, here the largest first at each level:

```sh
ledgerlib balance home.journal --depth 2 -S -total
```

```text
          680.00 USD  Assets:Bank
          320.00 USD  Expenses
          300.00 USD    Housing
           20.00 USD    Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

Patterns, payees, depth and sorting are explained, with the register's side, on [Filters and sorting](../features/filters.md).

### List accounts flat

`--flat` prints each account by its full name, with no indent, instead of the tree. An account is listed when it has postings of its own, so `Expenses`, which has none, is left out:

```sh
ledgerlib balance --flat home.journal
```

```text
          680.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries
          300.00 USD  Expenses:Housing:Rent
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

A listed account's total still takes in the accounts beneath it, as in the tree. In `broker.journal` the broker account holds cash of its own and two funds below it:

```text
2024-01-03 Example Broker
    Assets:Broker:ACME         600.00 USD
    Assets:Broker
```

::: details Full journal: `broker.journal`
```text
2024-01-02 Example Employer
    Assets:Broker            1,000.00 USD
    Income:Salary

2024-01-03 Example Broker
    Assets:Broker:ACME         600.00 USD
    Assets:Broker

2024-01-04 Example Broker
    Assets:Broker:BETA         150.00 USD
    Assets:Broker

2024-01-05 Fee rebate
    Assets:Cash                 10.00 USD
    Assets:Cash                -10.00 USD
    Assets:Cash:Wallet          25.00 USD
    Income:Salary
```
:::

```sh
ledgerlib balance --flat broker.journal
```

```text
        1,000.00 USD  Assets:Broker
          600.00 USD  Assets:Broker:ACME
          150.00 USD  Assets:Broker:BETA
           25.00 USD  Assets:Cash
           25.00 USD  Assets:Cash:Wallet
       -1,025.00 USD  Income:Salary
--------------------
                   0
```

`Assets:Broker` shows 1,000.00 USD: the 250.00 USD left in it and the 750.00 USD in the funds. `Assets:Cash` is listed because postings name it, though they cancel, and its total is the wallet's.

| Case                                                     | Shown                                                      |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| An account with postings of its own and a total not zero | Listed by its full name, its total rolled up from below    |
| An account with no postings of its own                   | Left out, whatever its total (`Assets`, `Expenses`)        |
| An account with postings of its own and a total of zero  | Left out, even with accounts listed below it               |
| The order                                                | The tree's, unless `-S` orders the whole list              |
| The grand total                                          | As in the tree: under 20 dashes, and left out for one line |

`-S` orders the whole list, not each level, and `-S account` compares full names, so `Assets-Old` comes before `Assets:Bank`. Patterns, payees, dates, `-B`, `-V` and `-X` work as they do on the tree. `--flat` does not take `--depth`; see [Troubleshooting](#troubleshooting).

### Read the rows

With `--json` the reply carries `rows` beside `output`: one account row for each account line, then a total row. An account row has the full account name, its depth as printed (0 for a top-level line) and its amounts, each a commodity and a plain decimal quantity with a full stop and no group marks. The total row is always present, even when the text omits the total line, and its amounts are empty when the total is zero. Under `--flat` every account row has depth 0, as printed. Each quantity carries the value exactly: in full when its decimals end, however many places that takes, and never with fewer places than the text shows. A value whose decimals never end, such as a value under `-V` or `-X` converted through a price of 3, is rounded half away from zero at the decimals cap, 5 places unless the config file sets another with `#ledgerlib config decimals-max <n>`, and carries its exact value beside it as `fraction`, a `numerator` and a `denominator` in lowest terms; a `fraction` is there only when the decimal was rounded. An amount written with more places than the commodity's format line shows keeps them in its row, as the fee in `fees.journal` does below. Whether a line appears is still decided by what the text shows, so a row may hold a value the text shows as zero.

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
ledgerlib balance --json fees.journal Fees
```

```text
{
  "ok": true,
  "command": "balance",
  "output": "            USD 1.01  Expenses:Fees\n",
  "rows": [
    {
      "kind": "account",
      "account": "Expenses:Fees",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "1.005"
        }
      ]
    },
    {
      "kind": "grand-total",
      "amounts": [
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
ledgerlib balance home.journal --json @Landlord
```

```text
{
  "ok": true,
  "command": "balance",
  "output": "         -300.00 USD  Assets:Bank:Checking\n          300.00 USD  Expenses:Housing:Rent\n--------------------\n                   0\n",
  "rows": [
    {
      "kind": "account",
      "account": "Assets:Bank:Checking",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "-300.00"
        }
      ]
    },
    {
      "kind": "account",
      "account": "Expenses:Housing:Rent",
      "depth": 0,
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "300.00"
        }
      ]
    },
    {
      "kind": "grand-total",
      "amounts": []
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "home",
      "address": "home.journal",
      "version": "bc57c0962b32abb3df035af6915ada0e"
    }
  ]
}
```

### Several commodities

An account holding more than one commodity shows one line per commodity, with its name on the last.

```text
2024-01-03 Currency desk
    Assets:Bank:Travel         200.00 EUR @ 1.10 USD
    Assets:Bank:Checking
```

::: details Full journal: `trip.journal`
```text
2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-03 Currency desk
    Assets:Bank:Travel         200.00 EUR @ 1.10 USD
    Assets:Bank:Checking

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```
:::

```sh
ledgerlib balance trip.journal
```

```text
          200.00 EUR
          760.00 USD  Assets:Bank
          760.00 USD    Checking
          200.00 EUR    Travel
           20.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
          200.00 EUR
         -220.00 USD
```

The grand total is not zero because the plain report adds up the amounts as written, not at cost.

### Report at cost

`-B` shows each posting at its weight, what it added to its transaction. The 200.00 EUR cost 220.00 USD. See [Balancing](../features/balancing.md).

```sh
ledgerlib balance -B trip.journal
```

```text
          980.00 USD  Assets:Bank
          760.00 USD    Checking
          220.00 USD    Travel
           20.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

### Report at market value

`-V` and `-X` need prices, here read from a price journal that the first journal names. See [Valuation](../features/valuation.md) and [Prices](../features/prices.md).

```text
#ledgerlib option prices from ["market"]
```

::: details Full journal: `personal.journal`
```text
#ledgerlib option prices from ["market"]

2024-01-01 Opening balances
    Assets:Bank:Checking     1,000.00 USD
    Assets:Bank:Travel       1,000.00 EUR
    Assets:Bank:Singapore    1,000.00 SGD
    Equity:Opening

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking
```
:::

::: details Full journal: `prices.journal`
```text
P 2024-01-01 EUR 1.10 USD
P 2024-01-01 USD 1.35 SGD
P 2024-02-01 EUR 1.20 USD
P 2024-02-01 12:00:00 EUR 1.25 USD
```
:::

```sh
ledgerlib balance -V --now 2024-01-15 -j personal=personal.journal -j market=prices.journal
```

```text
        1,000.00 SGD
        2,080.00 USD  Assets:Bank
          980.00 USD    Checking
        1,000.00 SGD    Singapore
        1,100.00 USD    Travel
       -1,000.00 SGD
       -2,100.00 USD  Equity:Opening
           20.00 USD  Expenses:Groceries
--------------------
                   0
```

Euros became dollars at the latest price. Dollars and Singapore dollars stay as they are, because prices are written in them.

```sh
ledgerlib balance -X EUR --now 2024-01-15 -j personal=personal.journal -j market=prices.journal
```

```text
        2,564.31 EUR  Assets:Bank
          890.91 EUR    Checking
          673.40 EUR    Singapore
        1,000.00 EUR    Travel
       -2,582.49 EUR  Equity:Opening
           18.18 EUR  Expenses:Groceries
--------------------
                   0
```

## Options

`balance` takes `-j`, `-V`, `-X`, `--now`, `-B`, `-b`, `-e`, `-p`, `--depth`, `-S`, `--flat`, `--config`, `--json`, `-h` and `--`, and any number of patterns; see [Commands](index.md).

| Option                  | Meaning                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `-b`, `--begin DATE`    | Read postings on or after the date. See [Periods](../features/periods.md).                                                         |
| `-e`, `--end DATE`      | Read postings before the date.                                                                                                     |
| `-p`, `--period PERIOD` | Read the postings of a period. An interval in it is refused.                                                                       |
| `--depth N`             | Show accounts to `N` levels, folding deeper ones into their ancestor. `N` is 1 or more.                                            |
| `-S`, `--sort KEYS`     | Comma list of `total` or `account`, `-` before a key for descending. Ties keep order.                                              |
| `--flat`                | List each account with postings of its own by its full name, its total rolled up. Not with `--depth`.                              |
| `@PATTERN`              | A payee pattern, as a word after the file. Join it to account patterns with `and`, in brackets when there are several on one side. |

## Troubleshooting

| Message                                                               | What to do                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A line you expected is missing                                        | Patterns match anywhere in the full account name and ignore case; check the spelling, or anchor with `^`.                                                                                                                                                |
| `The balance report has no intervals, as in ledger...`                | Remove `-M` and the like, or use [register](register.md) with the interval.                                                                                                                                                                              |
| `Ledger reads Food @Rail as postings to Food or paid to Rail...`      | Write `Food and @Rail` to narrow.                                                                                                                                                                                                                        |
| `Ledger reads "@" in Food@Rail as starting another query term...`     | Write `.` in place of the symbol: `Food.Rail`.                                                                                                                                                                                                           |
| `"payee" is read as a query word or symbol...`                        | Write `@PATTERN` for a payee. `payee`, `or`, `not` and the rest of ledger's query words are not read.                                                                                                                                                    |
| `"--depth" needs a whole number of 1 or more after it...`             | Pass 1 or more.                                                                                                                                                                                                                                          |
| `"amount" is not a sort key of the balance report...`                 | Use `total` or `account`.                                                                                                                                                                                                                                |
| `The balance report takes "--flat" or "--depth", not both...`         | Keep `--depth` for the folded tree, or `--flat` with patterns to narrow the list.                                                                                                                                                                        |
| A parent you expected under `--flat` is missing                       | `--flat` lists only accounts that postings name. Drop `--flat` to see the parent's line in the tree.                                                                                                                                                     |
| [`balancing/unbalanced`](../reference/diagnostics.md#balancing)       | Fix the amounts, or leave one posting without an amount so it takes up the difference.                                                                                                                                                                   |
| [`accounts/undeclared-account`](../reference/diagnostics.md#accounts) | Add the `account` line the message names, or fix the typo. Off unless a journal turns it on.                                                                                                                                                             |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)  | Add the price journal with `-j`, as shown below.                                                                                                                                                                                                         |
| `FATAL ERROR: ... JavaScript heap out of memory`, status 134          | The journal needs more memory than Node allows by default. Raise it for the run, such as `NODE_OPTIONS=--max-old-space-size=6144 ledgerlib balance book.journal`; see [A large journal runs out of memory](index.md#a-large-journal-runs-out-of-memory). |

The usage errors common to every command are on [Commands](index.md). The messages about patterns, depth and sorting are explained on [Filters and sorting](../features/filters.md).

### The price journal is not in the run

`personal.journal` names the journal `market`, so any report on it alone fails with status 1 and no report, with or without `-V`.

```sh
ledgerlib balance -V --now 2024-01-15 personal.journal
```

```text
personal.journal:1:1: error: The prices option "from" names the journal "market", which is not in this run. Add it with --journal, or remove it from "from". [prices/unknown-price-journal]
```

Add `-j market=prices.journal`, naming the price journal `market`.

## Differences from ledger

| Case                                                                                                        | ledger                                                                                                                              | ledgerlib                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`bal -M` and other intervals](../reference/compatibility.md#interval-on-balance)                           | Ignores the interval.                                                                                                               | Refuses it; use `register`.                                                                                                                                            |
| [Account patterns beside payee patterns](../reference/compatibility.md#payee-and-account-patterns-together) | Version 3.4.1 reads `Food @Rail` as either one matching.                                                                            | Refuses it; join them with `and`.                                                                                                                                      |
| [`\|` in a pattern](../reference/compatibility.md#vertical-bar)                                             | Reads it as or between query terms, binding more loosely than `and`; after it, a term without `@` is an account pattern.            | Reads it so in account patterns alone or in brackets; refuses it in a payee pattern, and beside `and` outside brackets.                                                |
| [Several patterns on one side of `and`](../reference/compatibility.md#brackets)                             | Joins only the two patterns beside `and`, reading the others as alternatives.                                                       | Refuses them without brackets; `\(Food Travel\) and @Grocer` reads either one paid to Grocer, as ledger does.                                                          |
| [`@ ! = % # /` inside a pattern](../reference/compatibility.md#symbols-inside-a-pattern)                    | Starts another query term at the symbol, even escaped: `Food@Rail` is Food or paid to Rail.                                         | Refuses the pattern; write `.` for the symbol. In an account pattern, reads the `:@:` marker of a resolved posting as part of the name; refuses it in a payee pattern. |
| [Other query words (`payee`, `or`, `not`)](../reference/compatibility.md#query-language)                    | Reads them.                                                                                                                         | Refuses them.                                                                                                                                                          |
| [`--depth 0` or less](../reference/compatibility.md#depth-zero)                                             | Prints nothing.                                                                                                                     | Refuses it.                                                                                                                                                            |
| [`--flat` with `--depth`](../reference/compatibility.md#flat-with-depth)                                    | Hides the accounts deeper than the depth, without folding them, so the lines need not add up to the total.                          | Refuses it.                                                                                                                                                            |
| [A parent with postings outside the report](../reference/compatibility.md#parent-own-line)                  | Prints a parent with postings of its own outside the period or the account patterns on a line of its own above its one shown child. | Joins it to the child, `Parent:Child`, with the same amounts.                                                                                                          |
| [Sorting](../reference/compatibility.md#sort-keys)                                                          | Reads value expressions, and does not sort by the shown total.                                                                      | Reads `total` and `account` only; refuses a repeated key. Totals in several commodities compare commodity first, then quantity, so the order may differ.               |
| [A fixated lot beside other units of its commodity](../reference/compatibility.md#fixated-lots-merged)      | Sometimes prints it on a line apart, sometimes merges it.                                                                           | Always merges it.                                                                                                                                                      |
| [Valuation options](../reference/compatibility.md#exchange-to-one-commodity)                                | `-X` takes a list, and `--historical` applies.                                                                                      | One commodity for `-X`, and no `--historical`. See [Valuation](../features/valuation.md).                                                                              |
| [Choosing between chains of prices](../reference/compatibility.md#choice-between-price-chains)              | Chooses by a rule the manual does not document.                                                                                     | Uses its own rule. This is a known gap; see [Valuation](../features/valuation.md).                                                                                     |
