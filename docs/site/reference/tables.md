# The tables

**In short:** the core turns a journal into tables of numbers. One table has a row for every piece of text; a few more hold the fields plugins read, such as each posting's account and amount. Nothing is thrown away: every row points back at the exact characters it came from.

This is the journal used throughout this page. Every value below was produced by running the built core and the built-in plugins on exactly this text; none was written by hand. Offsets are half-open UTF-16 code-unit offsets into the source.

```text
line offset  text
 1      0    ; Household accounts, invented for this page
 2     45    account Assets:Bank:Checking
 3     74    P 2024-01-31 ACME 20.00 SGD
 4    102
 5    103    2024-02-01 * Example Grocer
 6    131        ; UUID: 00000000-0000-4000-8000-000000000001
 7    180        Expenses:Groceries  45.00 SGD
 8    214        Assets:Bank:Checking
 9    239
10    240    2024-02-03 Example Broker
11    266        Assets:Brokerage  5 ACME @ 20.00 SGD
12    307        Assets:Bank:Checking  -100.00 SGD
```

The text ends with a line ending after line 12, so the source is 345 characters long. `parse(source)` returns `{ tables, diagnostics }`; here there are no diagnostics. The orchestrator reads every journal with `parseParts` instead, which for a journal without include lines gives the same tables with its address on its reading. `tables` is a `JournalTables`. It holds the source once and these tables, each a set of typed-array columns with one value per row:

| Table          | Rows here | One row per                                                               |
| -------------- | --------: | ------------------------------------------------------------------------- |
| tree           |        78 | token, and piece of syntax that encloses tokens                           |
| names          |         7 | distinct account, commodity and directive keyword                         |
| transactions   |         2 | transaction                                                               |
| postings       |         4 | posting                                                                   |
| amounts        |         5 | amount: a posting's amount, lot price or cost, or a `P` directive's price |
| directives     |         2 | directive                                                                 |
| comment blocks |         0 | `comment` or `test` block                                                 |
| readings       |         1 | reading of a part                                                         |
| part spans     |         1 | part span                                                                 |

Views are the stable way to read them, kept across releases: `tables.entries`, `tables.transactions`, `tables.directives(keyword)`, `tables.commentBlocks(argument)` and `tables.commentLines(word)` give views whose getters read the columns. The column layout below is exported from `@ledgerlib/core/columns` for the built-in plugins' hot passes and may change in any release. A pass that walks the rows makes the view of only the rows it hands on, with `viewsOf(tables)` from that module, as in `views.transaction(row)`: rows through `viewsOf`, lists through the tables.

## Tokens: one line

The lexer splits the source into tokens, and the reader writes them, with the branch rows that enclose them, into the tree table. These are the rows of line 11. A row's children are the next row, then each child's `next`, until the row's own `next`. Kind codes are `TOKEN_KIND` from 0 and `BRANCH_KIND` from 32.

| row | kind          |        | kind code | start | end | next | text                                         |
| --: | ------------- | ------ | --------: | ----: | --: | ---: | -------------------------------------------- |
|  52 | `posting`     | branch |        34 |   266 | 307 |   68 | `    Assets:Brokerage  5 ACME @ 20.00 SGD\n` |
|  53 | `whitespace`  | token  |        21 |   266 | 270 |   54 | `    `                                       |
|  54 | `account`     | token  |         5 |   270 | 286 |   55 | `Assets:Brokerage`                           |
|  55 | `whitespace`  | token  |        21 |   286 | 288 |   56 | `  `                                         |
|  56 | `amount`      | branch |        35 |   288 | 294 |   60 | `5 ACME`                                     |
|  57 | `number`      | token  |         8 |   288 | 289 |   58 | `5`                                          |
|  58 | `whitespace`  | token  |        21 |   289 | 290 |   59 | ` `                                          |
|  59 | `commodity`   | token  |         7 |   290 | 294 |   60 | `ACME`                                       |
|  60 | `whitespace`  | token  |        21 |   294 | 295 |   61 | ` `                                          |
|  61 | `cost-marker` | token  |        12 |   295 | 296 |   62 | `@`                                          |
|  62 | `whitespace`  | token  |        21 |   296 | 297 |   63 | ` `                                          |
|  63 | `amount`      | branch |        35 |   297 | 306 |   67 | `20.00 SGD`                                  |
|  64 | `number`      | token  |         8 |   297 | 302 |   65 | `20.00`                                      |
|  65 | `whitespace`  | token  |        21 |   302 | 303 |   66 | ` `                                          |
|  66 | `commodity`   | token  |         7 |   303 | 306 |   67 | `SGD`                                        |
|  67 | `newline`     | token  |        22 |   306 | 307 |   68 | `\n`                                         |

