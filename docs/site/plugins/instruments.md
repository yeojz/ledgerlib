# instruments

Reads the terms of a deposit, bill or bond from tags on its account and reports what each placement has earned up to a date. A ledgerlib extension.

|               |                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                     |
| Needs         | [`accounts`](accounts.md), [`balancing`](balancing.md), [`lots`](lots.md), [`prices`](prices.md), [`commodities`](commodities.md) |
| Feature pages | [Dated instruments](../extensions/instruments.md)                                                                                 |
| Commands      | [instruments](../commands/instruments.md)                                                                                         |

## Reads

The `instrument` tag and its terms (`maturity`, `rate`, `day-count`, `compounding`, `payout`, `face`) on `account` directives. An account with missing or unreadable terms is not an instrument. Instruments reads the lots of accounts with terms only, and [`lots`](lots.md) books those accounts alone for it; a journal with no such account reads no lots.

## Provides

The `instruments` command and report, as of `--now` or the current date. It takes account patterns, and `-V` or `-X`; it refuses `-B`. Its rows are an as-of row with the date, then a placement row for each placement; see [instruments](../commands/instruments.md#read-the-rows). When the [`uuid`](uuid.md) plugin is loaded, each placement row names its transaction's uuid.

## Options

None.

## Rules

| Code                                                                              | Default |
| --------------------------------------------------------------------------------- | ------- |
| [`instruments/unknown-kind`](../reference/diagnostics.md#instruments)             | warning |
| [`instruments/invalid-terms`](../reference/diagnostics.md#instruments)            | warning |
| [`instruments/placement-after-maturity`](../reference/diagnostics.md#instruments) | warning |
| [`instruments/placement-before-rate`](../reference/diagnostics.md#instruments)    | warning |
| [`instruments/bill-without-cost`](../reference/diagnostics.md#instruments)        | warning |
| [`instruments/overdrawn`](../reference/diagnostics.md#instruments)                | warning |
