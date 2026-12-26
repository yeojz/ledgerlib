---
title: A mortgage and its repayments
summary: Borrowing for a home, each repayment split into principal and interest, what is still owed and the interest paid in a year.
covered: Fully
---

## The journal

### mortgage.journal

The loan is a negative balance on `Liabilities:Mortgage`, and each repayment brings it towards zero. Each monthly `1,500.00 USD` is split as the lender's statement splits it, principal to the mortgage and interest to `Expenses:Interest`.

```ledgerlib-journal mortgage.journal

```

## Questions

### What is still owed

How much of the mortgage is left? The [balance](../commands/balance.md) of the mortgage account is what you owe, negative because it is a liability.

```ledgerlib-run owed
ledgerlib balance mortgage.journal ^Liabilities:Mortgage
```

### Each repayment and the balance after it

How has the debt come down? The [register](../commands/register.md)'s running total is the balance after each repayment, and the extra repayment in February goes to principal alone.

```ledgerlib-run repayments
ledgerlib register mortgage.journal ^Liabilities:Mortgage
```

### The interest paid in a year

How much interest did 2024 cost? `-p 2024` limits the balance to the year's [period](../features/periods.md), leaving out the repayments of 2023.

```ledgerlib-run interest-2024
ledgerlib balance -p 2024 mortgage.journal ^Expenses:Interest
```

### The interest month by month

How does the interest change from month to month? `-M` gives a row for each month, and the interest steps down after the extra repayment, as less is owed.

```ledgerlib-run interest-by-month
ledgerlib register -M mortgage.journal ^Expenses:Interest
```

### What you own of the home

How much of the home is yours? The home, at what you paid for it, less the mortgage is your share of it.

```ledgerlib-run equity
ledgerlib balance mortgage.journal ^Assets:Home ^Liabilities:Mortgage
```

## Troubleshooting

### A repayment that does not add up

What happens when the principal and the interest do not add up to the payment? The transaction is refused with the amount it is off by, so copy both parts from the lender's statement again, or leave the payment without an amount.

```ledgerlib-run uneven exits-1
ledgerlib balance repayment.journal
```

## What this journal cannot answer

- When the mortgage will be paid off. There is no forecast, so future repayments are not projected from the past ones.
- The interest from the rate. ledgerlib does not work out interest, so each repayment's split is copied from the lender's statement.
- Whether the balance matches the lender's statement on a date. ledgerlib does not read a balance written after `=` on a posting, so compare the mortgage's register with the statement instead.

## Differences from ledger

| Case                                                                                 | ledger                                       | ledgerlib                              |
| ------------------------------------------------------------------------------------ | -------------------------------------------- | -------------------------------------- |
| [A balance after `=` on a posting](../reference/compatibility.md#balance-assertions) | Checks the account's balance, or fills it in | Refuses it as `syntax/unexpected-text` |
| [Forecasting](../reference/compatibility.md#budget-flags)                            | Reads `--forecast`                           | Does not read it                       |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)            | Prints them such as `24-Jan-05`              | Prints `2024-01-05`                    |
