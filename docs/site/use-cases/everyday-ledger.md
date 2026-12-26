---
title: Everyday ledger
summary: A household's bank accounts, card and spending in one journal, with every account declared.
covered: Fully
---

## The journal

### accounts.journal

Every account is declared at the top, and a rule refuses any account that is not. Card spending goes to `Liabilities:Card`, and the card payment brings it back to zero.

```ledgerlib-journal accounts.journal

```

## Questions

### The whole journal at a glance

What does each top-level account hold? `--depth 1` folds every account into its top-level name, and the total is `0` because every transaction balanced.

```ledgerlib-run glance
ledgerlib balance --depth 1 accounts.journal
```

### What you have and what you owe

What is the owner worth? The `^` anchors each pattern at the start of the name, so only `Assets` and `Liabilities` count.

```ledgerlib-run have-and-owe
ledgerlib balance accounts.journal ^Assets ^Liabilities
```

### Where the money went in one month

Where did February's money go? `-p` limits the report to that month.

```ledgerlib-run one-month
ledgerlib balance -p 2024-02 accounts.journal ^Expenses
```

### Spending month by month

How does spending add up over the months? `-M` gives a block for each month, with a running total across them.

```ledgerlib-run by-month
ledgerlib register -M accounts.journal ^Expenses
```

### What happened on the card

What went through the card? The running total returns to `0` when the card is paid in full.

```ledgerlib-run card
ledgerlib register accounts.journal Liabilities:Card
```

### The transactions with one payee

What did the owner buy at the grocery store? A word starting with `@` is a payee pattern, and `print` shows the matching transactions as journal text.

```ledgerlib-run payee
ledgerlib print accounts.journal @Grocery
```

## Troubleshooting

### A misspelt account

What happens to a typo in an account name? With the rule on, an account used but never declared is an error, so correct the name or declare the account.

```ledgerlib-run typo exits-1
ledgerlib balance typo.journal
```

### A balance written after `=`

What happens to a balance check on a posting? ledgerlib refuses it rather than skip the check, so compare the account's register with the statement instead.

```ledgerlib-run assert exits-1
ledgerlib balance assert.journal
```

## What this journal cannot answer

- Whether an account matches a bank statement on a date. ledgerlib does not read a balance written after `=` on a posting, so the check is made by reading the account's register beside the statement.
- Spending selected by a tag. Reports select by account, payee and date, never by tag, so a category that matters belongs in the account name.

## Differences from ledger

| Case                                                                                    | ledger                                       | ledgerlib                                                |
| --------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------- |
| [A balance after `=` on a posting](../reference/compatibility.md#balance-assertions)    | Checks the account's balance, or fills it in | Refuses it as `syntax/unexpected-text`                   |
| [An account in parentheses or brackets](../reference/compatibility.md#virtual-postings) | Reads it as a virtual posting                | Refuses it as `syntax/unsupported`                       |
| [A date such as `2024/2/1`](../reference/compatibility.md#dates)                        | Reads it                                     | Refuses it as `syntax/invalid-date`: write `2024-02-01`  |
| [Query words such as `not` or `or`](../reference/compatibility.md#query-language)       | Reads them as a query                        | Reads account patterns, `@` payee patterns and one `and` |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)               | Prints them such as `24-Jan-05`              | Prints `2024-01-05`                                      |
| [The layout of `print`](../reference/compatibility.md#print-layout)                     | Rewrites each transaction in its own layout  | Prints each transaction as written                       |
