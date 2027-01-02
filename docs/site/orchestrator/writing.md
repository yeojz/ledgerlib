# Writing

An orchestrator built with a store that can write and a `newUuid` function has the write methods as well as the reads. Each write changes the focus journal, given by address, and answers what it wrote.

## Usage

<<< ./examples/writing.ts

It prints:

<<< ./examples/writing.out.txt

- The write methods are `appendTransaction`, `replaceTransaction`, `declareAccount`, `declareCommodity` and `assignUuids`. Without `newUuid` the orchestrator has the reads only.
- A transaction is given as typed fields: `date`, written YYYY-MM-DD, `payee`, and two or more `postings`, each with its `account` and, when it has one, its `amount`. The orchestrator writes it as ledger syntax with a `; UUID:` line, and `output` holds the text it added.
- `cost` and `tags` are optional; [Costs and tags](#costs-and-tags) shows both.
- `written` names the part the write changed, its `version` after the write, and whether the write `changed` it. A write that is already in the journal, such as a declaration made again, answers `changed: false`. An append sent again with the same `uuid` adds nothing, while one without a `uuid` adds a transaction each time.
- `expectedVersion`, a version from an earlier answer, has the write refused unless the journal is still at that version, so a write never overwrites a change it has not read.
- A declaration goes after the last declaration of its kind above the name's first use, or else above the first transaction, since ledger's `--pedantic` refuses a declaration read after a use.
- [Writing to a journal from the MCP server](../commands/mcp-server/writing.md) explains where each write lands and the checks it makes before it saves.

### Costs and tags

A posting can say what was paid for its amount, and a transaction and a posting can each carry tags.

<<< ./examples/writing-costs-and-tags.ts

It prints:

<<< ./examples/writing-costs-and-tags.out.txt

- `cost` is an object with one key: `unit`, the price of one, written `@`, or `total`, the price of the whole amount, written `@@`. It is in another commodity than the amount and never negative, for a refund too: the amount's own sign says which way it goes.
- `tags` is a list of objects, each with a `key` and a `value`. A transaction's tags are written below its uuid line and a posting's below the posting, one to a line, in the order given. A key may repeat, and ledger reads the last value of a key that does.
- A key is one word with no colon at either end. `uuid` and `payee`, in any casing, are refused, because ledger acts on them. Give a transaction's uuid as the request's `uuid` and its payee as `payee`; a posting cannot be given one of its own.
- An append sent again with the same `uuid` is already there only when its costs and tags are the same too, the tags in the same order.
- `replaceTransaction` writes the fields it is given, so a cost or a tag left out is removed. The rows of `transactions` give both as a write takes them: change a field of a row and send the rest back. Check first that the row's `lostOnReplace` is empty: it lists what no field holds, such as a lot annotation or a tag with no value. `beyondFields` lists costs and tags as well, so a program that sends neither back checks that it is empty instead.

## Troubleshooting

- `journal/moved`: the journal is no longer at the version the write expected, as the last call above shows. Read it again, then send the write with its new version.
- `journal/has-errors`: the journal as it would be written has an error, so nothing was written. The answer's line issues, before that request issue in `diagnostics`, are those of the journal as it would have been, or of the journal as it is when the new entry's amounts would not read back in a journal that already has an error.
- `request/unknown-uuid`: `replaceTransaction` names a uuid no transaction of the journal has.
- `request/part-required`: `assignUuids` found transactions without a uuid in more than one part of the journal. Name one with `part`.
- `request/invalid`: a field cannot be written as given, or would make a line, a commodity or a number longer than ledger reads: 4,096 bytes for a line with its ending, 255 for the others. Nothing was written, and the message names the field or the line.
- The MCP server's [writing tools](../commands/mcp-server/writing.md#troubleshooting) give the other refusals a write can answer.
