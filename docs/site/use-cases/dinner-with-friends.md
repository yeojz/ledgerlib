---
title: Split dinner with friends
summary: You pay for dinner, Alex covers the taxi and Sam pays you back the next morning. See what is left to settle.
covered: Fully
---

## The journal

### Dinner, the taxi and a repayment

Four friends split a $120 dinner and a $24 taxi equally. You paid for dinner, Alex paid for the taxi, and this journal tracks the shares and repayments that involve you.

```ledgerlib-journal dinner.journal

```

## Questions

### Who still owes me?

**Alex owes you $24 and Jo owes you $30.** Your $6 share of the taxi reduces what Alex owes for dinner, and Sam has already paid.

```ledgerlib-run who-owes
ledgerlib balance --flat dinner.journal ^Assets:Owed
```

### What did I spend?

**Your share was $36.** Dinner cost you $30 and the taxi cost you $6.

```ledgerlib-run my-share
ledgerlib balance --flat dinner.journal ^Expenses
```

### Has Sam paid me back?

**Yes.** Sam owed you $30 after dinner, and the repayment brings that balance to zero.

```ledgerlib-run sam
ledgerlib register dinner.journal Owed:Sam
```

## What this journal cannot answer

- What Alex's other passengers owe for the taxi. This is your journal, so it records your share and what your friends owe you.
- How to split a new bill automatically. Work out the shares and enter the amounts when writing each transaction.

## Differences from ledger

| Case                                                                           | ledger                                          | ledgerlib                |
| ------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------ |
| [Automated transactions](../reference/compatibility.md#automated-transactions) | Adds postings to transactions that match a rule | Enter each share by hand |
| [Dates in a register row](../reference/compatibility.md#register-dates)        | Prints dates such as `24-Jun-08`                | Prints `2024-06-08`      |
