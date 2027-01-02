# Reading reports from the MCP server

What the [MCP server](../mcp-server.md)'s reading tools take and answer: the fields a report takes, the rows it answers, the request issues that stop it, the resources the server offers, and a whole session from start to finish. [MCP server](../mcp-server.md) covers starting the server and its settings, and [Writing to a journal](writing.md) covers changing a journal.

| Tool           | Provided by                                                                                                                                                                                                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `validate`     | Every plugin the [config](../../reference/configuration.md) loads; with none, [`commodities`](../../plugins/commodities.md), [`accounts`](../../plugins/accounts.md), [`balancing`](../../plugins/balancing.md), [`journal-references`](../../plugins/journal-references.md) and the rest |
| `balance`      | [`balance`](../../plugins/balance.md), as for [balance](../balance.md)                                                                                                                                                                                                                    |
| `register`     | [`register`](../../plugins/register.md), as for [register](../register.md)                                                                                                                                                                                                                |
| `budget`       | [`budget`](../../plugins/budget.md), as for [budget](../budget.md)                                                                                                                                                                                                                        |
| `lots`         | [`lots`](../../plugins/lots.md), as for [lots](../lots.md)                                                                                                                                                                                                                                |
| `instruments`  | [`instruments`](../../plugins/instruments.md), as for [instruments](../instruments.md)                                                                                                                                                                                                    |
| `transactions` | [`uuid`](../../plugins/uuid.md)                                                                                                                                                                                                                                                           |
| `print`        | [`print`](../../plugins/print.md), as for [print](../print.md)                                                                                                                                                                                                                            |

## Report fields

The report tools take the command line's filters, each as a field, and the Tools column below says which tool takes which. A bad value is a `request` issue, in the same words the command line uses, and a field a tool does not take is refused.

