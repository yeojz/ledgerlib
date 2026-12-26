---
title: Investments and lots
summary: Shares bought in lots at different prices, a sale that closes some of them, the cost basis, the market value and the realised gain.
covered: Fully
---

## The journal

### brokerage.journal

Each purchase opens a lot with its [lot price](../features/lot-prices.md) and date. The sale names each lot it closes, with its sale price as an `@` [cost](../features/costs.md), and posts its gain to `Income:Gains`.

```ledgerlib-journal brokerage.journal

```

## Questions

### What you hold

How many shares are left? Without a valuation flag the [balance](../commands/balance.md) counts each commodity in its own units, so the sale's 15 shares of `ACME` leave 5.

```ledgerlib-run holdings
ledgerlib balance brokerage.journal ^Assets:Brokerage
```

### What the shares cost

What is the cost basis of what is left? `-B` shows each posting at what it cost, from its lot price, so the 5 `ACME` from the second lot and the 20 `BOLT` count at what was paid for them.

```ledgerlib-run cost-basis
ledgerlib balance -B brokerage.journal ^Assets:Brokerage
```

### What the shares are worth

What are the shares worth at the end of June? `-V` values each commodity at its latest [price](../features/prices.md) on or before `--now`, here the `P` lines of 28 June, `200.00 USD` above their cost.

```ledgerlib-run market-value
ledgerlib balance -V --now 2024-06-30 brokerage.journal ^Assets:Brokerage
```

### The realised gain

How much did the sale make? The gain posted to `Income:Gains` is negative, as income is, and `350.00 USD` is the `300.00 USD` on the first lot and the `50.00 USD` on the second.

```ledgerlib-run realised-gain
ledgerlib balance brokerage.journal ^Income:Gains
```

### Every purchase and sale

What went in and out of the account? The [register](../commands/register.md) shows each lot on its own row, and its running total counts each commodity apart.

```ledgerlib-run history
ledgerlib register brokerage.journal ^Assets:Brokerage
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
