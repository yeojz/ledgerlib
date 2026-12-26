# lots

Books each sale against the purchases it sells, called lots, by the account's booking method, and works out the gain. A ledgerlib extension.

|               |                                                                                         |
| ------------- | --------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out           |
| Needs         | [`accounts`](accounts.md), [`balancing`](balancing.md), [`commodities`](commodities.md) |
| Feature pages | [Lot booking](../extensions/booking.md), [Lot prices](../features/lot-prices.md)        |
| Commands      | [lots](../commands/lots.md)                                                             |

## Reads

The `booking` tag on `account` directives, and the costs, lot prices, dates and notes on postings. An account without the tag uses its nearest parent's method, else `fifo`. An unrecognised value counts as no tag.

## Provides

The open lots and the sales booked against them, with gains, which [`instruments`](instruments.md) builds on, booked the first time something reads them. Checking a journal books only the accounts where a rule can fire, an account booked `strict` and one with a sale that writes a lot price, date or note, so `balance` and `register` on a large journal do not wait for the rest. A `lots` report with account patterns books only the accounts they match, and an account booked once is not booked again for a later question about the same journals. It also provides the `lots` command and report, whose rows are a lot row for each open lot, a disposal row for each sale of a lot, and a realised gain row; see [lots](../commands/lots.md#read-the-rows). When the [`uuid`](uuid.md) plugin is loaded, each row names its transaction's uuid. Asked for a page, with an offset and a limit, the report gives that page of its rows, the realised gain counting as the last, and the part of the text they were rendered into, and how many rows there are in all; later pages of the same request read the lots already booked; see [Pages](../commands/mcp-server/reading.md#pages).

## Options

None.

## Rules

| Code                                                       | Default |
| ---------------------------------------------------------- | ------- |
| [`lots/unknown-booking`](../reference/diagnostics.md#lots) | error   |
| [`lots/ambiguous-sale`](../reference/diagnostics.md#lots)  | error   |
| [`lots/no-matching-lot`](../reference/diagnostics.md#lots) | error   |
