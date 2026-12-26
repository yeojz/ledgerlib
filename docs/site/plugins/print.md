# print

Provides the `print` report: the transactions a pattern or a period selects, printed back as journal text. A basic feature.

|               |                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                             |
| Needs         | [`accounts`](accounts.md)                                                                                                 |
| Feature pages | [Periods](../features/periods.md), [Filters and sorting](../features/filters.md), [Include lines](../features/include.md) |
| Commands      | [print](../commands/print.md)                                                                                             |

## Reads

Nothing in a journal of its own. It reads the focus journal's transactions in file order, with the transactions of an included part at its include line, and selects them:

- Dates: `-b`, `-e` and `-p` keep the transactions dated in a period. A period here is a span of dates only; an interval is refused.
- Account patterns: words after the file, matched against each posting's account as it is written. A transaction with one matching posting is printed whole.
- Payee patterns: `@PATTERN` words, matched against each transaction's payee. Account patterns and payee patterns are joined by one `and`, with several patterns on one side inside brackets.
- A transaction whose amounts are all zero, or that has no postings, is never printed, as in ledger.

When the journal declares a formatter style with the [`format`](format.md) plugin's options, each transaction is laid out in it; otherwise each is printed exactly as written. `--raw` prints them as written either way. When [`uuid`](uuid.md) is loaded each row carries the transaction's uuid; without it the uuid is `null`. Neither plugin is needed.

## Provides

The `print` command and report. Besides its text, the report returns one row of kind `printed-transaction` for each transaction it prints, with the transaction's uuid and its fields as the [transactions](../commands/transactions.md#read-the-rows) listing gives them, each amount exactly as written, but not its place: the listing alone says where a transaction is.

Asked for a page, with an offset and a limit, the report prints that page of the transactions it selects and counts them all; a page after the first opens with the blank line before its first transaction, so the pages joined in order are the whole text. See [Pages](../commands/mcp-server/reading.md#pages).

## Options

None.

## Rules

None.
