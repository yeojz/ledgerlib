---
title: Investments and lots
summary: You bought shares at different prices and sold some of them. See what you made on the sale and what your remaining shares are worth.
covered: Fully
---

## The journal

### brokerage.journal

Each purchase opens a lot with its [lot price](../features/lot-prices.md) and date. The sale names each lot it closes, with its sale price as an `@` [cost](../features/costs.md), and posts its gain to `Income:Gains`.

```ledgerlib-journal brokerage.journal

```

## Questions

### How much did I make on the sale?

**You made a realised gain of 350 USD.** The report shows the gain with a minus sign because the journal records it as income.

```ledgerlib-run realised-gain
ledgerlib balance brokerage.journal ^Income:Gains
```

### What did my remaining shares cost?

**The shares you still hold cost 1,600 USD.** The report adds what you paid for the remaining five ACME shares and all 20 BOLT shares.

```ledgerlib-run cost-basis
ledgerlib balance -B brokerage.journal ^Assets:Brokerage
```

### What are my shares worth now?

**They were worth 1,800 USD at the end of June**, 200 USD more than you paid for them. The report uses the latest prices recorded by that date.

```ledgerlib-run market-value
ledgerlib balance -V --now 2024-06-30 brokerage.journal ^Assets:Brokerage
```

## Troubleshooting

### A purchase with the cash left out

What happens when a purchase leaves the cash posting without an amount? ledger would fill it with the shares' own commodity, so ledgerlib refuses it; write the cash amount, as `brokerage.journal` does.

```ledgerlib-run elided exits-1
ledgerlib balance elided.journal
```

## What this journal cannot answer

- The full report of lots. The explorer does not run [lots](../commands/lots.md), which lists each open lot, each sale with the lots it closed and the gain on each; run it on this journal yourself.
- The gain on a sale without writing it. The journal holds the gain only because each sale posts it to `Income:Gains`.
- Today's share prices. ledgerlib does not fetch prices, so every price is a `P` line or a cost written in the journal.

## Differences from ledger

| Case                                                                                                    | ledger                                                                             | ledgerlib                                                       |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [An amount left out beside a lot price](../reference/compatibility.md#elided-amount-beside-a-lot-price) | Fills it with the lot's commodity when another posting has a lot price and no cost | Refuses the transaction as `balancing/elided-against-lot-price` |
| [Lot details after the cost](../reference/compatibility.md#lot-details-after-the-cost)                  | Accepts a lot price, date or note written after the cost                           | Refuses it; write them between the amount and the cost          |
| [Fetching prices](../reference/compatibility.md#not-implemented)                                        | Fetches quotes with `--download`                                                   | Takes prices from the journal                                   |
| [Dates in a `register` row](../reference/compatibility.md#register-dates)                               | Prints them such as `24-Jan-05`                                                    | Prints `2024-01-05`                                             |
