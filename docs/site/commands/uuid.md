# uuid

Give every transaction that has no uuid one, and print the whole journal.

| Plugin                       | Role                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| [`uuid`](../plugins/uuid.md) | Reads the uuid tag and checks that no two transactions share a uuid.                               |
| [`tags`](../plugins/tags.md) | Reads the tag forms, and accepts the `tag UUID` declaration that ledger asks for in strict checks. |

The command reads the journal with the journal reader and adds the missing lines; it does not load plugins or read a config. The plugins above give the tag its meaning in the reports.

## Usage

```sh
ledgerlib uuid <file>
```

A uuid is a label, such as `3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b`, written as a `; UUID:` line under a transaction's date line. It tells one transaction from another, so a program or a note elsewhere can point at it even after the transaction is edited or moved. It never orders anything: transactions stay in the order the file has them.

ledger gives the line the same meaning. It treats the value as the transaction's identity, reads the key in any casing (`UUID`, `uuid`, `Uuid`) and compares values exactly, letter for letter, whatever they look like. ledgerlib reads it the same way.

The journal must be saved as UTF-8: a file holding other bytes, such as an `é` saved as Latin-1, is refused with status 1 and nothing printed, so its bytes are never printed back changed.

`uuid` prints the journal with a new `; UUID: <random uuid>` line, a random version 4 uuid in lowercase such as `3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b`, under every transaction that has no uuid line in any casing, placed directly under the date line and indented like the first indented line of that transaction. Every other byte is unchanged: spacing, comments, blank lines and line endings. A transaction that already has a uuid is left as it is. So is a transaction that carries a `uuid` tag in any form or casing, even one ledgerlib does not read (`; uuid:: 42`, `:uuid:`, a bare `; uuid:`): adding a second line beside it would leave ledger and ledgerlib reading different uuids. Fix it first, as the [`uuid/unread-uuid-tag`](../reference/diagnostics.md#uuid) error says. The key is written in capitals because that is how ledger's manual and its `convert` command spell it.

### Add the missing uuids

Full journal: `household.journal`

```text
tag UUID

2024-01-01 * Opening balance
    ; UUID: 3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-05 * Example Grocer
    ; paid with the weekly voucher
    Expenses:Food    42.00 USD
    Assets:Bank:Checking

2024-01-09 Example Utility
  Expenses:Utilities    60.00 USD
  Assets:Bank:Checking
```

```sh
ledgerlib uuid household.journal
```

```text
tag UUID

2024-01-01 * Opening balance
    ; UUID: 3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-05 * Example Grocer
    ; UUID: ea567049-3043-4908-853b-fc0a9bcf607c
    ; paid with the weekly voucher
    Expenses:Food    42.00 USD
    Assets:Bank:Checking

2024-01-09 Example Utility
  ; UUID: 66c09fd1-100c-4d3f-b294-4da64687e4c2
  Expenses:Utilities    60.00 USD
  Assets:Bank:Checking
```

The first transaction keeps the uuid it had. The other two get a new one, written with the same indentation as the lines under them: four spaces for the second, two for the third. The new values are random, so yours will differ.

### Write the result to the file

`uuid` prints and never edits the file. Let the shell write a new file, and replace the original only once the command has succeeded:

```sh
ledgerlib uuid household.journal > household.new && mv household.new household.journal
```

Never redirect onto the file you are reading, as in `ledgerlib uuid household.journal > household.journal`. The shell empties the file before the command starts, so the command reads nothing and you lose the journal. Keep a copy or use version control if you are unsure.

### Run it again

Every transaction now has a uuid, so a second run changes nothing. After the move above, `household.journal` holds the result of the first run:

```sh
ledgerlib uuid household.journal > second.out
cmp household.journal second.out
```

`cmp` prints nothing: the two files are identical.

### Included files

`uuid` reads only the file you give it. Files it pulls in with `include` are not read and not changed, and it says so on stderr. Run the command on each of them in turn. With `household.journal` as above, gaining a last line `include 2024/*.journal`:

```sh
ledgerlib uuid household.journal > household-with-uuids.journal
```

```text
household.journal: uuid reads this file alone and prints its include lines as written, so the transactions of the parts they read get no uuid. Run uuid on each part as well.
```

The MCP server's [`replace_transaction`](mcp-server/writing.md) finds a uuid in any file of the journal.

### Declare the tag for ledger

ledger shows no difference in `balance` and `register` whether a transaction carries a uuid. Under its `--strict` option it warns about every metadata tag the journal has not declared, and under `--pedantic` it refuses one. The `uuid` tag is such a tag, so declare it, as the example does:

```text
tag UUID
```

Three details matter to `--pedantic`:

- The declaration has to come before the first transaction that uses the tag.
- It matches by exact case. `tag UUID` covers `; UUID:` but not `; uuid:`, which would still be refused. Declare the spelling your journal uses, and declare any other tag it uses as well.
- `--strict` and `--pedantic` look at every undeclared tag, not only this one.

ledgerlib accepts the `tag` line and does nothing more with it.

### Duplicate uuids

A uuid names one transaction, so two transactions with the same value are a mistake. ledger itself handles it this way: when two transactions share a uuid and their postings differ, it refuses the whole file. When the postings are equivalent, even on another date, it keeps one and counts it once, so a balance quietly leaves a transaction out.

ledgerlib reports the second transaction as a [`uuid/duplicate-uuid`](../reference/diagnostics.md#uuid) error, so the two programs never give different balances without you being told. To fix it, remove the uuid line from one of the transactions and run `uuid` again to give it its own.

### Transactions from ledger convert

Transactions written by `ledger convert` carry a `UUID` line whose value is a checksum of the line they came from, and ledger skips an entry whose checksum is already in the journal. `uuid` keeps these lines as they are, since the transaction already has a uuid.

### List diagnostics

With a syntax error, nothing is printed on stdout, every diagnostic is listed on stderr, and the status is 1, so the redirect above never replaces your file with an empty one.

Full journal: `broken.journal`

```text
2024-13-01 * Example Grocer
    Expenses:Food    42.00 USD
    Assets:Bank:Checking
```

```sh
ledgerlib uuid broken.journal
```

```text
broken.journal:1:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]
```

`uuid` checks syntax only. A uuid shared by two transactions is reported by the reports, such as `balance`, under the [`uuid` rules](../reference/diagnostics.md#uuid), not by this command.

## Options

`uuid` takes a single file and only `-h`. See [Commands](index.md). It refuses the other options:

| Option                    | Why                                                           |
| ------------------------- | ------------------------------------------------------------- |
| `-V`, `-X`, `-B`, `--now` | It prints the journal, not amounts.                           |
| `--config`                | It does not read a config.                                    |
| `--json`                  | It prints the journal itself, not an answer with diagnostics. |
| `-j`, `--journal`         | It reads one journal at a time.                               |

## Troubleshooting

| Message                                                                                                                      | What to do                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `Missing the journal file to give uuids to.`                                                                                 | Give the file to read.                                                                                                          |
| `Too many arguments: extra.`                                                                                                 | Give one file only.                                                                                                             |
| `uuid reads one journal, so it does not take --journal. Give it a file instead.`                                             | Give a file instead; run `uuid` once for each journal.                                                                          |
| `uuid only adds uuid lines to one journal, so it does not read the config. Remove --config.`                                 | Remove `--config`.                                                                                                              |
| `uuid only adds uuid lines to one journal, so it does not take -V, -X, -B or --now. Remove them.`                            | Remove those options.                                                                                                           |
| `uuid only adds uuid lines to one journal, so it does not take --json. Remove it.`                                           | Remove `--json`.                                                                                                                |
| [`syntax/invalid-date`](../reference/diagnostics.md#syntax) and the other syntax codes                                       | Nothing is printed and the status is 1. Fix each error on stderr; see [Journal syntax](../guide/journal-syntax.md).             |
| [`uuid/duplicate-uuid`](../reference/diagnostics.md#uuid)                                                                    | Remove the uuid line from one of the transactions and run `uuid` again.                                                         |
| [`uuid/repeated-uuid-tag`](../reference/diagnostics.md#uuid)                                                                 | Keep one uuid line on the transaction; `uuid` does not remove the extra one.                                                    |
| [`uuid/unread-uuid-tag`](../reference/diagnostics.md#uuid)                                                                   | Write the line as `; UUID: <value>` with one colon, or remove it; `uuid` leaves the transaction alone until you do.             |
| [`uuid/posting-uuid`](../reference/diagnostics.md#uuid)                                                                      | Move the line from the posting to the transaction. `uuid` adds a new one to a transaction whose only uuid is on a posting.      |
| [`tags/missing-tag-name`](../reference/diagnostics.md#tags)                                                                  | Write `tag UUID`, or remove the line.                                                                                           |
| `Cannot read nofile.journal. Check that the file exists and can be read, then try again.` (status 1)                         | Check that the file exists and can be read.                                                                                     |
| `plain.journal holds bytes that are not UTF-8 text, so uuid would change them. Save it as UTF-8, then try again.` (status 1) | The journal is saved in another encoding. Save it as UTF-8 in your editor, then run `uuid` again.                               |
| The file is empty after `ledgerlib uuid file > file`                                                                         | The shell emptied it before the command read it. Restore it and write to a new file, then move it, as shown above.              |
| ledger `--pedantic` says `Unknown metadata tag 'uuid'` although the journal has `tag UUID`                                   | The declaration is case-sensitive. Declare the same spelling the transaction uses, and put it above the first such transaction. |

## Differences from ledger

| Case                                                                                   | ledger                                                                                           | ledgerlib                                                                                                           |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| [The command](../reference/compatibility.md#what-the-extensions-add)                   | Has no `uuid` command; its `convert` writes a checksum as the uuid                               | Adds the missing uuids and prints the journal                                                                       |
| [Key and value](../reference/compatibility.md#uuid-tag-forms)                          | Key in any casing; value any string compared exactly                                             | The same                                                                                                            |
| [Two transactions, one uuid](../reference/compatibility.md#repeated-uuids)             | Refuses the file when the postings differ; keeps one and counts it once when they are equivalent | Reports `uuid/duplicate-uuid` as an error, so balances never differ silently                                        |
| [`--strict`, `--pedantic`](../reference/compatibility.md#undeclared-tags)              | Warns, or fails, on each undeclared tag; the declaration matches by exact case                   | The same for ledger; ledgerlib accepts the `tag` line                                                               |
| [`tag` with `check` or `assert`](../reference/compatibility.md#check-and-assert-lines) | Evaluates the lines under the declaration                                                        | Does not run them: warns about each `check` line and refuses each `assert` line                                     |
| [Two `uuid` lines on one entry](../reference/compatibility.md#uuid-tag-forms)          | Keeps the last                                                                                   | Reports `uuid/repeated-uuid-tag` as an error and gives that transaction no uuid; `uuid` leaves its lines as written |
| [`uuid::` with a quoted value](../reference/compatibility.md#uuid-tag-forms)           | Read as the uuid                                                                                 | The same                                                                                                            |
| [Other `uuid::` or no value](../reference/compatibility.md#uuid-tag-forms)             | Works out a `uuid::` value as an expression; some versions may fail to load a tag with no value  | Reports `uuid/unread-uuid-tag` as an error; `uuid` leaves that transaction alone                                    |
| [Uuid on a posting](../reference/compatibility.md#uuid-tag-forms)                      | Ordinary tag on the posting                                                                      | Ignored with a warning; only a transaction has a uuid                                                               |
| [`payee` with a `uuid` line](../reference/compatibility.md#unknown-directives)         | Renames the payee of the transaction carrying that uuid                                          | Not supported; reports refuse the `payee` directive                                                                 |
