# format

Print a journal laid out in the style it declares for itself, or exactly as written when it declares none, or list what is wrong with it.

| Plugin                           | Role                                                                    |
| -------------------------------- | ----------------------------------------------------------------------- |
| [`format`](../plugins/format.md) | Reads the formatter style from the journal's frontmatter and checks it. |

The command reads one journal and its frontmatter, and no config file. It checks syntax and the style only, so a journal whose transactions do not balance can still be formatted.

## Usage

```sh
ledgerlib format <file>
ledgerlib format --check <file>
```

### Declare a style

A journal asks for its layout in its own [frontmatter](../extensions/frontmatter.md), with the format plugin's option lines:

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 44
```

- `indent` is the number of spaces before each posting line and each note line of a transaction, from 1 to 8. Left out, it is 4.
- `amount-column` is the column each posting amount ends at, counting the first column of the line as 1, from 1 to 200, so amounts line up on their right edge. Left out, an amount follows its account after two spaces.

`#ledgerlib plugin uses format` declares the style with both options left out. A journal that does not name `format` at all has no style and prints as written.

The style belongs to the journal, so every tool that reads it lays it out the same way: this command, and the MCP server's [write tools](mcp-server/writing.md), which write a new or replaced transaction in it. A config file cannot set it, and no command-line option changes it.

### Print a journal in its style

Full journal: `household.journal`

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 44

2024-01-01   *   Opening balance
  Assets:Bank:Checking      1,000.00 USD
  Equity:Opening


2024-01-05 * (101)  Employer   ; January pay
	Assets:Bank:Checking    3,000.00 USD
	Income:Salary
```

```sh
ledgerlib format household.journal
```

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 44

2024-01-01 * Opening balance
    Assets:Bank:Checking        1,000.00 USD
    Equity:Opening

2024-01-05 * (101) Employer   ; January pay
    Assets:Bank:Checking        3,000.00 USD
    Income:Salary
```

Formatting changes only blanks that ledger does not read:

| What                                                            | Becomes                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------- |
| The blanks before a posting or note line                        | `indent` spaces                                                |
| The blanks between an account and its amount                    | Enough to end the amount at `amount-column`, and never under 2 |
| The blanks between the date, the status, the code and the payee | One space                                                      |
| Blanks at the end of a transaction's lines, except after a note | Removed                                                        |
| Two or more blank lines between entries                         | One blank line                                                 |

Everything else keeps its text: the payee with any spaces inside it, the blanks before a note, accounts, amounts as written, costs, lot annotations, comments, tags, directives, `comment` blocks, and the line endings. An account too long for the column keeps two spaces before its amount, because ledger reads a single space as part of the account's name. Formatting a formatted journal changes nothing.

### Print a journal without a style

A journal that declares no style is printed back byte for byte. The journal must be saved as UTF-8: a file holding other bytes, such as an `é` saved as Latin-1, is refused with status 1 and nothing printed, so its bytes are never printed back changed.

Full journal: `plain.journal`

```text
2024-01-01   *   Opening balance
  Assets:Bank:Checking      1,000.00 USD
  Equity:Opening
```

```sh
ledgerlib format plain.journal
```

```text
2024-01-01   *   Opening balance
  Assets:Bank:Checking      1,000.00 USD
  Equity:Opening
```

### Check a journal is formatted

`--check` prints nothing on stdout. It exits 0 when formatting would change nothing, and 1 naming the file when it would, so an editor or a commit hook can stop on an unformatted journal. A journal with no style always passes.

```sh
ledgerlib format --check household.journal
```

```text
household.journal: formatting would change this journal. Run "ledgerlib format household.journal" and save its output over the file.
```

### Journals with include lines

`format` formats the one file you give it. Its include lines are printed as written, the files they read are not read, and it says so on stderr. The status is unchanged.

Full journal: `household.journal`

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 44

2024-01-01 Opening
    Assets:Bank:Checking        3,000.00 SGD
    Equity:Opening

