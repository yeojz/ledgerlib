# Writing to a journal from the MCP server

How the [MCP server](../mcp-server.md)'s writing tools change a journal: what each one writes and where, how a write is made safe to send again, and a worked run. [Reading reports](reading.md) covers what the reading tools answer, including the `transaction` row each write answers with.

| Tool                                                         | Provided by                                                                                                                                        |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `append_transaction`, `declare_account`, `declare_commodity` | Every plugin the config loads, which checks the journal with the change; [`commodities`](../../plugins/commodities.md) for how amounts are written |
| `replace_transaction`, `assign_uuids`                        | As above, and [`uuid`](../../plugins/uuid.md), which finds a transaction by its uuid, as it does for `append_transaction` given a `uuid`           |

A journal that declares a [formatter style](../format.md#declare-a-style) has each written transaction laid out in it by [`format`](../../plugins/format.md).

## The writing tools

The writing tools change the first journal of `journals`, which must be given by `address`. Each one first checks every journal of the set with the change made, with the same plugins and rules as `validate`, and writes nothing when any journal would have an error: the answer then lists the diagnostics that stopped it. Warnings do not stop a write. A journal that already has an error refuses every change until you fix it by hand. A file that does not exist yet is created by `append_transaction`, `declare_account` and `declare_commodity`, in a folder that already exists.

Every answer lists the journals the request names, each with a `version` once it has been read, a short code that changes whenever the journal does. A write also says what it wrote, as `written`: the journal's address, its version after the call, and `changed`, which is `false` when what was asked was already there. So a write is safe to send again:

- `append_transaction` takes an optional `uuid`, any one line of text without a space at either end, such as a receipt number. It may not hold a control character other than a tab, a line or paragraph separator, or a broken character. The transaction is written under it, and the same transaction sent again with the same uuid writes nothing and answers `changed: false`. A different transaction under a uuid the journals already hold is refused. Without a `uuid`, the server makes a random one.
- Declaring an account or commodity that the journal already declares on a line of its own writes nothing. One the journal declares with more, such as a comment or a `note` line under it, is refused, so the server never guesses whether that should stay.
- `replace_transaction` with the fields the transaction already has, when it is already laid out as the server writes it, and `assign_uuids` when every transaction has a uuid, write nothing. A replace that changes only how the transaction is laid out, such as `15 USD` to `15.00 USD` or a wider gap before an amount, is a change and is written. It writes only the fields it is given, so a cost or a tag left out is removed: send back every field the transaction should keep, as `transactions` lists them, and check that the row's `lostOnReplace` is empty. A program that sends back no `cost` or `tags` checks `beyondFields` instead, which lists those too. A replace cannot write an amount with fewer decimals than its commodity's style: `15.000 USD` sent back as `15.00 USD` writes nothing, answers `changed` false and keeps `15.000 USD`.

Give `expectedVersion`, a version from an earlier answer's `journals`, to have the write refused as `journal/moved` if the journal changed since you read it. Without it, when something else saves the journal between the server reading and writing it, the server reads the journal again and makes the change once more. A write already in the journal answers `changed: false` whatever version it expected, so sending again after a lost answer is safe. When a journal of the set has an error, even a write already in the journal answers `journal/has-errors`, with no `written`: read the journal to see whether it is there.

The server takes one write at a time, so two writes it is given together never both pass the version check, and one `uuid` sent twice at once is written once. Two servers writing journals in one folder on one machine take turns too: each holds a lock file beside the journal, named `.<name>.lock` and hidden from every listing and include line, from its last version check until the new text is saved. So neither saves over a change the other saved; the one that comes second finds the journal changed and answers `journal/moved`, and a server that has to wait for the lock for more than two seconds answers it too. A lock left by a server that stopped is taken over at once on that machine, and after a minute when it was made on another machine. A lock whose server still runs is never taken over on its own machine, however long that server is paused, so the other servers wait and answer `journal/moved` rather than lose an edit. A file of that name that ledgerlib did not write is never removed: the write is refused instead. The lock is made with a hard link, so on a disk without hard links, such as one formatted FAT or exFAT, every write is refused, as creating a journal there already was. The command-line tool only reads, so it neither takes the lock nor waits for it, and it reads each file either before a write or after it, never half of one.

One machine means, on Linux, one host name, one start of the system and one pid namespace, and elsewhere one host name. So servers in one container, or on one computer outside containers, are on one machine, while two containers are two machines even on one computer, because each has its own pid namespace: their locks are judged by age, as on a network disk. Outside Linux, if a server crashes while writing and the system gives its process id to another program, writes to that journal wait and are refused until that program ends; remove the journal's `.<name>.lock` once you are sure no server is writing it.

Only programs built on ledgerlib take the lock. An editor such as vim, or another tool saving the journal, is caught by the version check alone, which the server makes just before it saves: a save that lands in the moment between that check and the server's own save is lost. So avoid saving a journal by hand while an assistant is writing to it.

On a folder shared over a network, the lock keeps two servers apart only when the network disk makes a file only if none is there, as current versions of NFS and SMB do, and the version check can read a copy the computer has kept rather than the latest text. A lock from another machine is taken over only by its age, a minute after it was made, so a server on another machine paused for longer than that, or a difference of about a minute between the two machines' clocks, can let two servers both save. A lock that names this host name but another start of the system is judged by its age too, since a lock left from before the system started again and one made by another Linux machine of the same host name cannot be told apart. ledgerlib is not tested on network disks, so have one machine write a shared folder.

Two servers given the same `uuid` at once for two different files can each write it, so the transaction lands once in each file.

::: details Which file a write changes in a journal with parts

In a journal whose include lines read other files, its parts, a write changes one file, which `written` names with that file's version: `replace_transaction` the file that holds the transaction; `append_transaction` the journal's own file, or the file `part` names, as `parts` lists it, or a new file that exactly one include line would read; a declaration the file where ledger's `--pedantic` needs it, or the file `part` names; and `assign_uuids` the one file whose transactions lack uuids, or the file `part` names. So give `expectedVersion` the version of that file, and send `part` with it to write any file but the journal's own. [Include lines](../../features/include.md#writing-to-a-journal-with-parts) has the details.

:::

::: details A journal with a decimal comma

In a journal read with a decimal comma, from its `--decimal-comma` line or the config's default, `append_transaction` and `replace_transaction` write each amount in the journal's marks: a commodity the journal has a style for in that style, as `1.300,00 EUR`, and one it has none for as the quantity given with a comma before its decimals, as `1200,75 USD`. The request still gives each quantity as a plain decimal with a full stop, such as `"1200.75"`, as it does for every journal.

:::

::: details The directives that stop a write

A write refuses a journal in which `alias`, `apply account`, `apply tag`, `apply fixed`, `apply rate`, `C`, `value`, `payee` with an `alias` or `uuid` line, `account` with an `alias`, `payee`, `value` or `assert` line, or `tag` with an `assert` line comes before the place it writes, or a `commodity` with an `alias` or `value` line comes anywhere, as `journal/unwritable`, even when the config turns their errors off: ledger would read the new entry under another account, tag, cost, commodity or payee, and ledgerlib does not read those directives.

:::

`transaction` is given as fields, not as journal text:

| Field      | Meaning                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `date`     | The date, written YYYY-MM-DD                                                                                                                                                                                                                           |
| `payee`    | Who the transaction was with                                                                                                                                                                                                                           |
| `status`   | Optional: `cleared` (written `*`) or `pending` (written `!`)                                                                                                                                                                                           |
| `code`     | Optional: a code such as a cheque number, written in parentheses                                                                                                                                                                                       |
| `note`     | Optional: a note, written after the payee                                                                                                                                                                                                              |
| `tags`     | Optional: a list of tags, each with a `key` and a `value`, written `; key: value` in the order given. A key may repeat                                                                                                                                 |
| `postings` | Two or more, each an `account`, an optional `amount` with a `quantity` such as `-50.00` and a `commodity` such as `USD`, an optional `cost`, an optional `note` and optional `tags`. One posting may leave its amount out to take the balancing amount |

A `cost` is what was paid for the posting's amount, in another commodity: `{ "unit": ... }` for the price of one, written `@`, or `{ "total": ... }` for the price of the whole amount, written `@@`, each holding a `quantity` and a `commodity`. So 100.00 CNY charged as 18.90 SGD, with two tags on the transaction and one on the posting, is:

```json
{
  "date": "2026-12-30",
  "payee": "Example Shop",
  "tags": [
    { "key": "item", "value": "kettle" },
    { "key": "item", "value": "mug" }
  ],
  "postings": [
    {
      "account": "Expenses:Shopping",
      "amount": { "quantity": "100.00", "commodity": "CNY" },
      "cost": { "total": { "quantity": "18.90", "commodity": "SGD" } },
      "tags": [{ "key": "colour", "value": "blue" }]
    },
    { "account": "Liabilities:Card", "amount": { "quantity": "-18.90", "commodity": "SGD" } }
  ]
}
```

A transaction's tags go below its uuid line and a posting's below the posting. A key is one word with no colon at either end, and not `uuid` or `payee`, which ledger acts on: give a transaction's uuid as the tool's `uuid` and its payee as `payee`. A posting cannot be given one of its own.

The server writes the transaction at the end of the journal after one blank line, with `; UUID: <uuid>` as the first line under the date, and each amount the way the journal already writes that commodity, keeping every digit given. A journal that declares a [formatter style](../format.md#declare-a-style) gets the transaction laid out in it, with its indent and its amount column, so the written transaction is already formatted; otherwise postings are indented four spaces with two spaces before each amount. `replace_transaction` rewrites the transaction holding `uuid` and keeps its uuid line exactly as it was written; use `transactions` to find it. A declaration goes after the last declaration of its kind that comes before the account or commodity is first used, or else above the first transaction or that first use, because ledger with `--pedantic` refuses an account or commodity declared after it is first used. `assign_uuids` gives a uuid to every transaction that has none, as the [uuid](../uuid.md) command does. Everything else in the file stays as it was, including its line endings and the permissions of the file.

## A worked run

This journal is `personal.journal`:

```text
account Assets:Bank:Checking
account Equity:Opening
account Expenses:Food
account Income:Salary

2026-01-01 Opening balance
    Assets:Bank:Checking  1,000.00 USD
    Equity:Opening

2026-01-15 Example Employer
    Assets:Bank:Checking  2,000.00 USD
    Income:Salary
```

An assistant appends a purchase under a receipt number of its own, sends it again, tries one whose amounts do not add up, gives the older transactions uuids, and lists the transactions. Only the tool calls and their answers' content are shown; the session opens as in [A session](reading.md#a-session). The uuids the server makes are random.

```text
client -> server
{
  "name": "append_transaction",
  "arguments": {
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal"
      }
    ],
    "uuid": "receipt-2026-0120",
    "transaction": {
      "date": "2026-01-20",
      "payee": "Example Grocer",
      "status": "cleared",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "quantity": "150",
            "commodity": "USD"
          }
        },
        {
          "account": "Assets:Bank:Checking"
        }
      ]
    }
  }
}
server -> client
{
  "isError": false,
  "structuredContent": {
    "ok": true,
    "output": "2026-01-20 * Example Grocer\n    ; UUID: receipt-2026-0120\n    Expenses:Food  150.00 USD\n    Assets:Bank:Checking",
    "rows": [
      {
        "kind": "transaction",
        "uuid": "receipt-2026-0120",
        "address": "personal.journal",
        "line": 14,
        "date": "2026-01-20",
        "status": "cleared",
        "payee": "Example Grocer",
        "postings": [
          {
            "account": "Expenses:Food",
            "amount": {
              "commodity": "USD",
              "quantity": "150.00"
            }
          },
          {
            "account": "Assets:Bank:Checking"
          }
        ],
        "beyondFields": [],
        "lostOnReplace": []
      }
    ],
    "diagnostics": [],
    "written": {
      "address": "personal.journal",
      "version": "7f6cf3f714e205e61d5cd3646239b728",
      "changed": true
    },
    "command": "append_transaction",
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal",
        "version": "cce3c5b173d455055b12944b6084bdb6"
      }
    ]
  }
}
client -> server
{
  "name": "append_transaction",
  "arguments": {
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal"
      }
    ],
    "uuid": "receipt-2026-0120",
    "transaction": {
      "date": "2026-01-20",
      "payee": "Example Grocer",
      "status": "cleared",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "quantity": "150",
            "commodity": "USD"
          }
        },
        {
          "account": "Assets:Bank:Checking"
        }
      ]
    }
  }
}
server -> client
{
  "isError": false,
  "structuredContent": {
    "ok": true,
    "rows": [
      {
        "kind": "transaction",
        "uuid": "receipt-2026-0120",
        "address": "personal.journal",
        "line": 14,
        "date": "2026-01-20",
        "status": "cleared",
        "payee": "Example Grocer",
        "postings": [
          {
            "account": "Expenses:Food",
            "amount": {
              "commodity": "USD",
              "quantity": "150.00"
            }
          },
          {
            "account": "Assets:Bank:Checking"
          }
        ],
        "beyondFields": [],
        "lostOnReplace": []
      }
    ],
    "diagnostics": [],
    "written": {
      "address": "personal.journal",
      "version": "7f6cf3f714e205e61d5cd3646239b728",
      "changed": false
    },
    "command": "append_transaction",
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal",
        "version": "7f6cf3f714e205e61d5cd3646239b728"
      }
    ]
  }
}
client -> server
{
  "name": "append_transaction",
  "arguments": {
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal"
      }
    ],
    "transaction": {
      "date": "2026-01-22",
      "payee": "Example Grocer",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "quantity": "40.00",
            "commodity": "USD"
          }
        },
        {
          "account": "Assets:Bank:Checking",
          "amount": {
            "quantity": "-4.00",
            "commodity": "USD"
          }
        }
      ]
    }
  }
}
server -> client
{
  "isError": true,
  "structuredContent": {
    "ok": false,
    "diagnostics": [
      {
        "on": "line",
        "journal": "personal",
        "address": "personal.journal",
        "line": 19,
        "column": 1,
        "severity": "error",
        "code": "balancing/unbalanced",
        "message": "The postings do not add up to zero; they are off by 36.00 USD. Change an amount, or leave one posting without an amount so it takes up the difference."
      },
      {
        "on": "request",
        "kind": "journal",
        "code": "journal/has-errors",
        "subject": "personal.journal",
        "message": "personal.journal has an error, so append_transaction wrote nothing. Fix the errors the diagnostics list, then try again."
      }
    ],
    "command": "append_transaction",
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal",
        "version": "7f6cf3f714e205e61d5cd3646239b728"
      }
    ]
  }
}
client -> server
{
  "name": "assign_uuids",
  "arguments": {
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal"
      }
    ]
  }
}
server -> client
{
  "isError": false,
  "structuredContent": {
    "ok": true,
    "output": "; UUID: 147232fa-ea43-4940-b8ae-a4868214ce3b\n; UUID: 3977d9d3-012e-4f18-84ca-9eb09d4c094a",
    "diagnostics": [],
    "written": {
      "address": "personal.journal",
      "version": "a72c2606fe6c2021555046e9da57e5f9",
      "changed": true
    },
    "command": "assign_uuids",
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal",
        "version": "7f6cf3f714e205e61d5cd3646239b728"
      }
    ]
  }
}
client -> server
{
  "name": "transactions",
  "arguments": {
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal"
      }
    ]
  }
}
server -> client
{
  "isError": false,
  "structuredContent": {
    "ok": true,
    "command": "transactions",
    "output": "line 6  2026-01-01  Opening balance  147232fa-ea43-4940-b8ae-a4868214ce3b\nline 11  2026-01-15  Example Employer  3977d9d3-012e-4f18-84ca-9eb09d4c094a\nline 16  2026-01-20  Example Grocer  receipt-2026-0120\n",
    "rows": [
      {
        "kind": "transaction",
        "uuid": "147232fa-ea43-4940-b8ae-a4868214ce3b",
        "address": "personal.journal",
        "line": 6,
        "date": "2026-01-01",
        "payee": "Opening balance",
        "postings": [
          {
            "account": "Assets:Bank:Checking",
            "amount": {
              "commodity": "USD",
              "quantity": "1000.00"
            }
          },
          {
            "account": "Equity:Opening"
          }
        ],
        "beyondFields": [],
        "lostOnReplace": []
      },
      {
        "kind": "transaction",
        "uuid": "3977d9d3-012e-4f18-84ca-9eb09d4c094a",
        "address": "personal.journal",
        "line": 11,
        "date": "2026-01-15",
        "payee": "Example Employer",
        "postings": [
          {
            "account": "Assets:Bank:Checking",
            "amount": {
              "commodity": "USD",
              "quantity": "2000.00"
            }
          },
          {
            "account": "Income:Salary"
          }
        ],
        "beyondFields": [],
        "lostOnReplace": []
      },
      {
        "kind": "transaction",
        "uuid": "receipt-2026-0120",
        "address": "personal.journal",
        "line": 16,
        "date": "2026-01-20",
        "status": "cleared",
        "payee": "Example Grocer",
        "postings": [
          {
            "account": "Expenses:Food",
            "amount": {
              "commodity": "USD",
              "quantity": "150.00"
            }
          },
          {
            "account": "Assets:Bank:Checking"
          }
        ],
        "beyondFields": [],
        "lostOnReplace": []
      }
    ],
    "diagnostics": [],
    "journals": [
      {
        "name": "personal",
        "address": "personal.journal",
        "version": "a72c2606fe6c2021555046e9da57e5f9"
      }
    ]
  }
}
```

The second and third calls wrote nothing. The journal afterwards:

```text
account Assets:Bank:Checking
account Equity:Opening
account Expenses:Food
account Income:Salary

2026-01-01 Opening balance
    ; UUID: 147232fa-ea43-4940-b8ae-a4868214ce3b
    Assets:Bank:Checking  1,000.00 USD
    Equity:Opening

2026-01-15 Example Employer
    ; UUID: 3977d9d3-012e-4f18-84ca-9eb09d4c094a
    Assets:Bank:Checking  2,000.00 USD
    Income:Salary

2026-01-20 * Example Grocer
    ; UUID: receipt-2026-0120
    Expenses:Food  150.00 USD
    Assets:Bank:Checking
```

`ledger -f personal.journal bal` reads it as `ledgerlib balance personal.journal` does.

## Troubleshooting

A request issue that stops a write comes in the answer's `diagnostics` with `on: "request"` and its code, after the line issues, `on: "line"`, which are the mistakes in a journal, and the journal is left as it was. Messages about starting the server, and about a request the server stopped, are listed on [MCP server](../mcp-server.md#troubleshooting).

### Directives and parts

| Message                                                                                                                       | What to do                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `ledgerlib cannot be sure ledger would read the new entry as written: the <directive> directive at <address> line <line> ...` | Remove that line, or write the entry above it, such as in a part read before it.                                        |
| `Transactions without a uuid are in more than one part of <journal>: ...` (`request/part-required`)                           | Send `assign_uuids` once for each file it names, with `part`.                                                           |
| `No place in <part> can declare ...` (`request/part-after-use`)                                                               | Name a file read before the name's first use, or send the declaration with no `part`.                                   |
| `<part> is not a part of <journal>: ...` (`request/not-a-part`)                                                               | Name a file the answer's `parts` list for that journal, or a new one that exactly one of its include lines would read.  |
| `The new entry would not be read as an entry of <address>, because it falls inside other text ...`                            | A `comment` block above the end of the journal is never closed with `end comment`. Close it, then send the write again. |

### The journal changed

| Message                                                                                                 | What to do                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<path> changed while this write was being made. Send the write again; it reads the journal afresh.`    | The write named an `expectedVersion`, and something else saved the journal between the server reading it and writing it, so the server wrote nothing rather than lose that change. Read the journal again, then send the write with its new version.                                                                                                  |
| `<path> changed again while this write was being made a second time. ...`                               | Something else saved the journal twice while the server was writing, so the server, which already tried once more, wrote nothing. Send the same write again.                                                                                                                                                                                          |
| `<path> is at version <version>, not the expected version <expected>, ...`                              | The journal changed since the version the write named. Read it again, for example with `transactions`, then send the write with the version the answer's `journals` gives.                                                                                                                                                                            |
| `<path> is being written by another program, which held it for longer than this write waits. ...`       | Another server, or another program built on ledgerlib, held the journal's lock file for two seconds. Send the write again. If it keeps happening while nothing else writes, a lock made on another computer is taken over a minute after it was made; remove `.<name>.lock` beside the journal yourself only once you are sure nothing is writing it. |
| `<path> cannot be written on this disk, which does not support hard links, ...`                         | The disk cannot make the lock the server takes. Keep the journal on a disk that supports hard links.                                                                                                                                                                                                                                                  |
| `<path> was not changed: .<name>.lock beside it is not a lock ledgerlib made, so it is left alone. ...` | A file named like the journal's lock, or its `.lock.break`, holds something ledgerlib did not write, so the server neither waits for it nor removes it. Move that file away, then send the write again.                                                                                                                                               |
| `The server stopped while this write was in progress, so the journal may or may not have changed. ...`  | The write ran past the deadline or was cancelled (`server/write-outcome-unknown`). It may already be saved: send an `append_transaction` again with the same `uuid`, which writes it only if it is not there, or ask `transactions` before sending a write without one.                                                                               |

### Saving the file

| Message                                                                                                                              | What to do                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The first journal is the one this changes, so give it by address rather than as inline source.`                                     | A writing tool was given its first journal as `source`. Give it by `address`.                                                                                                                                         |
| `Cannot write <path>. Check that its folder exists inside <folder> and can be written, then try again. Folders are not created.`     | Create the folder, or fix its permissions.                                                                                                                                                                            |
| `<path> cannot be written: the folder or the file does not allow it. ...`                                                            | Fix the permissions of the journal or its folder.                                                                                                                                                                     |
| `Cannot write <path>: <reason>. Nothing was written; ...`                                                                            | The disk failed, often because it is full. Free some space, then send the write again.                                                                                                                                |
| `The journal store did not say whether it wrote <path>, ...`                                                                         | The disk failed in a way the server could not explain, and reading the journal again could not tell whether the write landed. Read the journal before sending the write again, or send it again with the same `uuid`. |
| `<path> is marked read-only, so it was not changed. Make it writable, then try again.`                                               | The journal file is read-only. Make it writable if you want the assistant to change it.                                                                                                                               |
| `<path> is a link to a file that does not exist. Remove the link or point it at a journal, then try again.`                          | The journal's path is a link whose file is gone. Fix the link.                                                                                                                                                        |
| `<path> cannot be created on this disk, which does not support it. Create the file yourself, even empty, then send the write again.` | The disk cannot create a journal the safe way the server needs. Create an empty file with that name; the server then adds to it.                                                                                      |
| `<path> holds bytes that are not UTF-8 text, so writing it would change them. Save it as UTF-8, then try again.`                     | The journal is saved in another encoding. Save it as UTF-8 in your editor; the server still reads it as before.                                                                                                       |

### Declarations and uuids

| Message                                                                                              | What to do                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The account <name> is already declared in <journal> with more than its name, ...` (or `commodity`)  | The journal declares it with a comment or a sub-directive, such as `note`. Nothing needs declaring; if the declaration should change, change it by hand. A declaration on a line of its own is not refused: the server answers `changed: false`.                                   |
| `No transaction in <journal> has uuid <uuid>. ...`                                                   | Check the uuid with `transactions`. A transaction without one gets one from `assign_uuids`.                                                                                                                                                                                        |
| `Several transactions in <journal> hold uuid <uuid>. ...`                                            | The journal was edited by hand and two transactions share a uuid. Remove the line from one of them, then run `assign_uuids`.                                                                                                                                                       |
| `<journal> already holds a different transaction with uuid <uuid>. ...`                              | The `uuid` given to `append_transaction` is already on another transaction. Give this one a uuid of its own, or use `replace_transaction` to change that one.                                                                                                                      |
| `The journal <name> of this set already holds uuid <uuid>. ...`                                      | Another journal of `journals` holds that uuid. Give this transaction a uuid of its own.                                                                                                                                                                                            |
| `The uuid "<uuid>" is empty or has a space at one end. ...`, `... would not read back as itself ...` | Give the uuid as one line of text with no space at either end, such as `receipt-2026-0120`.                                                                                                                                                                                        |
| `This write needs the "uuid" plugin, which is not loaded. ...`                                       | `replace_transaction`, and `append_transaction` given a `uuid`, find transactions by uuid, and the config file imports a plugin named `uuid` in place of the built-in one that does not provide that lookup. Remove its import line and the `#ledgerlib plugin disable uuid` line. |

### Text ledger would read differently

| Message                                                                                                                                   | What to do                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The <field> would not read back as given once written as ledger text. ...`                                                               | The field holds something ledger would read differently, such as a note written `name: value`, which ledger takes as a tag, or two spaces inside an account name. Give a tag in `tags`, and reword anything else.                                                                                                            |
| `The <field> has a [ followed by a digit or =, which ledger reads as a date inside the note. ...`                                         | ledger reads `[2026-03-01]` in a note as the date of the posting. Write the date another way, such as `paid 2026-03-01`.                                                                                                                                                                                                     |
| `The cost of posting <n> is negative. ...`, `... is in <commodity>, the commodity of its amount. ...`, `... has no amount beside it. ...` | A cost is a price in another commodity for the amount beside it. For a refund, make the amount negative and leave the cost positive.                                                                                                                                                                                         |
| `The key "<key>" of tag <n> has a space in it, or a colon at one end, ...`                                                                | ledger would read the line as a plain note, or as another form of tag. Write the key as one word.                                                                                                                                                                                                                            |
| `The key "<key>" of tag <n> is one ledger reads ...`                                                                                      | ledger takes a `uuid` or `payee` tag as more than text. Give the uuid as the `uuid` of `append_transaction` and the payee as the transaction's `payee`; on a posting, use another key.                                                                                                                                       |
| `The <field> has a control character, such as NUL, which ledger reads differently. Remove it.`                                            | The field holds an invisible character, often pasted with the text. ledger would stop reading the line at it, so retype the field.                                                                                                                                                                                           |
| `The line that starts "<text>" would be <n> bytes long with its line ending, ...`                                                         | ledger refuses a whole journal over one line longer than 4,096 bytes, counted with its line ending. An accented letter takes two bytes or more. Shorten the payee, note, tag or other text on that line, or split a long tag into several. When the message says the journal already holds the line, shorten it there first. |
| `The commodity of the <field> is <n> bytes long, ...`, `The number of the <field> would be <n> characters long ...`                       | ledger refuses a whole journal over a commodity longer than 255 bytes, or a number longer than 255 characters with its sign and marks. Give the commodity a shorter name, or the number fewer digits.                                                                                                                        |
| `The <field> holds a character that is not valid text, such as half of a surrogate pair. Remove it.`                                      | The field holds a broken character that a file cannot store, often from text cut in the middle of an emoji or other symbol. Retype the field.                                                                                                                                                                                |

### Diagnostics

| Message                                                                                      | What to do                                                                                     |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`balancing/unbalanced`](../../reference/diagnostics.md#balancing) and the other diagnostics | As on the command line; every code is listed on [Diagnostics](../../reference/diagnostics.md). |
