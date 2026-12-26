# budget

Checks each periodic transaction, a line starting with `~`, for what a budget needs: a period ledgerlib reads, with an interval, and postings that carry only an amount, with at least one written. Provides the `budget` report, which sets each budgeted account's actual amount beside its budget. A basic feature.

|               |                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                        |
| Needs         | [`balancing`](balancing.md), [`accounts`](accounts.md), [`commodities`](commodities.md)                                                              |
| Feature pages | [Periodic transactions](../features/periodic-transactions.md)                                                                                        |
| Commands      | Every command that reads a journal reports its rules; the [budget](../commands/budget.md) command and the MCP server's `budget` tool give the report |

## Reads

The period and postings of each periodic transaction, and the focus journal's postings with their filled-in amounts. When the [`journal-references`](journal-references.md) plugin is loaded, it shows the other end of journal postings under their `Local:@:Remote` name; without it, each posting shows under its own account.

Each periodic transaction budgets its amounts once in each of its intervals, on the interval's first day, so a yearly budget falls whole in its first month. Weeks start on Sunday. One that begins within an interval, such as `~ monthly from 2024-01-15`, budgets on its begin first, then on the first of each month after it.

The report narrows and shapes what it shows:

- Dates: `-b`, `-e` and `-p` give the period, which the report covers exactly. Without one it covers the journal's first to last transaction, each periodic transaction aligned to its own interval, and extends to `--now` only when it is given. It never reads today's date.
- Intervals: `-D`, `-W`, `-M`, `--quarterly` and `-Y`, or an interval word in `-p`, give a block of rows per interval. Without a period, each periodic transaction budgets only over its own span, so a block that its span covers in part shows a partial budget: under `--yearly`, a monthly budget in a journal of January to March shows three months of budget in its year.
- Size: before it builds anything, the report works out the most rows it could give, a total for each block and at most two lines for each account a block holds amounts for. Past 250,000 it refuses the request as an answer too long, and says to ask with account patterns, a shorter period or a longer interval. A daily budget over two accounts reaches that at 50,000 days.
- Account patterns: words after the file select the periodic postings and the postings the report reads. An account is budgeted when any periodic posting names it, whatever the patterns select; a posting counts against the nearest of its account and its ancestors so named, whatever order their periodic transactions are written in, and shows only when the patterns select a periodic posting of that account.
- Budgets in a block: a periodic transaction's span, from its begin and before its end, sets only the budget each block shows, never where a posting counts. A named account none of whose periodic transactions runs in a block shows its spending there against a budget of 0, and every posting of a block counts, before a begin or after an end included. Only a posting with no named account at or above it is unbudgeted.
- Unbudgeted accounts: hidden by default, added with an empty budget under `--add-budget`, or shown alone under `--unbudgeted`; the orchestrator names these `hide`, `add` and `only`. With no periodic transaction every account is unbudgeted: the report is empty by default, and under either flag shows every account against a budget of 0, over the journal's first to last transaction without a period. With patterns that select none of the periodic postings, either flag shows only the accounts no periodic transaction names, over the same days.
- Depth: `--depth N` folds deeper accounts into their ancestor. `--flat` lists accounts by their full names, and is refused beside `--depth`.

It values nothing, sorts nothing and reads no payee pattern.

## Provides

The `budget` report. Besides its text, the report returns report rows of the kinds below, for each interval in turn, or for the whole period without one:

- A budget account row: the account's full name, its depth in the printed tree, the interval's `begin` date and `end` date (the day after its last day), the `actual`, `budget` and `difference` amounts, one per commodity, and the `percent`.
- A budget total row: the same columns for every account of the interval.

An account row is left out of a block when its actual and its budget are both zero there; every block keeps its total row. The difference is the actual less the budget. The percent is the actual as a percent of the budget, rounded half to even to an integer, and `null` for a budget of zero or where the commodities differ. A row sums many transactions, so it carries no uuid. Amounts are each a commodity and a plain decimal quantity, as on every report row.

## Options

None.

## Rules

| Code                                                              | Default | Floor   |
| ----------------------------------------------------------------- | ------- | ------- |
| [`budget/unread-period`](../reference/diagnostics.md#budget)      | error   | none    |
| [`budget/unsupported-period`](../reference/diagnostics.md#budget) | error   | warning |
| [`budget/no-interval`](../reference/diagnostics.md#budget)        | error   | none    |
| [`budget/annotated-posting`](../reference/diagnostics.md#budget)  | error   | none    |
| [`budget/empty-posting`](../reference/diagnostics.md#budget)      | error   | none    |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one.