No row stores text: the text column above is `source.slice(start, end)`. The token rows tile the source with no gap or overlap, which is the round-trip guarantee.

These token kinds are where the line falls between the core and the plugins. The core is ledger's grammar and the plugins are its meaning. The core names syntax such as `cost-marker`, `lot-open`, `lot-date`, the `P` directive's fields and the `include` line. It has to: a posting line cannot be split into tokens losslessly without recognising them, and plugins cannot extend the parser. It computes nothing from what it names. A lot annotation shows the split. In a one-transaction journal whose posting line is `    Assets:Brokerage  5 ACME {20.00 SGD} [2024-02-03] @ 20.00 SGD`, the core reads these rows after the amount:

| row | kind          | start | end | text           |
| --: | ------------- | ----: | --: | -------------- |
|  15 | `lot-open`    |    55 |  56 | `{`            |
|  16 | `amount`      |    56 |  65 | `20.00 SGD`    |
|  20 | `lot-close`   |    65 |  66 | `}`            |
|  22 | `lot-date`    |    67 |  79 | `[2024-02-03]` |
|  24 | `cost-marker` |    80 |  81 | `@`            |

The amount's own number and commodity tokens, rows 17 to 19, and the whitespace rows are left out here. The decoded posting row holds the lot price as amount row 1, the cost as amount row 2 and the lot date as `20240203`, and that is all the core does with them. Which lot a sale closes, its cost basis and realised gain belong to the lots plugin. What the posting weighs belongs to the balancing plugin, and the price its cost records belongs to the prices plugin.

## The tree table

The branch rows of the whole journal, indented under the row that encloses them, as `row kind [start, end) next`. Token rows sit between them and are left out here; row 0, the journal row, spans the source and its `next` is the row count.

```text
0 journal [0, 345) next 78
  1 comment [0, 45) next 4
  4 directive [45, 74) next 9
  9 directive [74, 102) next 21
    16 amount [92, 101) next 20
  22 transaction [103, 239) next 46
    30 comment [135, 179) next 32
    33 posting [180, 214) next 42
      37 amount [204, 213) next 41
    42 posting [214, 239) next 46
  47 transaction [240, 345) next 78
    52 posting [266, 307) next 68
      56 amount [288, 294) next 60
      63 amount [297, 306) next 67
    68 posting [307, 345) next 78
      72 amount [333, 344) next 77
```

The journal row's children are the entries, rows 1, 4, 9, 22 and 47, with the blank lines between them as `newline` token rows 21 and 46. `tables.entries` gives one view per entry: a `CommentView` of tree row 1, two `DirectiveView`s, two `TransactionView`s. A comment line has no table of its own, so its view is of its tree row.

## The decoded tables

After reading the tree, the core decodes the fields plugins read into columns, once. `NONE` is -1. Names are held once in `names`, and columns refer to them by index.

`names`

| index | name                   |
| ----: | ---------------------- |
|     0 | `account`              |
|     1 | `P`                    |
|     2 | `SGD`                  |
|     3 | `Expenses:Groceries`   |
|     4 | `Assets:Bank:Checking` |
|     5 | `Assets:Brokerage`     |
|     6 | `ACME`                 |

`transactions`: `date` is packed as `year * 10000 + month * 100 + day`; `status` indexes `uncleared`, `pending`, `cleared`; a transaction's postings are rows `postings[t]` to `postings[t + 1]`, exclusive, so the column holds one more value than there are transactions, `[0, 2, 4]`.

