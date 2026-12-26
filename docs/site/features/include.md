# Include lines

Split one journal across several files, such as a file per month, and read them as one journal.

Provided by the journal reader and the journal store; no plugin is involved. The checks plugins make, such as [`balancing`](../plugins/balancing.md), run over the whole journal once its parts are read.

## Features

### Splitting a journal

A line `include <path>` reads the file its path names into the journal at that line, as if it were written there. Each file is a part of the journal; the file you name on the command line is its top part. The examples use one journal with a part per month, folded here once.

::: details Full journal: `household.journal`

```text
commodity SGD
    format 1,000.00 SGD

account Assets:Bank:Checking
account Equity:Opening
account Expenses:Groceries
account Expenses:Rent

2024-01-01 Opening
    Assets:Bank:Checking     3,000.00 SGD
    Equity:Opening

include 2024/*.journal
```

:::

::: details Full journal: `2024/01.journal`

```text
2024-01-05 Example Grocer
    Expenses:Groceries          40.00 SGD
    Assets:Bank:Checking

2024-01-31 Example Landlord
    Expenses:Rent            1,200.00 SGD
    Assets:Bank:Checking
```

:::

::: details Full journal: `2024/02.journal`

```text
2024-02-06 Example Grocer
    Expenses:Groceries          55.00 SGD
    Assets:Bank:Checking

2024-02-29 Example Landlord
    Expenses:Rent            1,200.00 SGD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance household.journal
```

```text
          505.00 SGD  Assets:Bank:Checking
       -3,000.00 SGD  Equity:Opening
        2,495.00 SGD  Expenses
           95.00 SGD    Groceries
        2,400.00 SGD    Rent
--------------------
                   0
```

```sh
ledgerlib register household.journal Expenses
```

```text
2024-01-05 Example Grocer       Expenses:Groceries        40.00 SGD    40.00 SGD
2024-01-31 Example Landlord     Expenses:Rent          1,200.00 SGD 1,240.00 SGD
2024-02-06 Example Grocer       Expenses:Groceries        55.00 SGD 1,295.00 SGD
2024-02-29 Example Landlord     Expenses:Rent          1,200.00 SGD 2,495.00 SGD
```

The commodity format and the account declarations in the top part apply to the entries of both parts, because a journal is read in file order: whatever comes before an include line applies to the part it reads, and whatever a part declares applies to everything after it. A price written in a part counts for the whole journal, as it would in one file.

Entries stay in file order across parts and are never sorted by date. A part read in the middle of a file sits between the entries above and below its include line.

### Writing the path

The path is the rest of the line with the blanks at its ends removed. Quotes, a `;` and spaces inside it are part of the name, so `include my part.journal` reads a file called `my part.journal`, and a note after the path cannot be added with `;`.

A path is read from the folder of the part that holds the line, written with `/`. A part's own include lines are read from that part's folder, and `..` climbs from there, so `include ../shared/prices.journal` in `2024/01.journal` reads `shared/prices.journal` beside the top part.

The last name of a path may hold a wildcard:

| Wildcard | Matches                                                                               |
| -------- | ------------------------------------------------------------------------------------- |
| `*`      | Any run of characters, none included.                                                 |
| `?`      | One character.                                                                        |
| `[0-9]`  | One character of the set; a range runs between two digits or two letters of one case. |
| `[^0-9]` | One character not in the set.                                                         |

A wildcard reads every file whose name matches, in the order of the names, capitals before lower case, hidden names included. It skips folders, and skips the part that holds the line, so `include *.journal` in a part reads the other journals of its folder. Names are matched exactly, letter case included.

An include line inside a `comment` block is part of the comment.

### Which folders a journal may read

A journal reads parts only from inside the folders it was given:

| Where the journal is read | Its parts may come from                                                          |
| ------------------------- | -------------------------------------------------------------------------------- |
| The command-line tool     | The folder of each journal named on the command line, and every folder below it. |
| The MCP server            | The folder the server serves, and every folder below it.                         |

A journal named by its absolute path reads its include lines from its own folder, whatever folder the command runs in, as it does when named by a path from that folder. The MCP server reads an absolute path inside the folder it serves the same way.

A path that leaves those folders is refused, and so is a path that starts with `/` or `~`. Both check that the file they read is the one the include line named, and report a part that changed in between as `include/unreadable`. The command-line tool then reads the file by its name, so a link swapped for another file in the moment after that check is still followed.

### Mistakes at an include line