include 2024/*.journal
```

Full journal: `2024/01.journal`

```text
2024-01-05 Example Grocer
  Expenses:Groceries  40.00 SGD
  Assets:Bank:Checking
```

```sh
ledgerlib format household.journal > /dev/null
```

```text
household.journal: format reads this file alone and prints its include lines as written, so the parts they read are not formatted.
```

A part's layout comes from the frontmatter of the file that includes it, which the part does not hold, so `format` prints a part as written and `format --check` passes it, as it passes any file without a style. A part with ledgerlib lines of its own is laid out in their style, although every report on the journal ignores them with a warning:

```sh
ledgerlib format --check 2024/01.journal
```

This prints nothing and exits 0, although `2024/01.journal` is not laid out in the style of `household.journal`. A check of every file does not show that the parts are formatted.

### List diagnostics

With an error, nothing is printed on stdout, every diagnostic is listed on stderr, and the status is 1. That includes a mistake in the style.

Full journal: `wrong.journal`

```text
#ledgerlib option format indent 0
#ledgerlib option format width 80

2024-01-01 * Opening balance
    Assets:Bank:Checking  1,000.00 USD
    Equity:Opening
```

```sh
ledgerlib format wrong.journal
```

```text
wrong.journal:2:1: error: The plugin "format" has no option "width". Remove it; its options are: "indent", "amount-column". [core/unknown-option]
wrong.journal:1:1: error: The format option "indent" is 0, which is not a whole number of spaces from 1 to 8. Write it as #ledgerlib option format indent 4. [format/invalid-option]
```

Syntax errors are listed the same way.

Full journal: `broken.journal`

```text
2024-01-01 * Opening balance
    (Assets:Bank:Checking)    1,000.00 USD
    Equity:Opening

2024-13-01 * Employer
    Assets:Bank:Checking    3,000.00 USD
    Income:Salary
```

```sh
ledgerlib format broken.journal
```

```text
broken.journal:2:5: error: Virtual postings and posting state are not supported [syntax/unsupported]
broken.journal:5:1: error: Write the date as YYYY-MM-DD or YYYY/MM/DD, between years 1400 and 9999 [syntax/invalid-date]
```

## Options

| Option    | Meaning                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------- |
| `--check` | Print nothing; exit 1 and name the file when formatting would change it, and 0 when it would not. |

`format` takes a single file, `--check` and `-h`. See [Commands](index.md).

## Troubleshooting

| Message                                                                                                                                                                 | What to do                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [`format/invalid-option`](../reference/diagnostics.md#format)                                                                                                           | Write `indent` as a whole number from 1 to 8 and `amount-column` as one from 1 to 200, or leave either out.                      |
| [`core/unknown-option`](../reference/diagnostics.md#core)                                                                                                               | Remove the line; the style has only `indent` and `amount-column`.                                                                |
| [`core/frontmatter-invalid-value`](../reference/diagnostics.md#core)                                                                                                    | Write the option's value as JSON; until then the style cannot be read, so nothing is printed.                                    |
| [`syntax/unsupported`](../reference/diagnostics.md#syntax)                                                                                                              | Remove the syntax ledgerlib does not read; see [Journal syntax](../guide/journal-syntax.md).                                     |
| [`syntax/invalid-date`](../reference/diagnostics.md#syntax)                                                                                                             | Write the date as `YYYY-MM-DD` or `YYYY/MM/DD`.                                                                                  |
| Nothing printed, status 1                                                                                                                                               | Read the diagnostics on stderr and fix each one.                                                                                 |
| `formatting would change this journal`                                                                                                                                  | Run `ledgerlib format` on the file and save its output over it.                                                                  |
| `plain.journal holds bytes that are not UTF-8 text, so format would change them. Save it as UTF-8, then try again.`                                                     | The journal is saved in another encoding. Save it as UTF-8 in your editor, then run `format` again.                              |
| The journal prints unchanged                                                                                                                                            | It declares no style. Add `#ledgerlib plugin uses format` or option lines to its frontmatter.                                    |
| `format` accepts a journal that `balance` refuses                                                                                                                       | `format` checks syntax only; `balance` also runs checks such as [`balancing/unbalanced`](../reference/diagnostics.md#balancing). |
| `The plugin "format" reads its options only from each journal's frontmatter...`                                                                                         | A config file set the style. Remove `format` from its `plugins` and declare the style in each journal.                           |
| `format reads only the journal and its frontmatter, so it does not take -V, -X, -B or --now.`                                                                           | Remove those options, or use `balance` or `register`.                                                                            |
| `format reads only the journal and its frontmatter, so it does not take --json. Remove it, or use balance, register, budget, lots, instruments, transactions or print.` | Remove `--json`, or use one of the commands the [options table](index.md#options) marks for it.                                  |
| `format prints one journal, so it does not take --journal.`                                                                                                             | Give a file instead; use `balance` or `register` to read several journals.                                                       |

## Differences from ledger

| Case                                                                             | ledger                                                                            | ledgerlib                                                                                         |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Layout of a printed journal](../reference/compatibility.md#printed-layout)      | `print` writes every transaction in its own layout, whatever the journal declares | `format` keeps the journal's text and changes only the blanks its declared style covers           |
| [Unknown directive keyword](../reference/compatibility.md#unknown-directives)    | `print` ignores a line that starts with a keyword it does not know                | `format` prints the line back unchanged; the reports then refuse it as `core/unclaimed-directive` |
| [Unclosed `comment` block](../reference/compatibility.md#unclosed-comment-block) | Read to the end of the file                                                       | The same, and `format` adds a warning                                                             |