| row | tree row |     date | status          | postings |
| --: | -------: | -------: | --------------- | -------- |
|   0 |       22 | 20240201 | 2 (`cleared`)   | 0 to 2   |
|   1 |       47 | 20240203 | 0 (`uncleared`) | 2 to 4   |

`postings`: `amount`, `lotPrice` and `cost` are rows of `amounts`; `flags` holds the lot-fixated, total-cost and cost-fixated bits; `lotDate` is packed like a date, 0 for none; `lotNote` is a tree row.

| row | tree row | transaction | account                    | amount | lotPrice | cost | flags | lotDate | lotNote |
| --: | -------: | ----------: | -------------------------- | -----: | -------: | ---: | ----: | ------: | ------: |
|   0 |       33 |           0 | 3 (`Expenses:Groceries`)   |      1 |     NONE | NONE |     0 |       0 |    NONE |
|   1 |       42 |           0 | 4 (`Assets:Bank:Checking`) |   NONE |     NONE | NONE |     0 |       0 |    NONE |
|   2 |       52 |           1 | 5 (`Assets:Brokerage`)     |      2 |     NONE |    3 |     0 |       0 |    NONE |
|   3 |       68 |           1 | 4 (`Assets:Bank:Checking`) |      4 |     NONE | NONE |     0 |       0 |    NONE |

`amounts`: the quantity is a signed integer with `scale` decimal places, exact while it has at most 15 digits, and kept as a bigint beside the table beyond that (none here); `style` bits are prefix 1, spaced 2, grouped 4, where grouped says the number was written with group marks.

| row | tree row | quantity | scale | commodity  | style | text          |
| --: | -------: | -------: | ----: | ---------- | ----: | ------------- |
|   0 |       16 |     2000 |     2 | 2 (`SGD`)  |     2 | `20.00 SGD`   |
|   1 |       37 |     4500 |     2 | 2 (`SGD`)  |     2 | `45.00 SGD`   |
|   2 |       56 |        5 |     0 | 6 (`ACME`) |     2 | `5 ACME`      |
|   3 |       63 |     2000 |     2 | 2 (`SGD`)  |     2 | `20.00 SGD`   |
|   4 |       72 |   -10000 |     2 | 2 (`SGD`)  |     2 | `-100.00 SGD` |

`directives`: `price` is the amount row of a `P` directive's price. Payees, codes, comments, tags and directive arguments are not decoded; a view reads them from the tree when asked.

| row | tree row | keyword       | price |
| --: | -------: | ------------- | ----: |
|   0 |        4 | 0 (`account`) |  NONE |
|   1 |        9 | 1 (`P`)       |     0 |

`comment blocks` has no rows here. A journal's frontmatter, its `#ledgerlib` lines, has no table of its own: each line is a comment entry of the tree table, which `tables.commentLines("#ledgerlib")` lists.

`readings` and `part spans`, the parts tables: a journal parsed from one text has one reading and one span covering the source. `parse` gives the reading no address; `parseParts`, as the orchestrator calls it, gives it the journal's address, here `household.journal`. The [parts notes](https://github.com/yeojz/ledgerlib/blob/main/docs/architecture/parts.md) in the repository show them with two parts, and [Include lines](../features/include.md) shows a journal split into parts.

| reading | address   | includedFrom | start | end |
| ------: | --------- | ------------ | ----: | --: |
|       0 | undefined | `[]`         |     0 | 345 |

| span | reading | start | end | partStart | line |
| ---: | ------: | ----: | --: | --------: | ---: |
|    0 |       0 |     0 | 345 |         0 |    1 |

Read through a view, transaction row 0 is `{ date: { year: 2024, month: 2, day: 1 }, status: "cleared", payee: "Example Grocer", start: 103, end: 239 }`: the date and status come from the columns, the payee from the source between the `payee` token row's offsets.

## How the rows refer to each other

Every decoded row holds the tree row it came from, and every tree row holds offsets into the source, so any row reaches its text, and `tables.locate(offset)` reaches its part, line and column. A row number names a row within one parse only; across edits a transaction is named by its uuid.

