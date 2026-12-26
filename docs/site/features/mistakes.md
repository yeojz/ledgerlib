# Mistakes in a journal

When a journal has several mistakes, one run reports all of them, so you can fix them together.

Provided by the journal reader; no plugin is involved. The checks plugins make, such as [`balancing`](../plugins/balancing.md), still run over every entry the reader could read.

## Features

### Every mistake in one run

The reader takes a journal one entry at a time. An entry starts at a line that is not indented and takes the indented lines below it. A blank line, or the next line that is not indented, ends it. When an entry cannot be read, the reader reports what is wrong with it, sets it aside and goes on with the next entry. Nothing after a mistake is lost: the entries that follow are read exactly as they would be without it.

::: details Full journal: `mistakes.journal`

```text
account Assets:Bank:Checking
account Expenses:Groceries
account Expenses:Transport

2024-01-05 Example Grocer
    Expenses:Groceries    40.00 USD
    Assets:Bank:Checking

    Expenses:Groceries    5.00 USD

2024-02-30 Example Grocer
    Expenses:Groceries    25.00 USD
    Assets:Bank:Checking

2024-03-02 Example Bus Company
    Expenses:Transport    1,00.50 USD
    Expenses:Transport    2,00.50 USD
    Assets:Bank:Checking

2024-03-09 Example Grocer
    Expenses:Groceries    30.00 USD
    Assets:Bank:Checking    -35.00 USD
```

:::

```sh
ledgerlib balance mistakes.journal
```

```text
mistakes.journal:9:1: error: An indented line must follow a transaction or directive [syntax/orphan-line]
mistakes.journal:11:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]
mistakes.journal:16:27: error: The number is not a valid quantity [syntax/invalid-amount]
mistakes.journal:17:27: error: The number is not a valid quantity [syntax/invalid-amount]
mistakes.journal:20:1: error: The postings do not add up to zero; they are off by -5.00 USD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]
```

Three entries could not be read: the posting on line 9 is cut off from its transaction by a blank line, 30 February does not exist, and both amounts of the transaction on line 15 put the comma in the wrong place. The transaction on line 20 could be read, so the balancing check ran on it. The report itself is not printed while any error remains, and the command exits with status 1.

Every mistake inside one entry is reported, not only the first, which is why lines 16 and 17 both appear.

### Fixing them

Fix each line the messages name and run the report again. With the posting moved back into its transaction, the date made real, the commas removed and the amount corrected, the journal reads cleanly:

::: details Full journal: `fixed.journal`

```text
account Assets:Bank:Checking
account Expenses:Groceries
account Expenses:Transport

2024-01-05 Example Grocer
    Expenses:Groceries    40.00 USD
    Expenses:Groceries    5.00 USD
    Assets:Bank:Checking

2024-02-28 Example Grocer
    Expenses:Groceries    25.00 USD
    Assets:Bank:Checking

2024-03-02 Example Bus Company
    Expenses:Transport    100.50 USD
    Expenses:Transport    200.50 USD
    Assets:Bank:Checking

2024-03-09 Example Grocer
    Expenses:Groceries    35.00 USD
    Assets:Bank:Checking    -35.00 USD
```

:::

```sh
ledgerlib balance fixed.journal
```

```text
         -406.00 USD  Assets:Bank:Checking
          406.00 USD  Expenses
          105.00 USD    Groceries
          301.00 USD    Transport
--------------------
                   0
```

### Your text is never changed

An entry that could not be read keeps its text exactly as you wrote it. [`format`](../commands/format.md) prints a journal back unchanged once it reads cleanly; while it has mistakes, it lists them instead:

```sh
ledgerlib format mistakes.journal
```

```text
mistakes.journal:9:1: error: An indented line must follow a transaction or directive [syntax/orphan-line]
mistakes.journal:11:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]
mistakes.journal:16:27: error: The number is not a valid quantity [syntax/invalid-amount]
mistakes.journal:17:27: error: The number is not a valid quantity [syntax/invalid-amount]
```

`format` checks how the journal is written, so it does not report the unbalanced transaction.

### How this is tested

Beyond the example journals in the repository, the reader is tested on journals generated from the syntax it reads. Each one mixes readable entries with mistakes: impossible dates, broken amounts, prices with no price, stray `end comment` lines, postings cut off by a blank line, lines starting with a character that begins nothing, and virtual postings. Every test run checks that the reader keeps every character of each journal, in order, that each mistake is one entry with an error in it, and that every other entry reads as it would without the mistakes. Copies of the same journals with characters deleted, repeated, swapped or inserted must be kept character for character too, without the reader failing. A sample is checked against ledger: it accepts the readable entries and refuses each mistake it also treats as one. It accepts the lines starting with a character that begins nothing and the virtual postings, which ledgerlib reports, and still reads the transaction that follows them.

### For programs and the MCP server

With `--json`, and from every tool of the [MCP server](../commands/mcp-server.md), each mistake is one entry of `diagnostics`, with its line, column, code and message. The server's writing tools refuse to change a journal while any journal they read has an error, including one of these, and their answer lists the diagnostics that stopped them. Fix the journal by hand first.

## Troubleshooting

| Symptom                                                                  | Cause and fix                                                                                                                                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`syntax/orphan-line`](../reference/diagnostics.md#syntax) on a posting  | A blank line separates the posting from its transaction, or it has no transaction above it. Remove the blank line, or remove the indentation if it is meant to stand alone.                               |
| The entries after a `comment` line are left out of every report          | The `comment` line opens a block with no `end comment`, so it runs to the end of the journal. [`syntax/unclosed-comment-block`](../reference/diagnostics.md#syntax) warns about it; add the closing line. |
| A line that is not a directive is reported as `core/unclaimed-directive` | A line that starts with a word is read as a directive, together with the indented lines below it. Fix the word, or indent the line if it belongs to the transaction above.                                |

## Differences from ledger

| Case                                                                                                                                            | ledger                                                                                                | ledgerlib                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Several mistakes in one entry](../reference/compatibility.md#every-mistake-in-an-entry)                                                        | Reports the first.                                                                                    | Reports every one.                                                                          |
| [A line starting with an unknown word, with indented lines below it](../reference/compatibility.md#unknown-word-with-indented-lines)            | Ignores the word's line and reports the first indented line as unexpected whitespace.                 | Reads the lines as one directive and reports `core/unclaimed-directive` on the word's line. |
| [A line starting with a character that begins nothing, such as `?`, `)`, `&` or `>`](../reference/compatibility.md#line-that-begins-nothing)    | Skips it without a message. After a line starting with `^`, it silently ignores the rest of the file. | Reports it as `syntax/unexpected-text`.                                                     |
| [Indented lines after a blank line that follows an unbalanced transaction](../reference/compatibility.md#lines-after-an-unbalanced-transaction) | Skips them without a message and goes on at the next line that is not indented.                       | Reports each as `syntax/orphan-line`.                                                       |
| [The exit status](../reference/compatibility.md#exit-status)                                                                                    | The number of errors.                                                                                 | 1 for any number of errors.                                                                 |
