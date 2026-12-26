# commodities

Reads the `commodity` directive and its `format` lines, checks them, and works out how each commodity prints. A basic feature.

|               |                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                |
| Needs         | Nothing                                                                                      |
| Feature pages | [Commodities and amounts](../features/commodities.md), [Valuation](../features/valuation.md) |
| Commands      | None                                                                                         |

## Reads

The `commodity` directives of each journal. A `format` line under one sets that commodity's style; an `alias` line is refused as an error, because ledger reads amounts in the alias as the declared commodity and ledgerlib does not; a `value` line is refused as an error, because ledger values the commodity by it in place of prices and ledgerlib does not; a `default` line is refused as an error, because ledger then converts differently under `-V`; other lines, such as `note`, are kept without meaning. The first declaration of a commodity is the one kept.

The amounts written on each journal's postings, a periodic transaction's among them, in file order, to work out how each commodity prints until a `format` line fixes it.

## Provides

The declared commodities, with their directives, for programs that use the library. No other built-in plugin uses them.

How each commodity prints: before or after the number, with or without a space, with or without a group mark between groups of three digits, in the journal's number format, and how many decimals. It is worked out once per journal from the amounts and the first `format` of each commodity, and the plugins that need it, which the Needs column on [Plugins](index.md) names, print amounts with it.

## Options

None.

## Rules

| Code                                                                               | Default | Floor   |
| ---------------------------------------------------------------------------------- | ------- | ------- |
| [`commodities/missing-commodity-name`](../reference/diagnostics.md#commodities)    | error   | none    |
| [`commodities/invalid-format`](../reference/diagnostics.md#commodities)            | error   | error   |
| [`commodities/format-commodity-mismatch`](../reference/diagnostics.md#commodities) | error   | none    |
| [`commodities/commodity-alias`](../reference/diagnostics.md#commodities)           | error   | error   |
| [`commodities/commodity-value`](../reference/diagnostics.md#commodities)           | error   | warning |
| [`commodities/commodity-default`](../reference/diagnostics.md#commodities)         | error   | warning |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one.
