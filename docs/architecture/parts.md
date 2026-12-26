# Parts

**In short:** an include line pulls another file into a journal. ledgerlib reads the pieces as one journal, joined in reading order, and remembers which file every character came from, so a mistake is reported in the file you would open to fix it, and a write changes only one of them.

An include line splits a journal into parts, and an included part joins the journal that includes it. Here is the journal of [The tables](../site/reference/tables.md) as two parts in a memory store: the grocer's transaction moves to its own part, read by an include line in the top part.

`household.journal`, the top part:

```text
; Household accounts, invented for this page
account Assets:Bank:Checking
P 2024-01-31 ACME 20.00 SGD

include 2024/groceries.journal

2024-02-03 Example Broker
    Assets:Brokerage  5 ACME @ 20.00 SGD
    Assets:Bank:Checking  -100.00 SGD
```

`2024/groceries.journal`:

```text
2024-02-01 * Example Grocer
    ; UUID: 00000000-0000-4000-8000-000000000001
    Expenses:Groceries  45.00 SGD
    Assets:Bank:Checking
```

The orchestrator follows an include line in three steps, shown here on this pair:

1. `readIncludeLines(text)` in the core finds the line without parsing the part: `{ path: "2024/groceries.journal", line: 5, column: 1, span: { start: 103, end: 133 }, inCommentBlock: false }`.
2. The store resolves it: `resolveInclude({ from: "household.journal", path: "2024/groceries.journal" })` answers `{ kind: "parts", addresses: ["2024/groceries.journal"] }`, and `read` gives each part's text and version.
3. In the run, `parseParts({ address, text, includes })` in the core splices the parts into one spliced source and reads it once, with no diagnostics here. `includes` maps the include line's offset, 103, to the parts it read.

The spliced source puts the part right after the include line:

```text
line offset  text                                             part span
 1      0    ; Household accounts, invented for this page     0: household.journal
 2     45    account Assets:Bank:Checking                     0
 3     74    P 2024-01-31 ACME 20.00 SGD                      0
 4    102                                                     0
 5    103    include 2024/groceries.journal                   0
 6    134    2024-02-01 * Example Grocer                      1: 2024/groceries.journal
 7    162        ; UUID: 00000000-0000-4000-8000-000000000001 1
 8    211        Expenses:Groceries  45.00 SGD                1
 9    245        Assets:Bank:Checking                         1
10    270                                                     2: household.journal
11    271    2024-02-03 Example Broker                        2
12    297        Assets:Brokerage  5 ACME @ 20.00 SGD         2
13    338        Assets:Bank:Checking  -100.00 SGD            2
```

Every offset in the tables is into this text, 376 characters long; no token, row or diagnostic carries a part of its own. The two parts tables say where each stretch came from.

`tables.readings`, one row per time a part is read, numbered depth first in reading order:

| reading | address                  | includedFrom                                             | start | end |
| ------: | ------------------------ | -------------------------------------------------------- | ----: | --: |
|       0 | `household.journal`      | `[]`                                                     |     0 | 376 |
|       1 | `2024/groceries.journal` | `[{ address: "household.journal", line: 5, column: 1 }]` |   134 | 270 |

`tables.partSpans`, one row per part span in source order. The top part has two spans, one each side of its include line; the second starts at offset 134 of the top part, its line 6:

| span | reading | start | end | partStart | line |
| ---: | ------: | ----: | --: | --------: | ---: |
|    0 |       0 |     0 | 134 |         0 |    1 |
|    1 |       1 |   134 | 270 |         0 |    1 |
|    2 |       0 |   270 | 376 |       134 |    6 |

`tables.locate(offset)` answers where an offset sits in its part, and `tables.splicedOffsetOf(reading, partOffset)` goes the other way:

| Offset | Entry                    | `locate(offset)`                                                                                                                                                      |
| -----: | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|    134 | the grocer's transaction | `{ address: "2024/groceries.journal", line: 1, column: 1, includedFrom: [{ address: "household.journal", line: 5, column: 1 }], reading: 1, partOffset: 0, span: 1 }` |
|    271 | the broker's transaction | `{ address: "household.journal", line: 7, column: 1, includedFrom: [], reading: 0, partOffset: 135, span: 2 }`                                                        |

