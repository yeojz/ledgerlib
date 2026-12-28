---
title: Subscriptions and recurring bills
summary: Check which subscriptions charged this month and spot a missed payment or a price increase.
covered: Fully
---

## The journal

### subscriptions.journal

Each service has an account under `Expenses:Subs`, and `~ monthly` and `~ yearly` say what each should cost. A media bundle charges music and video together from December 2023, and in March storage did not charge and the bundle's video cost more.

```ledgerlib-journal subscriptions.journal

```

## Questions

### Which bills changed in March?

**No storage charge was recorded, and video cost $18 against a plan of $15.** The report shows actual, planned, difference and percentage of plan, in that order.

```ledgerlib-run march
ledgerlib budget -p 2024-03 --flat subscriptions.journal ^Expenses
```

### When did video get more expensive?

**Video went from $15 to $18 in March.** Its history shows the same $15 charge in each of the three months before that.

```ledgerlib-run video
ledgerlib register subscriptions.journal Video
```

### How much did I spend this quarter?

**You spent $96 on subscriptions from January through March.** The $3 increase for video was offset by the missing $3 storage charge.

```ledgerlib-run quarter
ledgerlib budget -p "from 2024-01 to 2024-04" subscriptions.journal ^Expenses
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
