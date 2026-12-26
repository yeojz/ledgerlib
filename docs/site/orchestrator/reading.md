# Reading

An orchestrator answers the reports the command-line tool prints, and the listings of its rules, plugins and journals, each as a response. A read orchestrator needs only a store that can be read, a config and a clock.

## Usage

<<< ./examples/reading.ts

It prints:

<<< ./examples/reading.out.txt

- Each report is a method named for its command: `validate`, `balance`, `register`, `budget`, `lots`, `instruments`, `transactions` and `print`. A request takes the command's patterns and flags as fields, such as `patterns`, `begin`, `end`, `period` and `depth`, which the [commands](../commands/index.md) pages describe.
- `journals` is the journal set, the focus journal first. A journal is read from the store by `address`, or given inline as `source`; an inline journal has no address or version in the answer.
- The answer's `journals` lists each journal as read, with its `version`. A write takes that version as `expectedVersion`, so it is refused if the journal changed after you read it.
- `output` is the report's text and `rows` the rows it was rendered from, each with a `kind`, such as the balance report's `account` and `grand-total` rows. The MCP server's [rows](../commands/mcp-server/reading.md#rows) describe every kind.
- `register`, `transactions`, `print` and `lots` take `offset` and `limit` for a page of their rows. The answer then holds that page's rows and text, and `rowCount`, how many rows the whole report has. A page's running total is the one the whole register shows on that row, and the realised gain is the last row of `lots`, so only the last page holds it.
- A valued report, and `instruments`, read the moment from the request's `now`, written as the command-line tool's `--now` takes it, or else from the orchestrator's clock.
- `rules`, `plugins` and `journalAddresses` take no request. They answer rows and no text: the rules in use, the config then each plugin, and the address of each journal the store holds.

## Troubleshooting

An answer with `ok` false names why in `diagnostics`. Each entry says in `on` which kind it is: a request issue, `on: "request"`, stopped the request and has a `kind`, a `code`, a `subject` and a `message` written for the person reading it; a line issue, `on: "line"`, is a mistake at a line of a journal. The line issues come first. Here a journal is not in the store, and another does not balance:

<<< ./examples/reading-issues.ts

It prints:

<<< ./examples/reading-issues.out.txt

- `journal/missing` means the store holds nothing at that address. `journalAddresses` lists the addresses it does hold.
- `journal/has-errors` means a journal of the set has an error line issue, so the report did not run. `diagnostics` lists each line issue before it, with its journal, line, column, code and message, as [Diagnostics](../reference/diagnostics.md) explains. `validate` is the exception: its line issues are its answer, with `ok` false when one is an error, and no request issue.
- The MCP server's [request issues](../commands/mcp-server/reading.md#request-issues) list the codes a read can answer.
