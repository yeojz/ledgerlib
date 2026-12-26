# register

Provides the `register` report: one row per posting, with a running total, or one row per interval and account. A basic feature.

|               |                                                                                                                                                                                    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                                                      |
| Needs         | [`balancing`](balancing.md), [`accounts`](accounts.md), [`journal-references`](journal-references.md), [`prices`](prices.md), [`commodities`](commodities.md)                      |
| Feature pages | [Periods](../features/periods.md), [Filters and sorting](../features/filters.md), [Valuation](../features/valuation.md), [Journal references](../extensions/journal-references.md) |
| Commands      | [register](../commands/register.md)                                                                                                                                                |

## Reads

Nothing in a journal of its own. It lists the filled-in amounts, shows the other end of journal postings, and values amounts with the collected prices. It takes `-V`, `-X`, `-B` and `--now`. When [`uuid`](uuid.md) is loaded each posting row carries the uuid of its transaction; without it the uuid is `null`, as for a transaction that has none.

It also narrows and shapes what it lists:

- Dates: `-b`, `-e` and `-p` keep the postings of a period, and the running total starts again at its begin date. See [Periods](../features/periods.md).
- Intervals: `-D`, `-W`, `-M`, `--quarterly` and `-Y`, or an interval word in `-p`, group the postings into one row per interval and account.
- Account patterns: words after the file, case-insensitive regular expressions matched anywhere in the full account name.
- Payee patterns: `@PATTERN` words, matched the same way against each transaction's payee, selecting all of its postings. Account patterns and payee patterns are joined by one `and`, with several patterns on one side inside brackets as a pattern group.
- Depth: `--depth N` shows each posting under its account name cut to `N` segments, and merges one transaction's postings to the same folded account into one row.
- Sort keys: `-S` orders the rows by `date`, `amount`, `payee` or `account` (with an interval, `amount` or `account`), ascending, or descending with a leading `-`, before the running total is added.

Patterns, depth and sorting are explained on [Filters and sorting](../features/filters.md).

## Provides

The `register` command and report. Besides its text, the report returns report rows for `--json`, of the kinds below:

- A posting row, for a report without an interval: the date, payee and uuid of the transaction (`null` when it has none or `uuid` is not loaded), the account, the amounts, and the running total after them.
- A period row, for a report with an interval: the `begin` date, the `end` date (the day after the interval's last day), the account, the amounts and the running total.

Amounts are each a commodity and a plain decimal quantity without group marks, given in full when its decimals end and never with fewer places than the text shows; a value whose decimals never end is rounded at the decimals cap with its exact `fraction` beside it. See [register](../commands/register.md#read-the-rows).

Asked for a page, with an offset and a limit, the report gives that page of its rows, each with the running total the whole register shows there, and how many rows there are in all. It keeps a register index for the run, built by the first page of each request, so later pages start from the running total nearest them; see [Pages](../commands/mcp-server/reading.md#pages).

## Options

None.

## Rules

None.
