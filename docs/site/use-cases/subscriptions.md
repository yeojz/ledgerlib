---
title: Subscriptions and recurring bills
summary: What each recurring charge should cost, and which charges ran each month, were missed or rose.
covered: Fully
---

## The journal

### subscriptions.journal

Each service has an account under `Expenses:Subs`, and `~ monthly` and `~ yearly` say what each should cost. A media bundle charges music and video together from December 2023, and in March storage did not charge and the bundle's video cost more.

```ledgerlib-journal subscriptions.journal

```

## Questions

### Which charges ran each month

Which services charged in each month? `register -M` adds up each account's charges by month, with a running total across them.

```ledgerlib-run by-month
ledgerlib register -M subscriptions.journal ^Expenses:Subs
```

### One month against what it should cost

How did March's charges compare with the plan? Storage shows `0` against `$3.00`, video ran to 120% of its budget, and `--flat` names each service in full.

```ledgerlib-run march
ledgerlib budget -p 2024-03 --flat subscriptions.journal ^Expenses
```

### The quarter against what it should cost

How did the first three months of 2024 add up? `-p` leaves out December's bundle charge, and ledger without a period budgets every month up to today; with one, the two agree.

```ledgerlib-run quarter
ledgerlib budget -p "from 2024-01 to 2024-04" subscriptions.journal ^Expenses
```

### One service's history

What did video cost? An account pattern matches anywhere in the name, so `Video` picks out the video postings of each bundle charge.

```ledgerlib-run video
ledgerlib register subscriptions.journal Video
```

### The year's total

What did the subscriptions cost in 2024? `-p 2024` limits the balance to the year, leaving out December 2023's bundle charge.

```ledgerlib-run year
ledgerlib balance -p 2024 subscriptions.journal ^Expenses
```

### Charges from one payee

What does the media bundle cost? Its charges post to two accounts, so join the account pattern and the payee pattern `@Bundle` with `and`.

```ledgerlib-run payee
ledgerlib balance subscriptions.journal ^Expenses and @Bundle
```

## Troubleshooting

### An account and a payee side by side

What happens to an account pattern and a payee pattern without `and`? They are refused, because ledger reads them as either one matching, so put `and` between them.

```ledgerlib-run side-by-side exits-2 first-line
ledgerlib balance subscriptions.journal ^Expenses @Bundle
```

## What this journal cannot answer

- When the next charge is due. There is no forecast of future charges from the periodic transactions.
- Which charges are missing without reading the report. A missed charge shows as an actual of 0 against its budget, and nothing warns of it.

## Differences from ledger

| Case                                                                      | ledger                                                                           | ledgerlib                                               |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [The report's period](../reference/compatibility.md#budget-period)        | Without a period, budgets every month up to today                                | Budgets the months of the first to the last transaction |
| [Forecasting](../reference/compatibility.md#budget-flags)                 | Reads `--forecast`                                                               | Does not read it                                        |
| [Query words](../reference/compatibility.md#query-language)               | Reads an account pattern and a payee pattern side by side as either one matching | Refuses them; write `and` between them                  |
| [Dates in a `register` row](../reference/compatibility.md#register-dates) | Prints them such as `24-Jan-05`                                                  | Prints `2024-01-05`                                     |
