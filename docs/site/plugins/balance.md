# balance

Provides the `balance` report: the total of each account and the accounts above it. A basic feature.

|               |                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                                 |
| Needs         | [`balancing`](balancing.md), [`accounts`](accounts.md), [`journal-references`](journal-references.md), [`prices`](prices.md), [`commodities`](commodities.md) |
| Feature pages | [Filters and sorting](../features/filters.md), [Valuation](../features/valuation.md), [Journal references](../extensions/journal-references.md)               |
| Commands      | [balance](../commands/balance.md)                                                                                                                             |

## Reads

Nothing in a journal of its own. It totals the filled-in amounts along the account tree, shows the other end of journal postings, and values amounts with the collected prices. It takes `-V`, `-X`, `-B` and `--now`.

It also narrows and shapes what it totals:

- Dates: `-b`, `-e` and `-p` keep the postings of a span. It reads the span of a period and refuses an interval, which ledger ignores. See [Periods](../features/periods.md).
- Account patterns: words after the file, case-insensitive regular expressions matched anywhere in the full account name.
- Payee patterns: `@PATTERN` words, matched the same way against each transaction's payee, selecting all of its postings. Account patterns and payee patterns are joined by one `and`, with several patterns on one side inside brackets as a pattern group.
- Depth: `--depth N` folds deeper accounts into their ancestor at depth `N`.
- Sort keys: `-S` orders sibling accounts by `total` or `account`, ascending, or descending with a leading `-`.
- Flat list: `--flat` lists each account with postings of its own by its full name, its total rolled up, and `-S` then orders the whole list. It refuses `--depth`.

Patterns, depth and sorting are explained on [Filters and sorting](../features/filters.md).

## Provides

The `balance` command and report. Besides its text, the report returns report rows for `--json`: an account row for each account line (full name, depth as printed, 0 for every line under `--flat`, and amounts), then one total row, which is present even when the text leaves out the total line and has no amounts when the total is zero.

From the second balance of a run, the report keeps what it totalled for the run: each account's totals for the four selections of postings, by dates, payee patterns and `-B`, it used last. Another balance in the same run over one of them, with other account patterns, depth, sorting, `--flat` or valuation, reads no posting. A run's first balance totals only what it shows and keeps nothing. The MCP server keeps a run while its journals are unchanged, so a second question there is answered from it; each command-line run is a run of its own.

## Options

None.

## Rules

None.
