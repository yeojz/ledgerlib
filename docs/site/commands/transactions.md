# transactions

List every transaction of a journal with the line it starts on, its date, its payee and its uuid, and what it holds beyond the fields a program can change.

| Plugin                       | Role                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------- |
| [`uuid`](../plugins/uuid.md) | Provides the `transactions` report and reads each transaction's uuid.             |
| [`tags`](../plugins/tags.md) | Reads the tags and notes, and tells a tag that a replace keeps from one it loses. |

## Usage

```sh
ledgerlib transactions <file>
ledgerlib transactions -j name=path [-j name=path...]
```

`transactions` lists the transactions of the journal it is given, or the first journal of a set, in the order the file has them, one line each. It is the listing a program reads before it changes a transaction: with `--json`, each transaction is a row of the fields a write takes, which the [MCP server](mcp-server/writing.md)'s `replace_transaction` tool takes back.

### Read the listing

Full journal: `books.journal`, which reads a part, `2024/march.journal`, through an include line.

```text
account Assets:Bank:Checking
account Expenses:Food
account Expenses:Travel
account Equity:Opening

commodity SGD
commodity USD

2024-01-01 Opening balance
    ; UUID: 0b6f7a52-6a4e-4f0e-9c1d-2f3a4b5c6d7e
    Assets:Bank:Checking          SGD 1,000.00
    Equity:Opening

2024-02-03 Hotel
    ; trip: conference
    ; :refundable:
    Expenses:Travel               USD 120.00 @ SGD 1.35
    Assets:Bank:Checking

include 2024/march.journal
```

`2024/march.journal`:

```text
2024-03-04 * Grocer
    ; Weekly shop
    Expenses:Food                 SGD 45.50
    Assets:Bank:Checking
```

```sh
ledgerlib transactions books.journal
```

```text
line 9  2024-01-01  Opening balance  0b6f7a52-6a4e-4f0e-9c1d-2f3a4b5c6d7e
line 14  2024-02-03  Hotel  (no uuid)  [also: cost, tags, comments]
2024/march.journal line 1  2024-03-04  Grocer  (no uuid)
```

Each line gives the line the transaction starts on, its date, its payee and its uuid, or `(no uuid)`; run [`uuid`](uuid.md) to give every transaction one. A transaction in a part other than the journal's own file names that part first. `[also: ...]` lists what the transaction holds beyond its date, status, code, payee, one note, and its postings' accounts, amounts and notes: a `cost`, a `lot` annotation, `tags` other than its uuid, or more `comments` than one. Here they are the cost `@ SGD 1.35` and two tags, each on a comment line of its own. A program that replaces such a transaction from only those first fields drops them.

The listing cannot tell two readings of one part apart: when two include lines read the same part, each of its transactions is listed twice with the same part and line. The rows tell them apart, since each names the include lines that reached it in `includedFrom`.

### Read the rows

With `--json` the reply carries `rows` beside `output`: one row of kind `transaction` for each transaction. A row has the transaction's `uuid` (`null` when it has none), the `address` of the file it is in, its `line` there and, in a part an include line reads, `includedFrom`, the include lines that reached it, nearest first. Then come the fields a write takes: the `date`, the `status` and `code` when it has them, the `payee`, the `note`, the `tags`, each with its `key` and its `value`, and the `postings`, each with its `account`, its `amount` exactly as written, as a `commodity` and a `quantity`, its `cost`, as a `unit` or a `total` amount, its `note` and its `tags`. A field the transaction does not have is left out. `beyondFields` lists the same as `[also: ...]`. `lostOnReplace` lists what a replace drops even when it is given every field of the row: a fixated `cost` such as `@ =SGD 1.35`, a `lot` annotation, `tags` with no value, with a typed one, with a control character, named `payee` or named `uuid` without being its uuid, or more `comments` than one without a tag. Here it is the tag `:refundable:`, which has no value. A program that sends every field back loses nothing when `lostOnReplace` is empty. It is the one listing that says where a transaction is: a `lots`, `instruments`, `register` or `print` row names its transaction by `uuid` alone, and that `uuid` finds it here.

```sh
ledgerlib transactions --json books.journal
```

