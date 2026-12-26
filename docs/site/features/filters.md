# Filters and sorting

Narrow a report to the accounts or payees you care about, fold deep accounts into their parents, and order the rows.

Provided by [`balance`](../plugins/balance.md) and [`register`](../plugins/register.md).

## Features

The flags are listed on [balance](../commands/balance.md) and [register](../commands/register.md). Dates and periods (`-b`, `-e`, `-p`) are on [Periods](periods.md). The examples use one journal, folded here once.

::: details Full journal: `household.journal`
```text
2024-01-02 Example Employer
    Assets:Bank:Checking     2,000.00 USD
    Income:Salary

2024-01-05 Example Grocer
    Expenses:Food:Groceries     60.00 USD
    Assets:Bank:Checking

2024-01-06 Example Cafe
    Expenses:Food:Dining        15.00 USD
    Assets:Bank:Checking

2024-01-08 Example Rail
    Expenses:Travel:Train       40.00 USD
    Assets:Bank:Checking

2024-01-12 Example Grocer
    Expenses:Food:Groceries     30.00 USD
    Assets:Bank:Checking

2024-01-15 Example Landlord
    Expenses:Housing:Rent      500.00 USD
    Assets:Bank:Checking
```
:::

### Account patterns

Words after the file are account patterns. Each is a regular expression, matched without regard to case anywhere in the full account name. A posting is reported when any pattern matches its account. On `balance` the matching accounts appear with their parents rolled up above them.

```sh
ledgerlib balance household.journal Food
```

```text
          105.00 USD  Expenses:Food
           15.00 USD    Dining
           90.00 USD    Groceries
--------------------
          105.00 USD
```

`^` and `$` anchor a pattern to the start or end of the name, so `^Expenses:Food` matches only that branch. Two patterns are or-ed: `balance household.journal rent dining` reports both, and so does `'rent|dining'`, with quotes for the shell, because a `|` splits a pattern into two. Spaces, tabs and line breaks after a `|`, or at the start of a pattern, are skipped as ledger skips them, so `'rent| dining'` reads the same. Spaces at the end of a pattern, or before a `|`, are kept as part of it: `'rent |dining'` looks for `rent` followed by a space, so it reports only dining. A word that is only spaces is refused as an empty pattern.

Ledger reads its query symbols, such as `@`, `!` and `=`, as starting another query term wherever they fall in a word, even after a backslash or inside `[ ]`: `Food@Rail` means Food, or paid to Rail, and `Food=x` drops `=x` and every word after it. A pattern holding one is refused, with `.` suggested in its place, which matches any one character, so `Food.Rail` finds an account named `Expenses:Food@Rail`. In an account pattern, the `:@:` marker of a [resolved posting](../extensions/journal-references.md) is read as part of the name, though ledger reads its `@` as starting another term; a payee pattern holding it is refused.

`register` lists the postings that match, each with a running total of those postings only:

```sh
ledgerlib register household.journal Food
```

```text
2024-01-05 Example Grocer       Expense:Food:Groceries    60.00 USD    60.00 USD
2024-01-06 Example Cafe         Expenses:Food:Dining      15.00 USD    75.00 USD
2024-01-12 Example Grocer       Expense:Food:Groceries    30.00 USD   105.00 USD
```

Long account names are shortened to fit the column.

### Payee patterns

A word that starts with `@` is a payee pattern. It is a regular expression too, matched without regard to case against the payee of each transaction. Spaces before the `@` or just after it are skipped, so ` @Grocer` and `@ Grocer` read as `@Grocer`. It selects the whole transaction, so every posting of a matching transaction is reported, whatever its account. Here both the expense and the bank account move:

```sh
ledgerlib balance household.journal @Grocer
```

```text
          -90.00 USD  Assets:Bank:Checking
           90.00 USD  Expenses:Food:Groceries
--------------------
                   0
```

Several payee patterns are or-ed. Write each as its own word: a `|` inside a payee pattern is refused, because ledger reads what follows it as an account pattern.

```sh
ledgerlib balance household.journal @Grocer @Cafe
```

```text
         -105.00 USD  Assets:Bank:Checking
          105.00 USD  Expenses:Food
           15.00 USD    Dining
           90.00 USD    Groceries
--------------------
                   0
```

### Account and payee together

To keep only the postings that match an account pattern and belong to a transaction with a matching payee, join them with one `and`:

```sh
ledgerlib register household.journal Food and @Grocer
```

```text
2024-01-05 Example Grocer       Expense:Food:Groceries    60.00 USD    60.00 USD
2024-01-12 Example Grocer       Expense:Food:Groceries    30.00 USD    90.00 USD
```

Only one `and` is understood. Ledger's `and` joins only the two patterns beside it and keeps any others as alternatives, so `Food Travel and @Grocer` would also bring in every Food posting. To put several patterns on one side, write them as a pattern group: inside one pair of brackets, read as any one of them matching. Your shell reads brackets itself, so put a `\` before each:

