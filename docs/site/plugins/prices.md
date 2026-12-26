# prices

Collects the prices a journal knows, from `P` directives, costs and lot prices, for `-V` and `-X` to read. A basic feature; reading prices from other journals is a ledgerlib extension.

|               |                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                                                                     |
| Needs         | [`tags`](tags.md), which refuses the `VALUE` tags that would override prices; a config that loads `prices` without it is refused                                                                  |
| Feature pages | [Prices](../features/prices.md), [Valuation](../features/valuation.md), [Costs](../features/costs.md), [Lot prices](../features/lot-prices.md), [Plugin options](../extensions/plugin-options.md) |
| Commands      | [balance](../commands/balance.md), [register](../commands/register.md) and [instruments](../commands/instruments.md), through the plugins that value amounts                                      |

## Reads

The `P` directives and the prices postings record. A cost, fixated or not, records its price on the transaction's date; a lot price with no cost records itself; a fixated lot price `{=PRICE}` records nothing, even beside a cost. It also reads the `P` lines, and only those, of journals named in its `from` option, a line `#ledgerlib option prices from [...]`.

## Provides

A table that says which price applies for a commodity at a moment.

## Options

| Option | Meaning                                                                          |
| ------ | -------------------------------------------------------------------------------- |
| `from` | Journals in the set whose `P` lines count as prices, besides this journal's own. |

Only a journal's frontmatter sets `from`. A config file that sets it is refused, because every journal would read the same list and the price journal would name itself.

## Rules

| Code                                                                  | Default |
| --------------------------------------------------------------------- | ------- |
| [`prices/self-price`](../reference/diagnostics.md#prices)             | error   |
| [`prices/invalid-option`](../reference/diagnostics.md#prices)         | error   |
| [`prices/unknown-price-journal`](../reference/diagnostics.md#prices)  | error   |
| [`prices/repeated-price-journal`](../reference/diagnostics.md#prices) | error   |
| [`prices/price-journal-is-self`](../reference/diagnostics.md#prices)  | error   |