| Field      | Meaning                                                                                                                                                                                                                                                                                                                  | Tools                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `begin`    | Read postings on or after this date, written `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, each meaning its first day                                                                                                                                                                                                               | `balance`, `register`, `budget`, `print` |
| `end`      | Read postings before this date, written the same way                                                                                                                                                                                                                                                                     | `balance`, `register`, `budget`, `print` |
| `period`   | A [period](../../features/periods.md) such as `2024-03` or `monthly in 2024`; `begin` and `end` replace its dates                                                                                                                                                                                                        | `balance`, `register`, `budget`, `print` |
| `interval` | `daily`, `weekly`, `monthly`, `quarterly` or `yearly`: add up each account's postings by that interval; in `budget`, a block of rows for each                                                                                                                                                                            | `register`, `budget`                     |
| `depth`    | Show accounts to this many levels, folding deeper accounts into them                                                                                                                                                                                                                                                     | `balance`, `register`, `budget`          |
| `sort`     | A comma list of keys, with `-` before a key for descending: `total` or `account` for `balance`; `date`, `amount`, `payee` or `account` for `register`                                                                                                                                                                    | `balance`, `register`                    |
| `payees`   | A list of payee patterns, written without the `@` the command line uses; with `patterns`, a posting is read when its account matches any of `patterns` and its payee any of `payees`; a payee holding a `\|` is refused, so give each alternative as its own entry; see [Filters and sorting](../../features/filters.md) | `balance`, `register`, `print`           |

`patterns` and `payees` may each hold several patterns: `{ "patterns": ["Food", "Travel"], "payees": ["Grocer", "Rail"] }` reads the postings to Food or Travel in transactions paid to Grocer or Rail, which the command line writes as `\(Food Travel\) and \(@Grocer @Rail\)`. `begin`, `end`, `period`, `interval`, `sort` and `payees` are explained on [Periods](../../features/periods.md) and [Filters and sorting](../../features/filters.md).

## Rows

Beside `output`, every report's answer has `rows`: the same report as plain values, so a program reads it without parsing the text. Every row has a `kind`; pick rows by their kind, never by their position. Every amount is a `commodity` and a `quantity` written as a plain decimal, with a full stop and no group marks, whatever the journal's number format. `null` stands for a value that is unknown or absent, such as the cost of a lot bought without one.

| Tool           | `kind`                | What the row is                                                                                                                                                                                                                                                                                   |
| -------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `balance`      | `account`             | An account shown: its full `account` name, its `depth` in the printed tree and its `amounts`                                                                                                                                                                                                      |
| `balance`      | `grand-total`         | The total of every account read: `amounts`, empty when it is zero                                                                                                                                                                                                                                 |
| `register`     | `posting`             | A posting: its `date`, `payee`, `uuid`, `account`, `amounts` and the running `total`                                                                                                                                                                                                              |
| `register`     | `period`              | One account's sum in one interval: its `begin`, its `end` (the day after its last day), `account`, `amounts` and the running `total`                                                                                                                                                              |
| `budget`       | `budget-account`      | One account in one block: its full `account` name, its `depth` in the printed tree, the block's `begin` and `end` (the day after its last day), the `actual`, `budget` and `difference` amounts, and the `percent`, a whole number or `null` where there is no budget to divide by                |
| `budget`       | `budget-total`        | A block's total, after its accounts: the same fields but `account` and `depth`; every block has one, even when it shows no account                                                                                                                                                                |
| `lots`         | `lot`                 | An open lot: its `account`, `commodity`, open `quantity`, `price` (the lot price, with `fixated`), `basis` (what its open units cost), `date`, `note` and `uuid`                                                                                                                                  |
| `lots`         | `disposal`            | Units of one lot closed by one posting: its `date`, `account`, `commodity`, `quantity`, `proceeds`, `basis`, `gain` and `uuid`, and the `lot` it closed, with that lot's `date`, `price`, `note` and `uuid`                                                                                       |
| `lots`         | `realised-gain`       | Always the last row: the known gains summed per commodity as `amounts`, and `disposalsLeftOut`, how many disposals have an unknown gain                                                                                                                                                           |
| `instruments`  | `as-of`               | Always the first row: the `date` the placements are reported at, the day given as `now` or today                                                                                                                                                                                                  |
| `instruments`  | `placement`           | A placement: its `account`, its `instrument` (`deposit`, `bill` or `bond`), `maturity`, `date`, `closedOn` (`null` while open), the open units as `quantity`, and its `principal`, `accrued`, `value`, `maturityValue`, `earned` and `uuid`, open placements first, by maturity, then closed ones |
| `transactions` | `transaction`         | A transaction of the first journal: its `uuid`, its `address` and `line`, `includedFrom` in a part an include line reads, then the fields a write takes; see the fields below                                                                                                                     |
| `print`        | `printed-transaction` | A transaction printed: the fields of a `transaction` row without its `address`, `line` and `includedFrom`                                                                                                                                                                                         |

A lot, disposal, placement or printed-transaction row names its transaction by `uuid` alone, as a register `posting` row does, and says nothing of where the transaction is: the `transactions` tool lists each transaction with its `uuid`, its file and its line, so look the `uuid` up there. A `uuid` is `null` when the transaction has none or when the config turns the uuid plugin off, and the two cannot be told apart.

::: details How exactly a row's amounts are written

A row's amounts carry the value exactly. A value whose decimals end is given in full, however many places that takes and never fewer than the text shows for the commodity, so a row may hold `1.005` where the text shows `USD 1.01`, as in the answer below. A value whose decimals never end, such as a cost shared over three units, is rounded half away from zero, as the text rounds, at the decimals cap: 5 places unless the config file sets another with `#ledgerlib config decimals-max <n>`, and never fewer than the text shows. Beside that decimal it carries `fraction`, its exact value as a `numerator` and a `denominator` in lowest terms, each as text, the sign on the numerator; a `fraction` is there only when the decimal was rounded, so it marks a decimal that is not exact. The rounded gains of several disposals need not add up to the realised gain the text prints; their fractions do. Whether an account, a period or a lot appears is still decided by the value the text shows, so a row may hold a value the text shows as zero. A `transaction` row and a write's answer carry each amount exactly as written, whatever the cap, and never a `fraction`, because a write takes them back.

:::

`fees.journal` declares USD with a format line of two places and charges a fee written to three:

```text
commodity USD
    format USD 1,000.00

account Assets:Bank:Checking
account Equity:Opening
account Expenses:Fees

2024-01-02 Opening balance
    Assets:Bank:Checking          USD 100.00
    Equity:Opening

2024-01-03 Card fee
    Expenses:Fees                 USD 1.005
    Assets:Bank:Checking
```

The `register` tool, asked for the fees, answers with this structured content:

