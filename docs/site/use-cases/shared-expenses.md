---
title: Shared expenses with flatmates
summary: Keep track of rent, groceries and bills when different flatmates pay, and see who's settled up.
covered: Fully
---

## The journal

### shared.journal

You share a flat with two flatmates, named by their rooms, and split each bill three ways. What a flatmate owes you goes to their account under `Assets:Receivable`, and your share of a bill they paid goes to their account under `Liabilities:Payable`.

```ledgerlib-journal shared.journal

```

## Questions

### Who still owes me?

**Room 3 owes you $520.** They owe you $540 for rent and groceries, and you owe them $20 for your share of the internet bill.

```ledgerlib-run who-owes
ledgerlib balance shared.journal ^Assets:Receivable ^Liabilities:Payable
```

### Has Room 2 settled up?

**Yes.** They paid you $510 after deducting the $30 you owed them for power, clearing what you owed each other.

```ledgerlib-run room-2
ledgerlib register shared.journal Room2
```

### What did the flat cost me?

**Your share of the month's bills was $590.** That includes your share of each bill regardless of who paid it.

```ledgerlib-run my-share
ledgerlib balance shared.journal ^Expenses
```

## Troubleshooting

### A share written as a virtual posting

What happens to an account in parentheses, which ledger reads as a virtual posting? ledgerlib refuses it, so write each share as a plain posting of a transaction that [balances](../features/balancing.md), as `shared.journal` does.

```ledgerlib-run virtual exits-1
ledgerlib balance virtual.journal
```

### Shares that do not add up to the bill

What happens when the shares and the payment differ? The transaction is refused with the amount it is off by, so correct a share, or leave the payment without an amount so it takes up the rest.

```ledgerlib-run uneven exits-1
ledgerlib balance uneven.journal
```

## What this journal cannot answer

- Splitting each bill by itself. ledgerlib does not read ledger's automated transactions, which could add each flatmate's share to every bill that matches, so each share is written by hand.
- Importing a bank's or card's CSV file. ledgerlib has no command like ledger's `convert`, so each transaction is typed by hand or added by an assistant through the [MCP server's writing tools](../commands/mcp-server/writing.md).
- Whether your tally matches a flatmate's on a date. ledgerlib does not read a balance written after `=` on a posting, so compare the flatmate's register with their tally instead.
- What the flatmates owe each other. The journal holds your accounts only, so room 3's share of the power bill that room 2 paid is not in it.

## Differences from ledger

| Case                                                                                    | ledger                                                                                     | ledgerlib                                        |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| [An account in parentheses or brackets](../reference/compatibility.md#virtual-postings) | Reads it as a virtual posting                                                              | Refuses it as `syntax/unsupported`               |
| [Automated transactions](../reference/compatibility.md#automated-transactions)          | Adds the postings of a transaction opening with `=` to each later transaction that matches | Refuses the `=` line as `syntax/unexpected-text` |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)               | Prints them such as `24-Jan-05`                                                            | Prints `2024-01-05`                              |
| [The layout of `print`](../reference/compatibility.md#print-layout)                     | Rewrites each transaction in its own layout                                                | Prints each transaction as written               |
| [A balance after `=` on a posting](../reference/compatibility.md#balance-assertions)    | Checks the account's balance, or fills it in                                               | Refuses it as `syntax/unexpected-text`           |
| [Importing a CSV file](../reference/compatibility.md#not-implemented)                   | Prints transactions from a bank's CSV file with `convert`                                  | Has no `convert` command                         |