A mistake in an include line is reported at that line, and the rest of the journal is still read. Here `household.journal` gains a second include line, as its line 14, naming a folder that is not there:

```text
include 2023/*.journal
```

::: details Full journal: `household.journal`

```text
commodity SGD
    format 1,000.00 SGD

account Assets:Bank:Checking
account Equity:Opening
account Expenses:Groceries
account Expenses:Rent

2024-01-01 Opening
    Assets:Bank:Checking     3,000.00 SGD
    Equity:Opening

include 2024/*.journal
include 2023/*.journal
```

:::

Then:

```sh
ledgerlib balance household.journal
```

```text
household.journal:14:1: error: include 2023/*.journal names a folder that does not exist. [include/missing]
```

A part read twice is read twice, so its entries count twice, as ledger counts them. ledgerlib warns at the include line that reads it again. Here `household.journal` as shown above gains, as its line 14:

```text
include 2024/02.journal
```

::: details Full journal: `household.journal`

```text
commodity SGD
    format 1,000.00 SGD

account Assets:Bank:Checking
account Equity:Opening
account Expenses:Groceries
account Expenses:Rent

2024-01-01 Opening
    Assets:Bank:Checking     3,000.00 SGD
    Equity:Opening

include 2024/*.journal
include 2024/02.journal
```

:::

Then:

```sh
ledgerlib balance household.journal Expenses
```

```text
household.journal:14:1: warning: This include line reads 2024/02.journal again, so its entries are counted again, as ledger counts them. [include/repeated]
        3,750.00 SGD  Expenses
          150.00 SGD    Groceries
        3,600.00 SGD    Rent
--------------------
        3,750.00 SGD
```

A mistake inside a part is reported at its line in that part, after a line for each include line that reached the part, outermost first, as ledger prints them. Here the bank side of February's grocery bill in `2024/02.journal` was typed as `-50.00 SGD`, and `household.journal` is the one at the top of this page, whose only include line is its line 13:

::: details Full journal: `2024/02.journal`

```text
2024-02-06 Example Grocer
    Expenses:Groceries          55.00 SGD
    Assets:Bank:Checking       -50.00 SGD

2024-02-29 Example Landlord
    Expenses:Rent            1,200.00 SGD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance household.journal
```

```text
In file included from household.journal:13:1:
2024/02.journal:1:1: error: The postings do not add up to zero; they are off by 5.00 SGD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]
```

The `In file included from` lines are printed only where they change, so several mistakes in one part share them, and a mistake in the top part has none. Mistakes are listed in the order the journal reads them, so when a part sits between two lines of its holder, the holder's later line comes after the part's lines.

When include lines loop, the line that closes the loop is an error, and the other files its wildcard matches are still read. When a journal would read more than 1,000 parts, counting each part read again, the include line that passes the limit reads the parts that still fit and is an error, and no include line after it is followed. An include line nested more than 32 deep is an error, and the include lines after it are still followed.

Each of these diagnostics is a rule of its own, under the name `include`, which is not a plugin. Change its severity in the config or the frontmatter like any rule's, as [Rule severities](../extensions/rule-severities.md) describes, except below the floor of a rule that has one: ledger reads the parts behind those lines, so they stay errors. `off` hides the message but does not read the part.

| Rule                  | Severity           | When                                                                                   |
| --------------------- | ------------------ | -------------------------------------------------------------------------------------- |
| `include/missing`     | error              | The path names nothing, or a wildcard matches nothing.                                 |
| `include/not-allowed` | error, floor error | The path leaves the folders, names a folder, or sits in a journal given as text.       |
| `include/unreadable`  | error              | The part cannot be read, or changed while it was read.                                 |
| `include/ambiguous`   | error, floor error | ledger would read other files for this line.                                           |
| `include/cycle`       | error              | The line reads a part that is already being read, so the include lines loop.           |
| `include/limit`       | error, floor error | The journal would read more than 1,000 parts, or nest include lines more than 32 deep. |
| `include/repeated`    | warning            | The line reads a part the journal already read.                                        |
| `include/frontmatter` | warning            | A part other than the top part holds ledgerlib lines, which are ignored.               |

### Frontmatter

Only the top part's [Frontmatter](../extensions/frontmatter.md) counts. Ledgerlib lines in another part are ignored with a warning, so keep the journal's plugins, rules and options in the file you name on the command line. Settings that several journals share belong in the [config file](../reference/configuration.md), not in a part each of them includes.