```text
{
  "ok": true,
  "command": "transactions",
  "output": "line 9  2024-01-01  Opening balance  0b6f7a52-6a4e-4f0e-9c1d-2f3a4b5c6d7e\nline 14  2024-02-03  Hotel  (no uuid)  [also: cost, tags, comments]\n2024/march.journal line 1  2024-03-04  Grocer  (no uuid)\n",
  "rows": [
    {
      "kind": "transaction",
      "uuid": "0b6f7a52-6a4e-4f0e-9c1d-2f3a4b5c6d7e",
      "address": "books.journal",
      "line": 9,
      "date": "2024-01-01",
      "payee": "Opening balance",
      "postings": [
        {
          "account": "Assets:Bank:Checking",
          "amount": {
            "commodity": "SGD",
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
      "uuid": null,
      "address": "books.journal",
      "line": 14,
      "date": "2024-02-03",
      "payee": "Hotel",
      "tags": [
        {
          "key": "trip",
          "value": "conference"
        }
      ],
      "postings": [
        {
          "account": "Expenses:Travel",
          "amount": {
            "commodity": "USD",
            "quantity": "120.00"
          },
          "cost": {
            "unit": {
              "commodity": "SGD",
              "quantity": "1.35"
            }
          }
        },
        {
          "account": "Assets:Bank:Checking"
        }
      ],
      "beyondFields": [
        "cost",
        "tags",
        "comments"
      ],
      "lostOnReplace": [
        "tags"
      ]
    },
    {
      "kind": "transaction",
      "uuid": null,
      "address": "2024/march.journal",
      "line": 1,
      "includedFrom": [
        {
          "address": "books.journal",
          "line": 20,
          "column": 1
        }
      ],
      "date": "2024-03-04",
      "status": "cleared",
      "payee": "Grocer",
      "note": "Weekly shop",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "commodity": "SGD",
            "quantity": "45.50"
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
      "name": "books",
      "address": "books.journal",
      "version": "eec77963043296ae2c30bda8f5956ae3",
      "parts": [
        {
          "address": "2024/march.journal",
          "version": "edaafbf4c894e60521c5a509b0a53563"
        }
      ]
    }
  ]
}
```

A transaction row's amounts are exactly as written, with every place the journal writes, whatever the decimals cap: a write takes them back, so they must read as the journal does.

## Options

`transactions` takes `-j`, `--json`, `--config` and `-h`; see [Commands](index.md). It reads no pattern and refuses `-V`, `-X`, `-B`, `--now`, the dates, periods and intervals, `--depth` and `-S`, because it lists the transactions as written.

## Troubleshooting

| Message                                                                                                                                                           | What to do                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Unknown option "--bogus". transactions takes -j, --json and --config, and no pattern.`                                                                           | Remove the option.                                                                                                                                                                                               |
| `Missing the journal file whose transactions to list.`                                                                                                            | Give the journal's file, as in `ledgerlib transactions books.journal`, or `-j name=path`.                                                                                                                        |
| `Too many arguments: Food.`                                                                                                                                       | `transactions` lists every transaction; remove the pattern. To see some of them, use `register` with patterns.                                                                                                   |
| `transactions lists transactions as written, so it does not take -V, -X, -B or --now. Remove them.`                                                               | Remove those options.                                                                                                                                                                                            |
| `transactions does not take -b, -e, -p, -D, -W, -M, --quarterly, -Y, --depth or -S. Remove them, or use balance, register or budget, or print for -b, -e and -p.` | Remove those options, or use `print` to select transactions by date, or `register` for a period.                                                                                                                 |
| `No loaded plugin provides the "transactions" report. ...`                                                                                                        | The config file imports a plugin named `uuid` in place of the built-in one, and it provides no such report. Remove its import line and the `#ledgerlib plugin disable uuid` line, or give the import the report. |
| An error diagnostic, such as [`balancing/unbalanced`](../reference/diagnostics.md#balancing), and nothing listed                                                  | Fix each error on stderr; the listing waits until the journal has none.                                                                                                                                          |

## Differences from ledger

| Case                                                                               | ledger                                         | ledgerlib                                                                        |
| ---------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------- |
| [The `transactions` report](../reference/compatibility.md#what-the-extensions-add) | Has none; `print` prints the transactions back | Lists each transaction's line, date, payee, uuid and fields, as text and as rows |