[All columns](#all-columns), at the end of this page, lists every column with how it is stored and how the tables point at each other.

## Plugin columns

The transaction, posting and directive tables are annotated tables: a plugin defines a column on one of them with `defineColumn(table)<T>(name)` and writes one value per row with `annotate(view, key, value)` in the annotate phase, or from a directive parser in the parse phase. The core's own columns are never written by a plugin. Running the built-in plugins on the journal above writes these two:

| Column                     | Table       | Written by       | Values for this journal                                                                                                                        |
| -------------------------- | ----------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `balancing/filled-amounts` | posting     | balancing plugin | row 1 (the elided `Assets:Bank:Checking` posting): `[{ quantity: -4500n, scale: 2, commodity: "SGD" }]`, which is -45.00 SGD; other rows: none |
| `uuid/identity`            | transaction | uuid plugin      | row 0: the uuid `00000000-0000-4000-8000-000000000001`, from the comment at [135, 179); row 1: none                                            |

`filledAmountsKey` is exported, so any reader of the run result gets the first with `result.annotation(posting, filledAmountsKey)`. The uuid plugin keeps its key private and answers through its `transactionUuidsKey` plugin service, `uuidOf(transaction)` and `identityCommentOf(transaction)`, which is how the second row above was read. The run gave no diagnostics.

## All columns

A reference: every column of every table, and how it is stored.

| Table           | Column         | Stored as | Holds                            |
| --------------- | -------------- | --------- | -------------------------------- |
| tree            | `kind`         | Uint8     | `TOKEN_KIND` or `BRANCH_KIND`    |
| tree            | `start`        | Uint32    | offset into the source           |
| tree            | `end`          | Uint32    | offset, exclusive                |
| tree            | `next`         | Uint32    | the row just past the subtree    |
| names           | `name`         | string    | an account, commodity or keyword |
| transactions    | `row`          | Uint32    | its tree row                     |
| transactions    | `date`         | Int32     | packed                           |
| transactions    | `status`       | Uint8     | index into `STATUSES`            |
| transactions    | `postings`     | Uint32    | its first posting row            |
| postings        | `row`          | Uint32    | its tree row                     |
| postings        | `transaction`  | Uint32    | its transaction row              |
| postings        | `account`      | Uint32    | a row of names                   |
| postings        | `amount`       | Int32     | a row of amounts, or `NONE`      |
| postings        | `lotPrice`     | Int32     | a row of amounts, or `NONE`      |
| postings        | `cost`         | Int32     | a row of amounts, or `NONE`      |
| postings        | `flags`        | Uint8     | `POSTING_FLAG` bits              |
| postings        | `lotDate`      | Int32     | packed, or 0                     |
| postings        | `lotNote`      | Int32     | a tree row, or `NONE`            |
| amounts         | `row`          | Uint32    | its tree row                     |
| amounts         | `quantity`     | Float64   | exact to 15 digits               |
| amounts         | `scale`        | Uint32    | decimal places                   |
| amounts         | `commodity`    | Uint32    | a row of names                   |
| amounts         | `style`        | Uint8     | `AMOUNT_STYLE` bits              |
| directives      | `row`          | Uint32    | its tree row                     |
| directives      | `keyword`      | Uint32    | a row of names                   |
| directives      | `price`        | Int32     | a row of amounts, or `NONE`      |
| comment blocks  | `row`          | Uint32    | its tree row                     |
| readings        | `address`      | string    | the part's address, or undefined |
| readings        | `includedFrom` | array     | the include chain, nearest first |
| readings        | `start`, `end` | number    | its extent in the source         |
| part spans      | `reading`      | number    | its reading                      |
| part spans      | `start`, `end` | number    | in the source                    |
| part spans      | `partStart`    | number    | in the part                      |
| part spans      | `line`         | number    | in the part                      |
| a plugin column | its value      | any       | one value per row of its table   |

How the tables point at each other:

- Each transaction, posting, amount, directive and comment block row has exactly one tree row.
- A transaction has one or more postings, as a range of posting rows.
- A posting has one account name, and up to three amounts: its amount, lot price and cost.
- An amount has one commodity name. A directive has one keyword name, and at most one price amount.
- A reading has any number of part spans, and a part span covers the offsets of tree rows.
- A plugin column belongs to the transactions, postings or directives table.