### Journals given as text

A journal given to the MCP server as text, with `source` in place of an address, has no folder to read parts from, so its include lines are refused. Name the journal by its address instead.

### Writing to a journal with parts

The MCP server's write tools change one file of a journal with parts at a time, and check the whole journal, every part read, with that change before they save it. Their answer names the file they changed under `written`, and its version there is that file's.

- `replace_transaction` changes the file that holds the transaction.
- `append_transaction` adds the transaction to the end of the journal's own file, the one you name, whatever its include lines read. To keep that file short, as with a file per year, name the file to add to with `part`, as the answer's `parts` list it. `part` may also name a file that does not exist yet, when exactly one include line of the journal would read it, such as `2024/03.journal` for `include 2024/*.journal`; the tool creates it with the transaction and nothing else. Any other file is refused as `request/not-a-part`.
- `declare_account` and `declare_commodity` put the declaration where ledger's `--pedantic` needs it, in whichever file that is: after the last declaration of its kind above the name's first use, or else above the first transaction or that use, or else at the end of the journal's own file. With `part`, they put it in that file by the same rule, and refuse as `request/part-after-use` a file read after the name is first used, since a declaration there would come too late.
- `assign_uuids` gives uuids in the one file whose transactions lack them. When several files lack them, it refuses as `request/part-required` and names each; send it once for each with `part`, which writes nothing where nothing is missing.
- Sending `append_transaction` again with the same `uuid` writes nothing when the transaction is already in any file of the journal, and names that file. The `part` is checked first, so one that is not a file of the journal is refused even then.

Give `expectedVersion` the version of the file the write changes: the journal's own version when you send no `part`, or the version `parts` lists for the file you name with `part`. A journal that another journal of the same request also reads is checked in both, as it will read after the change.

A write also refuses a journal in which one of these directives comes before the place it writes, in any file of the journal, because ledger would read the new entry differently and ledgerlib does not read them: `alias`, `apply account`, `apply tag`, `apply fixed`, `apply rate`, `C`, `value`, `payee` with an `alias` or `uuid` line under it, `account` with an `alias`, `payee`, `value` or `assert` line under it, and `tag` with an `assert` line under it. A `commodity` with an `alias` or `value` line under it refuses wherever it comes. It refuses even when the config or the frontmatter turns their errors off. One that comes after the place written changes nothing there.

The server checks only the journals of the request, and keeps its own writes apart, one at a time. An editor that removes an include line while a write is being made can leave the new entry in a file the journal no longer reads, and a journal outside the request that also reads the changed file is not checked.

`format` and `uuid` read the one file you give them and print its include lines as written, and say so:

```sh
ledgerlib uuid household.journal > household-with-uuids.journal
```

```text
household.journal: uuid reads this file alone and prints its include lines as written, so the transactions of the parts they read get no uuid. Run uuid on each part as well.
```

`format` and `format --check` on a part print it as written and pass, because a part's layout comes from the top part's frontmatter, which a part does not hold. So a check of every file does not show that the parts are formatted. A part that holds ledgerlib lines of its own is the exception: `format` lays it out in their style, although every report on the journal ignores those lines with a warning.

### Parts for programs

With `--json`, a journal with parts lists them under `parts` in `journals`, each with its address and the version read, a part read twice listed once; a journal without parts has no `parts`. The order of `parts` is not one a program should rely on. Each diagnostic carries the address and line of its part, and a diagnostic in a part other than the top part also carries `includedFrom`, the include lines that reached the part. `includedFrom` lists them nearest first, the other way round from the text. For the journal above:

```sh
ledgerlib balance --json household.journal
```

```json
{
  "journals": [
    {
      "name": "household",
      "address": "household.journal",
      "version": "bf80e88af04f932c5dea2cfb976bebb3",
      "parts": [
        { "address": "2024/01.journal", "version": "0f8e5c8d1442cac4840cb584f80e5eac" },
        { "address": "2024/02.journal", "version": "4bd64babc2ea8cc037d9919e4ab786a9" }
      ]
    }
  ],
  "diagnostics": [
    {
      "journal": "household",
      "address": "2024/02.journal",
      "includedFrom": [{ "address": "household.journal", "line": 13, "column": 1 }],
      "line": 1,
      "column": 1,
      "severity": "error",
      "code": "balancing/unbalanced",
      "message": "The postings do not add up to zero; they are off by 5.00 SGD. Change an amount, or leave one posting without an amount so it takes up the difference."
    }
  ]
}
```

