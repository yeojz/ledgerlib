# Writing

An orchestrator built with a store that can write and a `newUuid` function has the write methods as well as the reads. Each write changes the focus journal, given by address, and answers what it wrote.

## Usage

<<< ./examples/writing.ts

It prints:

<<< ./examples/writing.out.txt

- The write methods are `appendTransaction`, `replaceTransaction`, `declareAccount`, `declareCommodity` and `assignUuids`. Without `newUuid` the orchestrator has the reads only.
- A transaction is given as typed fields: `date`, written YYYY-MM-DD, `payee`, and two or more `postings`, each with its `account` and, when it has one, its `amount`. The orchestrator writes it as ledger syntax with a `; UUID:` line, and `output` holds the text it added.
- `written` names the part the write changed, its `version` after the write, and whether the write `changed` it. A write that is already in the journal, such as a declaration made again, answers `changed: false`. An append sent again with the same `uuid` adds nothing, while one without a `uuid` adds a transaction each time.
- `expectedVersion`, a version from an earlier answer, has the write refused unless the journal is still at that version, so a write never overwrites a change it has not read.
- A declaration goes after the last declaration of its kind above the name's first use, or else above the first transaction, since ledger's `--pedantic` refuses a declaration read after a use.
- [Writing to a journal from the MCP server](../commands/mcp-server/writing.md) explains where each write lands and the checks it makes before it saves.

## Troubleshooting

- `journal/moved`: the journal is no longer at the version the write expected, as the last call above shows. Read it again, then send the write with its new version.
- `journal/has-errors`: the journal as it would be written has an error, so nothing was written. The answer's line issues, before that request issue in `diagnostics`, are those of the journal as it would have been, or of the journal as it is when the new entry's amounts would not read back in a journal that already has an error.
- `request/unknown-uuid`: `replaceTransaction` names a uuid no transaction of the journal has.
- `request/part-required`: `assignUuids` found transactions without a uuid in more than one part of the journal. Name one with `part`.
- The MCP server's [writing tools](../commands/mcp-server/writing.md#troubleshooting) give the other refusals a write can answer.
