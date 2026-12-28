---
title: Everyday ledger
summary: See where the money went this month and what is left on your credit card.
covered: Fully
---

## The journal

### accounts.journal

Every account is declared at the top, and a rule refuses any account that is not. Card spending goes to `Liabilities:Card`, and the card payment brings it back to zero.

```ledgerlib-journal accounts.journal

```

## Questions

### Where did my money go in February?

**You spent 1,290 USD**, with 1,200 USD for rent and 90 USD for groceries. Paying off January's card charges and moving money to savings leave February's spending unchanged.

```ledgerlib-run one-month
ledgerlib balance -p 2024-02 accounts.journal ^Expenses
```

### What is left on my card?

**You owe 90 USD.** Your February payment cleared the January charges, and the next grocery trip put 90 USD back on the card.

```ledgerlib-run card
ledgerlib register accounts.journal Liabilities:Card
```

### How much do I have after debts?

**You have 9,340 USD after subtracting what you owe.** The report adds checking and savings, then takes off the card balance.

```ledgerlib-run have-and-owe
ledgerlib balance accounts.journal ^Assets ^Liabilities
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
