# uuid

Reads the `uuid` tag on a transaction and checks that each transaction is named once. A ledgerlib extension on a tag ledger also reads.

|               |                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                         |
| Needs         | [`tags`](tags.md); a config that loads `uuid` without it is refused                                                   |
| Feature pages | [uuid](../commands/uuid.md)                                                                                           |
| Commands      | [uuid](../commands/uuid.md), which adds the uuids this plugin checks, and [transactions](../commands/transactions.md) |

## Reads

The `; UUID: <value>` tag on each transaction, with the key in any casing, or the same tag written typed with its value in quotes, `; UUID:: "<value>"` or `; UUID:: '<value>'`. The value is any text and is compared exactly, letter for letter, such as `3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b`, so `; uuid:: "ab"` and `; uuid: ab` are the same uuid; the `uuid` command and the MCP server write a random lowercase version 4 uuid, unless a program gives the server one of its own for a transaction it appends. A uuid given that way is any one line of text with no space at either end that reads back as itself, such as a receipt number; the plugin reads it by one rule that every writer follows. A transaction's uuid is its last `uuid` tag, the one ledger reads; the earlier ones are ignored and flagged by a rule below. A `uuid` tag on a posting names nothing and is ignored. A typed `uuid` tag whose value is anything but one quoted string, such as `; uuid:: 42` or an unquoted uuid, is not read, because ledger works the value out as a sum or a name and may read a different uuid. Nor is a `uuid` tag with no value (`:uuid:`, `; uuid:`, `; uuid:: ""`). See the rule below.

## Provides

For each journal, a lookup from a uuid to the transaction that holds it, so another plugin, or the MCP server's `replace_transaction` tool, can find a transaction by its uuid. It tells a uuid no transaction holds from one that several transactions hold, and reads a transaction's last uuid line, the one ledger reads, wherever it asks for a transaction's uuid. A uuid identifies a transaction and never orders anything.

## Reports

`transactions` lists the transactions of the journal you run it on, in file order, as report rows of kind `transaction`, and as text with one line each. It takes no arguments. Each row has the transaction's `uuid` (`null` when it has none), its `line` (the line of its date line), and the fields a write takes: the `date` written YYYY-MM-DD, the `status`, `code`, `payee`, `note` and `tags`, and the `postings`, each with the `account`, the `amount` exactly as written as a commodity and a quantity, the `cost`, the `note` and the `tags`. `lostOnReplace` lists what the transaction holds that those fields cannot, such as a lot annotation or a tag with no value. `beyondFields` also lists a cost and a tag with a value, for a program that sends neither back. [Writing to a journal](../commands/mcp-server/writing.md#a-worked-run) shows its answer on a small journal, and [Rows](../commands/mcp-server/reading.md#rows) lists its fields.

Asked for a page, with an offset and a limit, it gives that page of the transactions and how many there are in all; see [Pages](../commands/mcp-server/reading.md#pages).

It is how to find the uuid of the transaction you want to replace. The [`transactions`](../commands/transactions.md) command and the MCP server's `transactions` tool answer with this report.

The `register`, `lots`, `instruments` and `print` reports read a transaction's uuid from this plugin when it is loaded, and give `null` when it is not, so a config may leave it out without leaving them out; their rows then cannot tell a transaction without a uuid from one this plugin was not there to read. With it left out its rules are off too: a journal with two transactions of the same uuid, or a `uuid` tag with no value, reads clean.

## Options

None.

## Rules

| Code                                                         | Default | Floor |
| ------------------------------------------------------------ | ------- | ----- |
| [`uuid/repeated-uuid-tag`](../reference/diagnostics.md#uuid) | error   | none  |
| [`uuid/duplicate-uuid`](../reference/diagnostics.md#uuid)    | error   | error |
| [`uuid/shared-uuid`](../reference/diagnostics.md#uuid)       | warning | none  |
| [`uuid/unread-uuid-tag`](../reference/diagnostics.md#uuid)   | error   | error |
| [`uuid/posting-uuid`](../reference/diagnostics.md#uuid)      | warning | none  |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one. For the same reason a config cannot turn this plugin off, unless a plugin it imports takes its name.
