# Accounts

Name the accounts your postings use, and optionally declare them with the `account` directive.

Provided by [`accounts`](../plugins/accounts.md), [`balance`](../plugins/balance.md) and [`register`](../plugins/register.md).

## Features

### Names and the tree

An account name is segments separated by colons: `Assets:Bank:Checking` is `Checking` inside `Bank` inside `Assets`. A segment may contain single spaces, as in `Assets:Bank Fees`; a hard separator (two spaces, a tab, or a space and a tab) ends the name. A parent's total is the sum of everything beneath it.

### The account directive

An `account` directive declares an account. Indented `; key: value` lines under it are tags, which ledger reads as metadata. A declaration alone never shows in a report; an account appears once a posting uses it.

ledgerlib gives the tags in the table below a meaning. Any other tag is kept and ignored.

| Tag                                                                            | What it does                                | Page                                                      |
| ------------------------------------------------------------------------------ | ------------------------------------------- | --------------------------------------------------------- |
| `journal`                                                                      | Makes the account stand for another journal | [Journal references](../extensions/journal-references.md) |
| `booking`                                                                      | Picks how sales close lots                  | [Lot booking](../extensions/booking.md)                   |
| `instrument`, `maturity`, `rate`, `day-count`, `compounding`, `payout`, `face` | Describe a deposit, bill or bond            | [Dated instruments](../extensions/instruments.md)         |

```text
account Assets:Bank:Savings
    ; note: unused for now
account Liabilities:Card

2024-01-09 Landlord
    Expenses:Housing:Rent      300.00 USD
    Assets:Bank:Checking
```

::: details Full journal: `accounts.journal`

```text
account Assets:Bank:Checking
account Assets:Bank:Savings
    ; note: unused for now
account Expenses:Groceries
account Expenses:Housing:Rent
account Liabilities:Card

2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-03 Move to savings
    Assets:Bank:Savings        200.00 USD
    Assets:Bank:Checking

2024-01-05 Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking

2024-01-09 Landlord
    Expenses:Housing:Rent      300.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance accounts.journal
```

```text
          680.00 USD  Assets:Bank
          480.00 USD    Checking
          200.00 USD    Savings
          320.00 USD  Expenses
           20.00 USD    Groceries
          300.00 USD    Housing:Rent
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

`Liabilities:Card` is declared but unused, so it is absent. `Housing` has one child and no postings, so the report joins them as `Housing:Rent`. See [balance](../commands/balance.md).

### Lines under the account directive

Ledger reads several indented lines under `account`. ledgerlib keeps a `note` line without reading it, warns about each `check` line and refuses each `assert` line, because it does not run them (see [Troubleshooting](#troubleshooting)), and refuses `alias`, `payee` and `value` lines. A `value` line values what is posted to the account in place of prices, as [Valuation](valuation.md#a-value-line-under-a-declaration) shows. Ledger uses `alias` and `payee` to move postings: a posting to the alias goes to the declared account, and a posting to an account ending in `Unknown` goes to the account whose `payee` line matches the transaction's payee. ledgerlib does not move postings, so a journal that kept these lines would show other balances in ledger. A line is refused even when no posting uses the alias, matches the payee or reaches the account, because ledger would apply it to the first one that does; a `value` line under an account nothing is posted to already changes how ledger prints values, `200 USD` where prices alone print `USD200`.

Full journal: `renamed.journal`

```text
account Assets:Bank:Checking
    alias checking
account Expenses:Groceries
    payee Grocery store

2024-01-05 Grocery store
    Expenses:Unknown    20.00 USD
    checking
```

```sh
ledgerlib balance renamed.journal
```

```text
renamed.journal:2:1: error: ledger reads a posting to "checking" as a posting to "Assets:Bank:Checking" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write "Assets:Bank:Checking" where postings write "checking", or declare "account checking" if it is an account of its own. [accounts/account-alias]
renamed.journal:4:1: error: ledger moves a posting to an account ending in "Unknown" to "Expenses:Groceries" because of this line, when its transaction's payee matches "Grocery store", and ledgerlib does not apply payee lines, so the two would report different balances. Remove the line, then write "Expenses:Groceries" in place of the Unknown account. [accounts/account-payee]
```

Write the full account names in the postings instead, here `Expenses:Groceries` and `Assets:Bank:Checking`, and remove both lines.

### Order of siblings

Accounts that share a parent are listed in code-point order, one segment at a time: uppercase before lowercase, and `10` before `2`.

Full journal: `order.journal`

```text
2024-01-02 Opening
    Assets:bank        10.00 USD
    Assets:Bank         20.00 USD
    Assets:Bank:Z        1.00 USD
    Assets:Bank Fees     2.00 USD
    Assets:10            3.00 USD
    Assets:2             4.00 USD
    Equity:Opening
```

```sh
ledgerlib balance order.journal
```

```text
           40.00 USD  Assets
            3.00 USD    10
            4.00 USD    2
           21.00 USD    Bank
            1.00 USD      Z
            2.00 USD    Bank Fees
           10.00 USD    bank
          -40.00 USD  Equity:Opening
--------------------
                   0
