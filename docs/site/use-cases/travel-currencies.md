---
title: Travel in other currencies
summary: You pay for a trip in euros and yen, using cash and a card. Work out what it cost in dollars.
covered: Fully
---

## The journal

### trip.journal

Your home currency is `USD`, and each card charge abroad and the euros bought at the counter record what they cost in it with `@@` or `@` [costs](../features/costs.md). [Prices](../features/prices.md) on `P` lines value each currency at the start and the end of May.

```ledgerlib-journal trip.journal

```

## Questions

### What did the trip cost in dollars?

**The trip cost 546 USD at purchase-date rates.** The running total adds each purchase at the price in effect on its date.

```ledgerlib-run each-day
ledgerlib register -X USD --now 2024-05-31 trip.journal ^Expenses:Trip
```

### What will show up on my card?

**The card was charged 491 USD.** The journal records what the card billed for the hotel, rail pass and noodle bar.

```ledgerlib-run card
ledgerlib register trip.journal Liabilities:Card
```

### What if I use the month-end rates?

**The same purchases come to 558 USD at the end of May.** That report values all the spending at one date, using the latest prices on or before it.

```ledgerlib-run home-currency
ledgerlib balance -X USD --now 2024-05-31 trip.journal ^Expenses:Trip
```

## Troubleshooting

### A charge in two currencies without a cost

What happens when a charge is written in euros and the card's posting in dollars, with no cost between them? ledgerlib refuses it rather than guess the rate, so write the cost on the foreign posting, such as `30.00 EUR @@ 33.00 USD`.

```ledgerlib-run no-cost exits-1
ledgerlib balance card.journal
```

## What this journal cannot answer

- Today's exchange rates. ledgerlib does not fetch prices, so every rate is a `P` line or a cost written in the journal.
- Keeping euros as euros while converting the rest. `-X` takes one commodity, so every amount a price reaches is converted to it.
- Importing a bank's or card's CSV file. ledgerlib has no command like ledger's `convert`, so each transaction is typed by hand or added by an assistant through the [MCP server's writing tools](../commands/mcp-server/writing.md).
- Whether the card matches its statement on a date. ledgerlib does not read a balance written after `=` on a posting, so compare the card's register with the statement instead.

## Differences from ledger

| Case                                                                                 | ledger                                                                             | ledgerlib                                           |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| [A cost between two commodities](../reference/compatibility.md#inferred-cost)        | Infers a cost when two commodities balance with none written                       | Refuses the transaction as `balancing/implied-cost` |
| [Revalued rows](../reference/compatibility.md#revalued-and-adjustment-rows)          | Adds a `<Revalued>` row to a register under `-X` at each price date and at `--now` | Prints none                                         |
| [Exchange to one commodity](../reference/compatibility.md#exchange-to-one-commodity) | `-X` takes a comma list of commodities                                             | `-X` takes one commodity                            |
| [Fetching prices](../reference/compatibility.md#not-implemented)                     | Fetches quotes with `--download`                                                   | Takes prices from the journal                       |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)            | Prints them such as `24-Jan-05`                                                    | Prints `2024-01-05`                                 |
| [A balance after `=` on a posting](../reference/compatibility.md#balance-assertions) | Checks the account's balance, or fills it in                                       | Refuses it as `syntax/unexpected-text`              |
| [Importing a CSV file](../reference/compatibility.md#not-implemented)                | Prints transactions from a bank's CSV file with `convert`                          | Has no `convert` command                            |
