---
title: Monthly budget with envelopes
summary: Compare your spending with your plan and see how much is left for food, rent and fun.
covered: Fully
---

## The journal

### budget.journal

The plan is a periodic transaction starting with `~ monthly`, which every report but `budget` leaves out. The envelopes are accounts under `Assets:Envelopes`, filled from `Unassigned` on payday, and each purchase is paid from its envelope.

```ledgerlib-journal budget.journal

```

## Questions

### Did I stay within budget in February?

**Food went $70 over budget.** The budgeted accounts came in $30 under plan, with a separate $50 gift purchase outside the budget.

```ledgerlib-run february
ledgerlib budget -p 2024-02 budget.journal ^Expenses
```

### How much can I still spend?

**You have $30 left for food and $90 for fun.** The rent envelope is empty, so it drops out of the report.

```ledgerlib-run envelopes
ledgerlib balance budget.journal ^Assets:Envelopes
```

### How did I cover the food overspend?

**You moved $70 from fun to food.** The food envelope went below zero after a grocery trip and came back to $30 after the transfer.

```ledgerlib-run food-envelope
ledgerlib register budget.journal Envelopes:Food
```

## Troubleshooting

### An account only the plan names

What happens when the plan names an account with no `account` line? The plan's accounts are checked like any other, so declare `Assets:Envelopes` above the plan.

```ledgerlib-run undeclared exits-1
ledgerlib budget undeclared.journal ^Expenses
```

## What this journal cannot answer

- Filling the envelopes by itself. ledgerlib does not read ledger's automated transactions, which add postings to each transaction that matches, such as each salary, so each month's fill is a transaction written by hand.
- Envelopes beside the bank account rather than inside it. ledgerlib does not read virtual postings, so the envelopes are the bank account's money split into real accounts, and the bank's own balance is their total.
- Next month's plan against next month's bills. There is no forecast: the budget covers the months the journal has transactions in, or up to `--now`.

## Differences from ledger

| Case                                                                                    | ledger                                                                                     | ledgerlib                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| [The report's period](../reference/compatibility.md#budget-period)                      | Without a period, budgets every month up to today                                          | Budgets the months of the first to the last transaction |
| [Forecasting](../reference/compatibility.md#budget-flags)                               | Reads `--forecast`                                                                         | Does not read it                                        |
| [Automated transactions](../reference/compatibility.md#automated-transactions)          | Adds the postings of a transaction opening with `=` to each later transaction that matches | Refuses the `=` line as `syntax/unexpected-text`        |
| [An account in parentheses or brackets](../reference/compatibility.md#virtual-postings) | Reads it as a virtual posting                                                              | Refuses it as `syntax/unsupported`                      |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)               | Prints them such as `24-Jan-05`                                                            | Prints `2024-01-05`                                     |