```sh
ledgerlib register household.journal \(Food Travel\) and @Grocer
```

```text
2024-01-05 Example Grocer       Expense:Food:Groceries    60.00 USD    60.00 USD
2024-01-12 Example Grocer       Expense:Food:Groceries    30.00 USD    90.00 USD
```

Either side can be a group, or both. Food or Travel, paid to the grocer or the rail company:

```sh
ledgerlib balance household.journal \(Food Travel\) and \(@Grocer @Rail\)
```

```text
          130.00 USD  Expenses
           90.00 USD    Food:Groceries
           40.00 USD    Travel:Train
--------------------
          130.00 USD
```

A bracket can be written against its word, as here, or on its own with spaces around it: `\( Food Travel \)` reads the same. Brackets are read only around one side of `and`, one pair at a time. An account pattern with a `|` goes inside brackets beside `and`, as in `\('Food|Travel'\) and @Grocer`, because ledger's `|` reaches past `and`. Writing the two kinds side by side is refused too; see Troubleshooting.

### Depth

`--depth N` shows accounts no deeper than `N` segments. A deeper account is folded into its ancestor at depth `N`, which takes its amounts, so the total stays whole. `N` is 1 or more. A resolved name such as `Assets:Shared:Household:@:Equity:Contributions:Personal` is cut the same way, the `@` marker counting as one segment; see [Journal references](../extensions/journal-references.md).

```sh
ledgerlib balance household.journal --depth 2
```

```text
        1,355.00 USD  Assets:Bank
          645.00 USD  Expenses
          105.00 USD    Food
          500.00 USD    Housing
           40.00 USD    Travel
       -2,000.00 USD  Income:Salary
--------------------
                   0
```

In the register, each posting shows under the folded name, and one transaction's postings to accounts that fold together become one row. When they hold several commodities each gets its own line, and a commodity that sums to zero is hidden. Rows are ordered by where each folded account first appears in the journal, in a posting or in an `account` declaration above the postings: declaring `Income:Salary` at the top puts `Income` before accounts first used further down.

```sh
ledgerlib register household.journal Expenses --depth 1
```

```text
2024-01-05 Example Grocer       Expenses                  60.00 USD    60.00 USD
2024-01-06 Example Cafe         Expenses                  15.00 USD    75.00 USD
2024-01-08 Example Rail         Expenses                  40.00 USD   115.00 USD
2024-01-12 Example Grocer       Expenses                  30.00 USD   145.00 USD
2024-01-15 Example Landlord     Expenses                 500.00 USD   645.00 USD
```

### Sorting

`-S KEYS` (or `--sort KEYS`) takes a comma list of sort keys. Put `-` before a key for descending order. Rows that tie keep their journal order, and a later key breaks a tie in an earlier one.

| Report               | Sort keys                                              |
| -------------------- | ------------------------------------------------------ |
| `balance`            | `total`, `account`; siblings are sorted at every level |
| `balance --flat`     | `total`, `account`; the whole list, by full name       |
| `register`           | `date`, `amount`, `payee`, `account`                   |
| `register` by period | `amount`, `account`                                    |

Amounts compare by commodity first, then by quantity. Biggest balances first:

```sh
ledgerlib balance household.journal -S -total
```

```text
        1,355.00 USD  Assets:Bank:Checking
          645.00 USD  Expenses
          500.00 USD    Housing:Rent
          105.00 USD    Food
           90.00 USD      Groceries
           15.00 USD      Dining
           40.00 USD    Travel:Train
       -2,000.00 USD  Income:Salary
--------------------
                   0
```

In the register the rows are sorted before the running total is added up, so the last column follows the order you see. Payee, then newest first:

```sh
ledgerlib register household.journal Food -S payee,-date
```

```text
2024-01-06 Example Cafe         Expenses:Food:Dining      15.00 USD    15.00 USD
2024-01-12 Example Grocer       Expense:Food:Groceries    30.00 USD    45.00 USD
2024-01-05 Example Grocer       Expense:Food:Groceries    60.00 USD   105.00 USD
```

## Troubleshooting

