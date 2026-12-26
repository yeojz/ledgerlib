# balancing

Fills in a left-out amount and checks that every transaction adds up to zero. A basic feature.

|               |                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                     |
| Needs         | [`commodities`](commodities.md)                                                                                                                   |
| Feature pages | [Balancing](../features/balancing.md), [Costs](../features/costs.md), [Lot prices](../features/lot-prices.md)                                     |
| Commands      | [balance](../commands/balance.md), [register](../commands/register.md), [lots](../commands/lots.md) and [instruments](../commands/instruments.md) |

## Reads

The postings, amounts, costs and lot prices of each transaction and each periodic transaction. A posting's cost and lot price decide its weight, what it counts for toward the balance.

## Provides

Every posting's amount, with left-out amounts filled in, and its weight. A periodic transaction's postings are answered too.

## Options

None.

## Rules

| Code                                                                          | Default | Floor |
| ----------------------------------------------------------------------------- | ------- | ----- |
| [`balancing/multiple-elided`](../reference/diagnostics.md#balancing)          | error   | none  |
| [`balancing/unfillable`](../reference/diagnostics.md#balancing)               | error   | none  |
| [`balancing/elided-against-lot-price`](../reference/diagnostics.md#balancing) | error   | error |
| [`balancing/unbalanced`](../reference/diagnostics.md#balancing)               | error   | none  |
| [`balancing/implied-cost`](../reference/diagnostics.md#balancing)             | error   | error |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one.