```text
client -> server
{
  "name": "register",
  "arguments": {
    "journals": [
      {
        "name": "fees",
        "address": "fees.journal"
      }
    ],
    "patterns": [
      "Fees"
    ]
  }
}
server -> client
{
  "ok": true,
  "command": "register",
  "output": "2024-01-03 Card fee             Expenses:Fees              USD 1.01     USD 1.01\n",
  "rows": [
    {
      "kind": "posting",
      "date": "2024-01-03",
      "payee": "Card fee",
      "uuid": null,
      "account": "Expenses:Fees",
      "amounts": [
        {
          "commodity": "USD",
          "quantity": "1.005"
        }
      ],
      "total": [
        {
          "commodity": "USD",
          "quantity": "1.005"
        }
      ]
    }
  ],
  "diagnostics": [],
  "journals": [
    {
      "name": "fees",
      "address": "fees.journal",
      "version": "8c0e566966d76d6e7275060b2e76b30e"
    }
  ]
}
```

Without the format line, USD takes the places its amounts are written with, and the text shows `USD 1.005` too.

`transactions` answers one row of kind `transaction` for each transaction of the first journal, and its `output` lists them as text, one line each. `print` answers a row of kind `printed-transaction` for each transaction it prints, the same fields without the transaction's `address`, `line` and `includedFrom`, and its `output` is the transactions as journal text. A row holds what a write takes, so a row with a changed field is a request to `replace_transaction`. Send the other fields back too, since a cost or a tag left out is removed, and check first that `lostOnReplace` is empty:

| Field           | Holds                                                                                                                                                                                                                                                                                                                               |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uuid`          | The transaction's uuid, or `null` when it has none                                                                                                                                                                                                                                                                                  |
| `address`       | The address of the journal or part the transaction is in, left out for a journal given as `source`                                                                                                                                                                                                                                  |
| `line`          | The line the transaction starts on, in the journal or part `address` names                                                                                                                                                                                                                                                          |
| `includedFrom`  | In a part an include line reads, the include lines that reached it, nearest first; left out in the journal itself                                                                                                                                                                                                                   |
| `date`          | The date, written YYYY-MM-DD whichever way the journal writes it                                                                                                                                                                                                                                                                    |
| `status`        | `cleared` or `pending`, left out when the transaction has neither                                                                                                                                                                                                                                                                   |
| `code`, `note`  | The code and the note, left out when there is none                                                                                                                                                                                                                                                                                  |
| `payee`         | The payee                                                                                                                                                                                                                                                                                                                           |
| `tags`          | The transaction's tags that have a value, each as a `key` and a `value`, in the order written and without its uuid; left out when there is none                                                                                                                                                                                     |
| `postings`      | Each posting's `account`, its `amount` exactly as written, as a `commodity` and a `quantity`, its `cost` as a `unit` or a `total` holding an amount, its `note` and its `tags`                                                                                                                                                      |
| `beyondFields`  | What the transaction holds beyond its date, status, code, payee, one note, and its postings' accounts, amounts and notes: `cost`, `lot`, `tags` or `comments`. A cost and a tag are listed although the row gives them, for a program that sends back only those first fields                                                       |
| `lostOnReplace` | What a replace drops even when it is given every field of the row: `cost` for a fixated one such as `@ =2.00 USD`, `lot` for a lot annotation, `tags` for a tag with no value, a typed one, one holding a control character, a `payee` tag or a `uuid` tag that is not the transaction's uuid, or `comments` for more than one note |

`append_transaction` and `replace_transaction` also answer the transaction they wrote, or found already written, as one such row.

## Pages

`transactions`, `print`, `register` and `lots` can answer a page at a time, so a program that shows a screenful of a large journal does not wait for every row. Send `offset`, `limit`, or both:

| Field    | Meaning                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `offset` | Skip this many rows first. A negative offset counts from the end, so `-50` with a `limit` of `50` gives the last 50 rows without knowing how many there are |
| `limit`  | Give at most this many rows, from 0 to 10,000. A limit of 0 gives no rows, only the count. Without a limit, the page runs to the last row                   |

The answer then holds the page's rows in `rows`, the part of the text those rows were printed into in `output`, and `rowCount`, how many rows the whole report has. The pages joined in order are the whole report, rows and text alike; a `print` page after the first opens with the blank line that parts its first transaction from the one before, a `register` page that starts within a transaction leaves out its date and payee, as the whole register does, and a `lots` page that starts within an account's lots leaves out their heading. The last row of `lots` is always the realised gain, with its section of the text. A `register` page carries on each row the running total the whole register shows there, whatever the page. A negative offset that reaches past the start starts at the first row, an offset at or past the end gives an empty page, and a limit that runs past the end stops there; none of these is a mistake. Without `offset` and `limit`, the answer holds every row and no `rowCount`, as before.

Each page reads the journals again, as every request does, so a journal changed between two pages answers its next page from the changed journal. The `version` of each journal in `journals` shows it: when it differs from the version a program saw on its earlier pages, the rows have moved, and the program asks again from the start or from the page it needs.

A `limit` above 10,000 is refused with `request/answer-too-long`, whatever the report holds, and a whole number is needed for each field. The server checks both before it reads a journal, so such a page is refused at once, even for a journal with errors. The other reading tools give their rows whole and refuse both fields: a `balance` has a row for each account, and `budget` already refuses a report of more than 250,000 rows.

The first page of a `register` reads every posting it selects, to count its rows, and notes the running total every 1,000 rows on the way; later pages of the same request start from the nearest note, so they are quick wherever they fall. The server keeps those notes for the four `register` requests asked last, by every field of the request but `now`: a request that differs in any other field counts its rows again. A register values each row at its own date, so `now` never changes its rows, and pages of a valued register share their notes whatever moment each is valued at. On journals of 1,000,000 transactions the first page took about 1 to 2 seconds for a register by posting, 4 to 5 seconds folded to a depth or by month, 5 to 8 seconds valued, 9 to 13 seconds sorted by amount and about 22 seconds folded and sorted by amount; each later page took a few milliseconds for 50 rows and a tenth of a second or so for 10,000, against 15 seconds and several gibibytes for the whole register.

The first page of `lots` books the lots of the accounts it reads, as a whole `lots` does, once for the journals as they stand; later pages read what was booked and make only their own rows. The server keeps that for the four `lots` requests asked last, by their patterns. On a journal of 1,000,000 transactions, through the server, a first page of 50 rows took about 13 seconds and 1.4 GiB and each later page of 50 about half a second to a second, both reading the journals again, as every request does; the report itself made a later page in about a millisecond. The whole `lots` answer, about 400 MB, took about 28 seconds and 5 GiB. At 100,000 transactions a later page took 30 to 70 milliseconds through the server.

On the journal below, the last two transactions are asked for with `{ "offset": -2, "limit": 2 }`:

```ledger
2024-03-01 Example Grocer
    Expenses:Food  USD 20.00
    Assets:Bank:Checking

