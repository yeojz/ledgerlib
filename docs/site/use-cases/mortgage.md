---
title: A mortgage and its repayments
summary: See how much you still owe after each payment and what an extra repayment did to your mortgage balance.
covered: Fully
---

## The journal

### mortgage.journal

The loan is a negative balance on `Liabilities:Mortgage`, and each repayment brings it towards zero. Each monthly `1,500.00 USD` is split as the lender's statement splits it, principal to the mortgage and interest to `Expenses:Interest`.

```ledgerlib-journal mortgage.journal

```

## Questions

### How much do I still owe?

**You still owe 232,438 USD.** The report shows it with a minus sign because the mortgage is a liability.

```ledgerlib-run owed
ledgerlib balance mortgage.journal ^Liabilities:Mortgage
```

### What did the extra payment change?

**The extra 5,000 USD February payment cut what you owed from 238,494 USD to 233,494 USD.** The entire payment went towards the amount borrowed.

```ledgerlib-run repayments
ledgerlib register mortgage.journal ^Liabilities:Mortgage
```

### How much interest did I pay in 2024?

**You paid 2,940 USD in interest on the 2024 repayments recorded here.** The report adds the interest portion of each recorded payment that year.

```ledgerlib-run interest-2024
ledgerlib balance -p 2024 mortgage.journal ^Expenses:Interest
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
