# format

Reads the formatter style a journal declares in its frontmatter, so that every tool that touches the journal lays it out the same way. A ledgerlib extension: ledger declares no layout and ignores the frontmatter.

|               |                                                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                    |
| Needs         | Nothing                                                                                                                          |
| Feature pages | [Frontmatter](../extensions/frontmatter.md), [Plugin options](../extensions/plugin-options.md)                                   |
| Commands      | [format](../commands/format.md), and the MCP server's [write tools](../commands/mcp-server/writing.md), which write in the style |

## Reads

The journal's own `#ledgerlib option format` lines in its frontmatter. It claims no directive and adds nothing to how a journal is read, checked or reported.

## Provides

The journal's formatter style. The [format](../commands/format.md) command prints the journal in it, the [print](../commands/print.md) command prints each transaction it selects in it, and the write tools lay out the transaction they write in it, with the same posting layout, so a written transaction is already formatted.

## Options

| Option          | Meaning                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `indent`        | Spaces before each posting and note line of a transaction, a whole number from 1 to 8. Default 4.                                                                   |
| `amount-column` | The column each posting amount ends at, the first column of a line being 1, a whole number from 1 to 200. Left out, an amount follows its account after two spaces. |

Only a journal's frontmatter sets these options. A config file that sets them is refused, because one style for a whole run would lay out journals that ask for different ones alike.

## Rules

| Code                                                          | Default |
| ------------------------------------------------------------- | ------- |
| [`format/invalid-option`](../reference/diagnostics.md#format) | error   |