2024-03-02 Example Rail
    Expenses:Transport  USD 5.00
    Assets:Bank:Checking

2024-03-03 Example Cafe
    Expenses:Food  USD 3.50
    Assets:Bank:Checking
```

The answer holds these fields, among the others every answer has:

```json
{
  "ok": true,
  "output": "line 5  2024-03-02  Example Rail  (no uuid)\nline 9  2024-03-03  Example Cafe  (no uuid)\n",
  "rows": [
    {
      "kind": "transaction",
      "uuid": null,
      "address": "household.journal",
      "line": 5,
      "date": "2024-03-02",
      "payee": "Example Rail",
      "postings": [
        {
          "account": "Expenses:Transport",
          "amount": {
            "commodity": "USD",
            "quantity": "5.00"
          }
        },
        {
          "account": "Assets:Bank:Checking"
        }
      ],
      "beyondFields": [],
      "lostOnReplace": []
    },
    {
      "kind": "transaction",
      "uuid": null,
      "address": "household.journal",
      "line": 9,
      "date": "2024-03-03",
      "payee": "Example Cafe",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "commodity": "USD",
            "quantity": "3.50"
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
  "rowCount": 3
}
```

## Request issues

Each request issue in an answer's `diagnostics`, `on: "request"`, has a `kind`, which says who can act on it, and a `code`, which says what happened, so a program can tell request issues apart without reading the message. New codes may be added later, so a program should treat a code it does not know by its kind.

| Kind      | Who acts                                                             | Codes                                                                                                                                                                                                            |
| --------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`  | Whoever keeps the config file                                        | `config/invalid`, `config/guarded-rule`, `config/missing-plugin`                                                                                                                                                 |
| `journal` | You, on that one journal                                             | `journal/missing`, `journal/address-refused`, `journal/unreadable`, `journal/moved`, `journal/unwritable`, `journal/has-errors`, `journal/entry-not-read`, `journal/shared-uuid`, `journal/declared-differently` |
| `request` | The program that sent the request                                    | `request/invalid`, `request/unknown-uuid`, `request/uuid-taken`, `request/not-a-part`, `request/part-required`, `request/part-after-use`, `request/answer-too-long`                                              |
| `store`   | Whoever keeps the folder; the disk failed                            | `store/failed`, `store/write-outcome-unknown`                                                                                                                                                                    |
| `server`  | Send again; the server stopped the call, unless it ran out of memory | `server/timeout`, `server/cancelled`, `server/lost`, `server/write-outcome-unknown`, `server/failed`                                                                                                             |

## Resources

| URI                             | Holds                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledgerlib://journal-addresses` | The journal files in the folder and its direct subfolders, as `journal_addresses` lists them                                                                     |
| `ledgerlib://rules`             | Every rule of the loaded plugins, with its code, its plugin, what it checks and the severity in force, as rows of kind `rule`                                    |
| `ledgerlib://plugins`           | The config file in use, as a row of kind `config`, and the plugins it loads with their reports, as rows of kind `plugin`, as [plugins](../plugins.md) lists them |

## A session

This journal is `personal.journal` in the folder `~/accounts`:

```text
account Assets:Bank:Checking
account Assets:Bank:Savings
account Equity:Opening
account Expenses:Food
account Income:Salary

2026-01-01 Opening balance
    Assets:Bank:Checking  1,000.00 USD
    Equity:Opening

2026-01-15 Example Employer
    Assets:Bank:Checking  2,000.00 USD
    Income:Salary

2026-01-20 Grocer
    Expenses:Food  150.00 USD
    Assets:Bank:Checking

2026-01-25 Transfer to savings
    Assets:Bank:Savings  500.00 USD
    Assets:Bank:Checking
```

The server is started with `ledgerlib-mcp ~/accounts`. A client opens the session, asks `validate` to check the journal, then asks `balance` for its totals. Each message is one line on the wire; they are shown spread out here.

```text
client -> server
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-06-18",
    "capabilities": {},
    "clientInfo": {
      "name": "example-client",
      "version": "1.0.0"
    }
  }
}
server -> client
{
  "result": {
    "protocolVersion": "2025-06-18",
    "capabilities": {
      "tools": {
        "listChanged": true
      },
      "resources": {
        "listChanged": true
      }
    },
    "serverInfo": {
      "name": "ledgerlib",
      "version": "0.0.0"
    }
  },
  "jsonrpc": "2.0",
  "id": 1
}
client -> server
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized"
}
client -> server
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "validate",
    "arguments": {
      "journals": [
        {
          "name": "personal",
          "address": "personal.journal"
        }
      ]
    }
  }
}
server -> client
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\n  \"ok\": true,\n  \"command\": \"validate\",\n  \"diagnostics\": [],\n  \"journals\": [\n    {\n      \"name\": \"personal\",\n      \"address\": \"personal.journal\",\n      \"version\": \"6d6ab13483896b13e12c54c8fde19fe3\"\n    }\n  ]\n}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "command": "validate",
      "diagnostics": [],
      "journals": [
        {
          "name": "personal",
          "address": "personal.journal",
          "version": "6d6ab13483896b13e12c54c8fde19fe3"
        }
      ]
    },
    "isError": false
  },
  "jsonrpc": "2.0",
  "id": 2
}
client -> server
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "tools/call",
  "params": {
    "name": "balance",
    "arguments": {
      "journals": [
        {
          "name": "personal",
          "address": "personal.journal"
        }
      ]
    }
  }
}
server -> client
{
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\n  \"ok\": true,\n  \"command\": \"balance\",\n  \"output\": \"        2,850.00 USD  Assets:Bank\\n        2,350.00 USD    Checking\\n          500.00 USD    Savings\\n       -1,000.00 USD  Equity:Opening\\n          150.00 USD  Expenses:Food\\n       -2,000.00 USD  Income:Salary\\n--------------------\\n                   0\\n\",\n  \"rows\": [\n    {\n      \"kind\": \"account\",\n      \"account\": \"Assets:Bank\",\n      \"depth\": 0,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"2850.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"account\",\n      \"account\": \"Assets:Bank:Checking\",\n      \"depth\": 1,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"2350.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"account\",\n      \"account\": \"Assets:Bank:Savings\",\n      \"depth\": 1,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"500.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"account\",\n      \"account\": \"Equity:Opening\",\n      \"depth\": 0,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"-1000.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"account\",\n      \"account\": \"Expenses:Food\",\n      \"depth\": 0,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"150.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"account\",\n      \"account\": \"Income:Salary\",\n      \"depth\": 0,\n      \"amounts\": [\n        {\n          \"commodity\": \"USD\",\n          \"quantity\": \"-2000.00\"\n        }\n      ]\n    },\n    {\n      \"kind\": \"grand-total\",\n      \"amounts\": []\n    }\n  ],\n  \"diagnostics\": [],\n  \"journals\": [\n    {\n      \"name\": \"personal\",\n      \"address\": \"personal.journal\",\n      \"version\": \"6d6ab13483896b13e12c54c8fde19fe3\"\n    }\n  ]\n}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "command": "balance",
      "output": "        2,850.00 USD  Assets:Bank\n        2,350.00 USD    Checking\n          500.00 USD    Savings\n       -1,000.00 USD  Equity:Opening\n          150.00 USD  Expenses:Food\n       -2,000.00 USD  Income:Salary\n--------------------\n                   0\n",
      "rows": [
        {
          "kind": "account",
          "account": "Assets:Bank",
          "depth": 0,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "2850.00"
            }
          ]
        },
        {
          "kind": "account",
          "account": "Assets:Bank:Checking",
          "depth": 1,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "2350.00"
            }
          ]
        },
        {
          "kind": "account",
          "account": "Assets:Bank:Savings",
          "depth": 1,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "500.00"
            }
          ]
        },
        {
          "kind": "account",
          "account": "Equity:Opening",
          "depth": 0,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "-1000.00"
            }
          ]
        },
        {
          "kind": "account",
          "account": "Expenses:Food",
          "depth": 0,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "150.00"
            }
          ]
        },
        {
          "kind": "account",
          "account": "Income:Salary",
          "depth": 0,
          "amounts": [
            {
              "commodity": "USD",
              "quantity": "-2000.00"
            }
          ]
        },
        {
          "kind": "grand-total",
          "amounts": []
        }
      ],
      "diagnostics": [],
      "journals": [
        {
          "name": "personal",
          "address": "personal.journal",
          "version": "6d6ab13483896b13e12c54c8fde19fe3"
        }
      ]
    },
    "isError": false
  },
  "jsonrpc": "2.0",
  "id": 3
}
```

The `output` is exactly what `ledgerlib balance personal.journal` prints, and `rows` holds the same report as plain values: one row for each account shown and one for the grand total.

## Listing the journals

`journal_addresses` lists the files in the folder, and in the folders directly inside it, whose names end in `.journal` or `.ledger`, or in the `extensions` set in the [settings](../mcp-server.md#settings). It skips hidden files and folders, `node_modules`, folders deeper than one level, and links that lead outside the folder. For the folder above, it answers with one row of kind `journal-address` for each journal:

```json
{
  "ok": true,
  "command": "journal_addresses",
  "rows": [
    {
      "kind": "journal-address",
      "address": "personal.journal"
    }
  ],
  "diagnostics": [],
  "journals": []
}
```

The other tools can still read a journal that the listing leaves out, such as one two folders down, when they are given its address.

## Answering quickly

The server keeps the most recent journals it checked in memory, so that the next question about the same journals answers without reading them through again. Every question still reads the files, and a journal that changed is checked afresh. Keeping them costs memory, and more as the questions asked need more: market prices are gathered the first time a question values amounts, and lots are booked the first time a question reads them. On a journal of 100,000 transactions, most with a cost and each with a market price, the server keeps about 100 MB after `balance`, about 170 MB once `balance` has valued amounts, and about 300 MB once `lots` has been asked as well; on one of 1,000,000 it keeps about 0.9 GB, 1.5 GB and 2.4 GB. A `lots` question with account patterns books only the accounts they match.

## Troubleshooting

A request issue that stops a read comes in the answer's `diagnostics` with `on: "request"` and its code, after the line issues, `on: "line"`, which are the mistakes in a journal. Messages about starting the server, and about a request the server stopped, are listed on [MCP server](../mcp-server.md#troubleshooting).

### The journal's address

| Message                                                                                                                      | What to do                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `<path> is outside the folder this server reads, <folder>. Give a path inside it.`                                           | The tool asked for a journal outside the folder. Move the journal into the folder, or start the server on a folder above both. |
| `Cannot read <path>. Check that the file exists inside <folder> and can be read, then try again.`                            | Check the journal's name and folder, relative to the server's folder.                                                          |
| `Give the path of a journal file inside <folder>, such as personal.journal.`                                                 | The tool gave an empty path or the folder itself. Name a journal file.                                                         |
| `<path> leads to a file by its names but to nothing on the disk, because a .. follows a folder that is not there. ...`       | A `..` in the path comes after a folder that does not exist, or after a file. Give the path without that name and its `..`.    |
| `<path> leads to one file by its names and to another on the disk, because a .. follows a linked folder. ...`                | A `..` in the path comes after a link to a folder elsewhere. Give the path without `..` after the link.                        |
| `<path> is a file ledgerlib keeps beside a journal while it writes it, not a journal. ...`                                   | The tool named a lock or temporary file, whose name starts with a full stop. Name the journal itself.                          |
| `"<path>" contains a control character. Give a path made of printable characters inside <folder>, such as personal.journal.` | The tool gave a path with an invisible character in it. Ask for the journal by its plain name.                                 |

This is what an assistant sees when it asks for a journal outside the folder:

```json
{
  "ok": false,
  "command": "balance",
  "diagnostics": [
    {
      "on": "request",
      "kind": "journal",
      "code": "journal/address-refused",
      "subject": "../personal.journal",
      "message": "../personal.journal is outside the folder this server reads, ~/accounts. Give a path inside it."
    }
  ],
  "journals": [
    {
      "name": "personal",
      "address": "../personal.journal"
    }
  ]
}
```

The folder is printed in full; this page shows it as `~/accounts`.

### An answer too long to send

| Message                                                                                                     | What to do                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The answer is too long to send: ...` or `The answer is too long to build: ...` (`request/answer-too-long`) | The answer, or the report's own text, is longer than the server can send or build, whatever the [cap](../mcp-server.md#the-server-runs-out-of-memory). Ask for fewer rows with an account pattern, a payee or a period, or for `transactions` and `print` a [page](#pages). |
| `A page holds at most 10,000 rows, and this asks for <limit>. ...` (`request/answer-too-long`)              | Ask for a `limit` of 10,000 or less, and for the rows after it with a later `offset`.                                                                                                                                                                                       |

An answer has a ceiling no cap lifts. The server sends each answer as one piece of text, which Node allows to be at most about 536 million characters, and a `register` answer grows fastest: every posting adds a line for each commodity of its running total, with the same rows again as data. So the ceiling comes much sooner than on the command line: on a journal of 26 commodities, the server answers `register` for 30,000 transactions but not for 40,000, however high the cap. An answer past the ceiling is replaced at once by `request/answer-too-long`, and the answer says:

```text
The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period.
```

The server's log gets one line:

```text
ledgerlib-mcp: the answer to register was too long to send, so the server answered request/answer-too-long instead.
```

A resource's answer, which is text rather than a tool result, would be replaced by an error with the same message instead; the resources are short listings, so none is expected to reach the ceiling.

Ask for fewer rows with an account pattern, a payee or a period, or run `register` on the command line, which prints far longer reports. The server goes on answering other questions.

Past a second, longer ceiling, the report's own text is too long to build, before the server has an answer to send: on the journal of 26 commodities, from about 127,500 transactions, as on the command line. The answer is `request/answer-too-long` too, and says:

```text
The answer is too long to build: its text would be longer than the longest piece of text JavaScript allows, however much memory there is. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period.
```

Nothing is logged, since the server sends this answer as it was given. The same narrowing helps. The message names the ways reports are narrowed in general; each tool's parameters, and the [Report fields](#report-fields) table, say which it takes. For `budget`, both messages ask instead for account patterns, a shorter period or a longer interval, and the report refuses one that could give more than 250,000 rows before it builds any, with a message that says how many rows it could give. For `transactions`, both ask for a [page](#pages) of its rows with `offset` and `limit`, since it takes no patterns, for `print` and `register` they add a page to the ways of narrowing, and for `lots` they ask for account patterns, the only ones it takes, or a page. When the request already asked for a page, both ask for a smaller limit instead: a page of 10,000 rows of very wide transactions, or of a register whose running total holds hundreds of commodities, each printed on a line of its own on every row, can be too long. A `limit` above 10,000 is refused with the same code and a message that asks for a smaller limit.

### Diagnostics

| Message                                                                                      | What to do                                                                                     |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`balancing/unbalanced`](../../reference/diagnostics.md#balancing) and the other diagnostics | As on the command line; every code is listed on [Diagnostics](../../reference/diagnostics.md). |