The include line itself stays in the tree as a directive row with the keyword `include`, which no plugin claims: the plugin host reports a shape the core refuses as a `core/` rule.

What the orchestrator answers for this pair, run through `createOrchestrator` over the memory store:

- `validate` succeeds with no diagnostics, and the response lists the part beside its journal: `{ name: "household", address: "household.journal", version: "18180b76b825995a906f3dd705118397", parts: [{ address: "2024/groceries.journal", version: "9fdf782a4a80ad183d9d55a52d2e7696" }] }`.
- `transactions` gives each transaction row the address of its part and its line there: the grocer's at `2024/groceries.journal` line 1, the broker's at `household.journal` line 7.
- A diagnostic inside a part is located in that part, with the include chain that reached it, nearest first. With the grocer's second posting written as `-40.00 SGD`, `validate` gives `balancing/unbalanced` at `2024/groceries.journal` line 1, column 1, with `includedFrom: [{ address: "household.journal", line: 5, column: 1 }]`.

The orchestrator's own decisions at an include line are diagnostics under the rules of `include`, an owner no plugin may take: `include/missing`, `include/not-allowed`, `include/unreadable`, `include/ambiguous`, `include/cycle` and `include/limit` are errors, and `include/repeated` and `include/frontmatter` warnings. A config and a journal's frontmatter set their severities like any rule's. A journal's include lines may read at most 1,000 parts, repeats counted, and nest 32 deep; a program that calls the orchestrator changes either with `createOrchestrator({ includeLimits })`, over `defaultIncludeLimits`, and no surface offers a setting.

## Writes across parts

A write changes one part and names it in `written`. Run on the same pair, each call against the store as above:

| Call                                                                     | Part written             | Where the new text goes                                                                                                                           |
| ------------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `append_transaction`, no `part`                                          | `household.journal`      | the end of the top part, after the broker's transaction, whatever its include lines read                                                          |
| `append_transaction`, `part: "2024/groceries.journal"`                   | `2024/groceries.journal` | the end of that part, after the grocer's transaction                                                                                              |
| `declare_account` `Expenses:Groceries`, no `part`                        | `household.journal`      | line 3 of the top part, after `account Assets:Bank:Checking`: the last account declaration above the name's first use, which is in the other part |
| `declare_account` `Expenses:Groceries`, `part: "2024/groceries.journal"` | `2024/groceries.journal` | the start of that part, above the grocer's transaction, which is the name's first use                                                             |
| `append_transaction`, `part: "2024/march.journal"`                       | none                     | refused as `request/not-a-part`: nothing is there, and no include line of the journal would read it                                               |

A declaration never goes at the end, because ledger --pedantic refuses an account declared after its first use, in whichever part that use is. For the declaration with no `part`, the store held `household.journal` at version `18180b76b825995a906f3dd705118397`, and the orchestrator wrote that address at that expected version. The answer was `written: { address: "household.journal", version: "0acb5cf768d278d7e7eed09bbad8e45b", changed: true }`. The text changed by one insertion at offset 74, the start of the `P` line, of the 27 characters `account Expenses:Groceries\n`. Every other byte of the 240 is as it was, and `2024/groceries.journal` was not written.

A part may also be created. If the top part's include line is `include 2024/*.journal`, an append with `part: "2024/march.journal"` makes the orchestrator ask `resolveInclude({ from: "household.journal", path: "2024/*.journal", assumePresent: "2024/march.journal" })`. The answer is `{ kind: "parts", addresses: ["2024/groceries.journal", "2024/march.journal"], assumed: "2024/march.journal" }`. The include line would read the new part exactly once, so the orchestrator creates it, and its text is the entry and one line ending.

Two limits of writes are known and accepted. Both come from writers outside the orchestrator, since one orchestrator takes one whole write at a time and the store compares only the address written. First, if the part holding an include line is edited between a write's read and its store write, for example to remove that line, the write can land in a file the journal no longer reads. Second, a journal outside the request that reads the changed or created address is not checked. The refusal of directives that change later entries is conservative by design: it counts such a line whether or not it touches the new entry.