The output above leaves out the response's other fields. The MCP server's `transactions` tool gives each transaction the address of its part beside its line, and its text names the part before the line for a transaction outside the top part.

## Troubleshooting

| Message                                                                                               | What to do                                                                                                            |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `include 2023.journal names no file.`                                                                 | Check the path against the folder of the part that holds the line.                                                    |
| `include 2024/*.ledger matches no file.`                                                              | Check the wildcard; names are matched with their letter case.                                                         |
| `include 2023/*.journal names a folder that does not exist.`                                          | Check the folders in the path.                                                                                        |
| `include 2024 names a folder, not a file.`                                                            | Name the files in it, such as `include 2024/*.journal`.                                                               |
| `include 2024/*.journal is in a journal whose folder does not exist.`                                 | Check that the folder holding the journal is still there; moving or removing it while the command runs gives this.    |
| `include ../outside.journal leads outside the folders of the journals named on the command line. ...` | Move the part inside the journal's folder, or name a journal in a higher folder on the command line.                  |
| `include A.journal reads nothing, but ledger reads a.journal, ...`                                    | Rename the files or the path so both read the same files.                                                             |
| `ledgerlib reads an include line only when it starts with "include". ...`                             | Write `include` in place of `!include` or `@include`.                                                                 |
| `This include line reads x.journal, which is already being read: ...`                                 | Remove one include line of the loop.                                                                                  |
| `This include line would take this journal past 1,000 part reads, ...`                                | Split the journal, or include fewer parts.                                                                            |
| `This journal was given as text and has no address, ...`                                              | Give the journal by its address.                                                                                      |
| `This part's ledgerlib lines are ignored; ...`                                                        | Move the lines into the top part, or put shared settings in the config file.                                          |
| `Transactions without a uuid are in more than one part of household.journal: ...`                     | Send `assign_uuids` once for each file it names, with `part`.                                                         |
| `No place in 2024/01.journal can declare account Expenses:Food: ...`                                  | Name a file read before the name's first use, or send the declaration with no `part`.                                 |
| `ledgerlib cannot be sure ledger would read the new entry as written: the apply directive at ...`     | Remove that line, or write the entry in a part read before it.                                                        |
| `parts/2025.journal is not a part of household.journal: ...`                                          | Name a file the journal's `parts` list, or one exactly one include line would read once it exists.                    |
| A file's frontmatter applies when it is named, and warns when it is read as a part                    | One file may be a journal of a set and a part of another; its lines count only where it is the top part.              |
| Lines of one file are not in order among the messages                                                 | Messages follow the order the journal is read in, so a part's lines come between the lines of the file that holds it. |

## Differences from ledger

| Case                                                                                         | ledger                                                                                | ledgerlib                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [Paths outside the folders](../reference/compatibility.md#include-outside-the-folders)       | Reads absolute paths, `~` and any `..`.                                               | Refuses them as `include/not-allowed`.                                |
| [Include lines that loop](../reference/compatibility.md#include-cycle)                       | Crashes.                                                                              | Reports `include/cycle` at the line that closes the loop.             |
| [`!include` and `@include`](../reference/compatibility.md#include-other-spellings)           | Reads them as `include`.                                                              | Refuses them. Write `include`.                                        |
| [Matching file names](../reference/compatibility.md#include-matching-names)                  | Matches in any letter case, reads `.` as any character and reads regular expressions. | Matches exactly, and refuses a line ledger would read as other files. |
| [Linked files and folders](../reference/compatibility.md#include-links)                      | Follows links in ways that depend on how the path is spelled.                         | Refuses a part whose reading would depend on it.                      |
| [A byte order mark at a part's start](../reference/compatibility.md#include-byte-order-mark) | Reads the line as other text.                                                         | Reports it as unexpected text.                                        |
| [A comment block left open in a part](../reference/compatibility.md#unclosed-comment-block)  | Ends it with the part, without a word.                                                | Ends it with the part, and warns.                                     |
| [A part read twice](../reference/compatibility.md#include-repeated)                          | Reads it twice.                                                                       | Reads it twice, and warns.                                            |
| [Limits on parts](../reference/compatibility.md#include-limits)                              | Has none.                                                                             | Reads at most 1,000 parts, 32 include lines deep.                     |
| [A journal given as text](../reference/compatibility.md#include-journal-given-as-text)       | Follows include lines in standard input from the working folder.                      | Refuses them.                                                         |
