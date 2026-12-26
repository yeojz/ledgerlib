---
title: Shared expenses with flatmates
summary: Bills split between flatmates, what each one owes you and what you owe them, and settling up.
covered: Fully
---

## The journal

### shared.journal

You share a flat with two flatmates, named by their rooms, and split each bill three ways. What a flatmate owes you goes to their account under `Assets:Receivable`, and your share of a bill they paid goes to their account under `Liabilities:Payable`.

```ledgerlib-journal shared.journal

```

## Questions

### Who owes what

Who still owes you, and whom do you owe? The [balance](../commands/balance.md) of both groups nets them: room 3 owes you `$540.00` less the `$20.00` you owe it, and room 2 is left out because it settled.

```ledgerlib-run who-owes
ledgerlib balance shared.journal ^Assets:Receivable ^Liabilities:Payable
```

### One flatmate's account

What passed between you and room 2? An account pattern matches anywhere in the name, so `Room2` picks out both its accounts, and the [register](../commands/register.md)'s running total returns to `0` when it settles.

```ledgerlib-run room-2
ledgerlib register shared.journal Room2
```

### Your own share of the bills

What did the flat cost you? Only your share of each bill is posted to an [account](../features/accounts.md) under `Expenses`, so its balance is what you spent, whoever paid the bill.

```ledgerlib-run my-share
ledgerlib balance shared.journal ^Expenses
```

### How a settlement is written

How did room 2 settle up? A word starting with `@` is a payee pattern, and [print](../commands/print.md) shows the one transfer that clears both of its accounts.

```ledgerlib-run settlement
ledgerlib print shared.journal @settles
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
