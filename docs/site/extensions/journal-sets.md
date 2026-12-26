# Journal sets

Load several journals in one run and choose which one the report is about.

Provided by [`journal-references`](../plugins/journal-references.md) and [`prices`](../plugins/prices.md).

## Features

### Naming the journals

Repeat `-j name=path`; a bare file is a set of one, named after the file without its extension.

Full journal: `cash.journal`

```text
2024-01-01 Opening balance
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-20 Groceries
    Expenses:Groceries    50.00 USD
    Assets:Bank:Checking
```

Full journal: `savings.journal`

```text
2024-01-01 Opening balance
    Assets:Bank:Savings    5,000.00 USD
    Equity:Opening
```

```sh
ledgerlib balance -j cash=cash.journal -j savings=savings.journal
```

```text
          950.00 USD  Assets:Bank:Checking
       -1,000.00 USD  Equity:Opening
           50.00 USD  Expenses:Groceries
--------------------
                   0
```

A journal gets its name from the set, never from the file. Names are case-sensitive and follow the rules on [Commands](../commands/index.md).

### The focus journal

The first journal is the focus journal and the reports are about it. The others supply the other end of its [journal references](journal-references.md) and the price journals it names in [plugin options](plugin-options.md). Every journal in the set is still checked, and an error in any of them stops the report.

## Troubleshooting

The usage errors for `-j`, such as a missing file or a name used twice, are listed on [Commands](../commands/index.md). They exit with status 2.

| Message                                                    | What to do              |
| ---------------------------------------------------------- | ----------------------- |
| `format prints one journal, so it does not take --journal` | Give `format` one file. |

## Differences from ledger

| Case                                                                                    | ledger           | ledgerlib                                                        |
| --------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| [Several journals read together](../reference/compatibility.md#what-the-extensions-add) | No journal sets. | `-j name=path` builds a set, and the first journal is the focus. |
