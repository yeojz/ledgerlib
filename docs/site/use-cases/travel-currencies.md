---
title: Travel in other currencies
summary: A trip paid in euros and yen, with cash bought abroad, card charges and its cost in your home currency.
covered: Fully
---

## The journal

### trip.journal

Your home currency is `USD`, and each card charge abroad and the euros bought at the counter record what they cost in it with `@@` or `@` [costs](../features/costs.md). [Prices](../features/prices.md) on `P` lines value each currency at the start and the end of May.

```ledgerlib-journal trip.journal

```

## Questions

### What the trip cost in each currency

What did the trip cost, as it was paid? Without a valuation flag the [balance](../commands/balance.md) keeps each currency apart, so euros and yen are added up separately.

```ledgerlib-run as-paid
ledgerlib balance trip.journal ^Expenses:Trip
```

### The trip in your home currency

What did the trip cost in dollars? `-X USD` gives each amount its [value](../features/valuation.md) at the latest price on or before `--now`, here the end of May.

```ledgerlib-run home-currency
ledgerlib balance -X USD --now 2024-05-31 trip.journal ^Expenses:Trip
```

### Each purchase at the price of its day

What did each purchase cost in dollars on the day? The [register](../commands/register.md) values each row at its own date, so the total is `12.00 USD` below the balance above, which used the end of May's dearer euro and cheaper yen.

```ledgerlib-run each-day
ledgerlib register -X USD --now 2024-05-31 trip.journal ^Expenses:Trip
```

### What the card billed

What will the card statement show? Each charge on the card is in dollars, because the `@@` cost on each foreign purchase is what the card billed.

```ledgerlib-run card
ledgerlib register trip.journal Liabilities:Card
```

### Cash left over and what it is worth

What do you have left after the trip? The `150.00 EUR` of cash left is worth `180.00 USD` at the end of May's price, against the `165.00 USD` it cost at the counter.

```ledgerlib-run left-over
ledgerlib balance -X USD --now 2024-05-31 trip.journal ^Assets ^Liabilities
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