| Message                                                                                    | What to do                                                                                                                       |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `Ledger reads Food @Rail as postings to Food or paid to Rail. Put "and" between...`        | Write `Food and @Rail` to narrow, or run two reports.                                                                            |
| `Ledger reads "and" as joining only Travel and @Grocer, the patterns beside it...`         | Put brackets around the patterns on that side: `\(Food Travel\) and @Grocer`.                                                    |
| `Brackets are read only around the patterns on one side of "and"...`                       | Brackets group the patterns on one side of `and`. Without an `and`, leave them out: `Food Travel` already reads either one.      |
| `Ledger reads "\|" in @Grocer\|Cafe as starting an account pattern...`                     | Write each payee pattern as its own word: `@Grocer @Cafe`.                                                                       |
| `Ledger reads "\|" beside "and" as or around the whole query, not within Food\|Travel...`  | Put brackets around that pattern: `\('Food\|Travel'\) and @Grocer`.                                                              |
| `"Food\|" has nothing after a "\|"...`                                                     | Put a pattern on each side of the `\|`, or remove it.                                                                            |
| `Put one pair of brackets around the patterns on one side of "and"...`                     | Brackets inside brackets, a bracket with no partner, or brackets around `and` itself are not read. Bracket each side on its own. |
| `"payee" is read as a query word or symbol, and only account patterns are supported...`    | Use `@PATTERN` for a payee. `payee`, `or`, `not` and the rest of ledger's query words are not read.                              |
| `Ledger reads "@" in Food@Rail as starting another query term...`                          | Write `.` in place of the symbol, as the message shows: `Food.Rail`. Ledger has no way to match the symbol itself.               |
| `"Fo(od" is read as a query word or symbol, and only account patterns are supported...`    | A bracket inside a pattern is read as ledger's query grouping, even when escaped. Leave it out.                                  |
| `"--depth" needs a whole number of 1 or more after it, such as 2, but got "0".`            | Pass 1 or more.                                                                                                                  |
| `"amount" is not a sort key of the balance report. Use total or account, with - before...` | Pick a key from the sort key table above.                                                                                        |
| `"abs(amount)" is not a sort key of the balance report. Use total or account...`           | Value expressions are not read; name a plain key.                                                                                |
| `"total" is given twice in the sort keys. Keep one.`                                       | Remove the repeat.                                                                                                               |
| `"total" is not a sort key of the register. Use date, amount, payee or account...`         | The register sorts before it adds up, so `total` has no meaning there; use `amount`.                                             |
| `"date" is not a sort key of the register by period. Use amount or account...`             | A period row has no single date; use `amount` or `account`.                                                                      |
| The report is empty                                                                        | No account or payee matched. Patterns ignore case but are not whole words; check the spelling.                                   |

## Differences from ledger

| Case                                                                                                                  | ledger                                                                                                                                      | ledgerlib                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Account patterns and payee patterns side by side](../reference/compatibility.md#payee-and-account-patterns-together) | Version 3.4.1 reads `Food @Rail` as either one matching, although its manual describes narrowing to the payee.                              | Refuses it. Join them with `and`, which selects postings matching both.                                                                                                |
| [Several patterns around `and` without brackets](../reference/compatibility.md#brackets)                              | Joins only the two patterns beside `and`: `Food Travel and @Grocer` reads as Food, or Travel paid to Grocer.                                | Refuses it. Put brackets around the patterns on each side.                                                                                                             |
| [Brackets](../reference/compatibility.md#brackets)                                                                    | Reads brackets anywhere: nested, without `and`, around `and` itself. Drops every word after a closing bracket with no partner.              | Reads one pair around one side of `and`, and refuses the rest.                                                                                                         |
| [`\|` in a pattern](../reference/compatibility.md#vertical-bar)                                                       | Reads it as or between two query terms, binding more loosely than `and`; the term after it is an account pattern unless it starts with `@`. | Reads it so in account patterns alone or in brackets. Refuses it in a payee pattern, and beside `and` without brackets.                                                |
| [`@ ! = % # /` inside a pattern](../reference/compatibility.md#symbols-inside-a-pattern)                              | Starts another query term at the symbol, even escaped: `Food@Rail` is Food or paid to Rail, `Food=x` drops every later word.                | Refuses the pattern; write `.` for the symbol. In an account pattern, reads the `:@:` marker of a resolved posting as part of the name; refuses it in a payee pattern. |
| [A word that is only spaces](../reference/compatibility.md#blank-patterns)                                            | Ignores it: `balance ' '` reports everything.                                                                                               | Refuses it as an empty pattern.                                                                                                                                        |
| [Query language](../reference/compatibility.md#query-language)                                                        | Reads `payee`, `or`, `not` and more.                                                                                                        | Reads account patterns, `@PATTERN` payee patterns, one `and` and pattern groups; the rest is refused.                                                                  |
| [`--depth 0` or less](../reference/compatibility.md#depth-zero)                                                       | Prints nothing.                                                                                                                             | Refuses it.                                                                                                                                                            |
| [`--flat` with `--depth`](../reference/compatibility.md#flat-with-depth)                                              | Hides the accounts deeper than the depth, without folding them.                                                                             | Refuses it.                                                                                                                                                            |
| [Sort expressions](../reference/compatibility.md#sort-keys)                                                           | `-S` takes value expressions such as `abs(amount)`.                                                                                         | Takes only the plain sort keys above, and refuses a key given twice.                                                                                                   |
| [`balance -S amount`, `register -S total`](../reference/compatibility.md#sort-keys)                                   | Sorts balance by something other than the total it shows; register `total` is circular.                                                     | Refuses both.                                                                                                                                                          |
| [Sorting totals in several commodities](../reference/compatibility.md#sorting-totals-in-several-commodities)          | The order was not determined and is not monotone.                                                                                           | Compares commodity first, then quantity, so the order differs from ledger on some journals.                                                                            |