```

`Bank:Z` precedes `Bank Fees` because `Bank` is compared as a whole segment.

### Empty segments

A name may have an empty segment (`A::B`, `:A`, `A:`). Each is its own account. The balance report shows it; the register prints the name as ledger does, dropping every empty segment above the last, and matches patterns against that name.

Full journal: `empty.journal`

```text
2024-01-02 Opening
    Assets::Cash        10.00 USD
    Assets:Bank         20.00 USD
    Equity:Opening
```

```sh
ledgerlib balance empty.journal
```

```text
           30.00 USD  Assets
           10.00 USD    :Cash
           20.00 USD    Bank
          -30.00 USD  Equity:Opening
--------------------
                   0
```

```sh
ledgerlib register empty.journal
```

```text
2024-01-02 Opening              Assets:Cash               10.00 USD    10.00 USD
                                Assets:Bank               20.00 USD    30.00 USD
                                Equity:Opening           -30.00 USD            0
```

## Troubleshooting

| Message                                                                 | What to do                                                                                                                                                                              |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`accounts/undeclared-account`](../reference/diagnostics.md#accounts)   | Add the `account` line above the first posting, or fix the typo. Off by default; see below.                                                                                             |
| [`accounts/missing-account-name`](../reference/diagnostics.md#accounts) | Write the name after `account`, or remove the line.                                                                                                                                     |
| [`accounts/account-alias`](../reference/diagnostics.md#accounts)        | Remove the `alias` line and write the declared account in the postings, or declare the alias as an account of its own.                                                                  |
| [`accounts/account-payee`](../reference/diagnostics.md#accounts)        | Remove the `payee` line and write the declared account in place of the `Unknown` account.                                                                                               |
| [`accounts/account-value`](../reference/diagnostics.md#accounts)        | Remove the `value` line; the usual way to value a commodity is a `P` line, which applies to every holding of it.                                                                        |
| [`accounts/unrun-check`](../reference/diagnostics.md#accounts)          | ledgerlib does not run a `check` line under `account`. Check the journal with ledger, then turn the rule off in the config file.                                                        |
| [`accounts/unrun-assert`](../reference/diagnostics.md#accounts)         | ledgerlib does not run an `assert` line, and ledger refuses the journal when one is false. Check the journal with ledger, then remove the line or turn the rule off in the config file. |

ledgerlib accepts any account name unless you turn on `accounts/undeclared-account` in the journal's [frontmatter](../extensions/frontmatter.md), as [Rule severities](../extensions/rule-severities.md) explains. `"warning"` reports without stopping, as ledger's `--strict` does; `"error"` stops, as ledger's `--pedantic` does.

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error
```

::: details Full journal: `declared.journal`

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error

account Assets:Bank:Checking
account Expenses:Groceries

2024-01-05 Grocery store
    Expenses:Groceries    20.00 USD
    Assets:Bank:Checking

2024-01-06 Hardware store
    Expenses:Tools        15.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance declared.journal
```

```text
declared.journal:12:1: error: The account "Expenses:Tools" is used but never declared. Add "account Expenses:Tools" above its first use, or check the account name for a typo. [accounts/undeclared-account]
```

The message appears once per account, at its first posting.

A declaration counts only for the postings below it, as in ledger. Here `Expenses:Groceries` is declared between its two postings, so the first one is reported.

::: details Full journal: `below.journal`

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error

account Assets:Bank:Checking

2024-01-05 Grocery store
    Expenses:Groceries    20.00 USD
    Assets:Bank:Checking

account Expenses:Groceries

2024-01-12 Grocery store
    Expenses:Groceries    30.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance below.journal
```

```text
below.journal:7:1: error: The account "Expenses:Groceries" is used before its declaration. Move "account Expenses:Groceries" above its first use: ledger reads a declaration only for what follows it. [accounts/undeclared-account]
```

Declaring a parent such as `account Assets` does not declare `Assets:Bank:Checking`; each account needs its own line.

## Differences from ledger

| Case                                                                                          | ledger                                                                                                               | ledgerlib                                                                        |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [Account chains about 1,000 segments deep](../reference/compatibility.md#deep-account-chains) | Crashes.                                                                                                             | Handles any depth, so deep chains are not compared with ledger.                  |
| [Listing accounts](../reference/compatibility.md#not-implemented)                             | Has an `accounts` command.                                                                                           | Has no `accounts` command yet. Use `balance` to see the tree.                    |
| [Postings to an undeclared account](../reference/compatibility.md#undeclared-accounts)        | `--strict` warns at every such posting.                                                                              | Reports the account once, at its first posting.                                  |
| [`check` and `assert` under `account`](../reference/compatibility.md#check-and-assert-lines)  | Runs them on every posting to the account: a false `check` warns, a false `assert` refuses the journal.              | Does not run them: warns about each `check` line and refuses each `assert` line. |
| [`alias` and `payee` lines under `account`](../reference/compatibility.md#declaration-lines)  | Applies them: a posting to the alias goes to the account, and an `Unknown` account is replaced for a matching payee. | Applies neither, so it refuses each line as an error.                            |
| [`value` under `account`](../reference/compatibility.md#value-lines)                          | Values what is posted to the account by the line, in place of prices, under `-V` and `-X`.                           | Refuses the line as `accounts/account-value`.                                    |
