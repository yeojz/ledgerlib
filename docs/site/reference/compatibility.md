# Compatibility with ledger

What ledgerlib reads the way ledger does, what it adds, and where it differs.

Each difference on this page is a small table of what ledger does and what ledgerlib does. Where the table needs more than a glance it comes after a line in plain words, and where there is something for you to do the entry says what. Any longer rule is folded below, and the last line names the pages that explain it. Most are refusals: where ledgerlib cannot read a form exactly as ledger does, it refuses the form with an error rather than read it another way, so a journal it accepts never means something else in ledger, apart from the cases the promise below names.

## The promise

A journal ledgerlib accepts gives the same accounts, amounts and balances in ledger. ledgerlib's additions sit where ledger ignores them. Where ledgerlib cannot read a form as ledger does, it refuses it with an error. Four cases are exceptions:

| Exception                        | What happens                                                                                                                                                                                                                            | Note                                                                                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Strict checking                  | Under ledger's `--strict` a metadata tag that no `tag` directive declares, such as a `link` tag on a posting or a `uuid` tag on a transaction, is a warning, and under `--pedantic` an error. The declaration matches by exact case.    | ledgerlib accepts `tag` declarations: declare `tag link`, `tag UUID` and any other tag above the first entry that uses it. Turn on `tags/undeclared-tag` to list the tags still missing one. |
| A repeated uuid                  | ledger treats a transaction's `UUID` tag as its identity: it refuses a file where two transactions share one and differ, and counts one where they match.                                                                               | ledgerlib reports every repeat as an error, so its balances never differ from ledger's without you being told.                                                                               |
| Three tag forms                  | `:tag:` metadata, `Key::` typed metadata whose value is not one quoted string, and a tag with an empty value are not refused: the [`tags`](../plugins/tags.md) plugin reads them as tags.                                               | Only a `uuid` tag written that way is reported, as an error.                                                                                                                                 |
| Accepted here, refused by ledger | Account chains deep enough to crash ledger, about 1,000 segments. A bare word ledgerlib does not know under an `account` or `commodity` declaration, such as `foo` or `DEFAULT`, which ledger refuses as a line that needs an argument. | A later change will refuse those words too.                                                                                                                                                  |

## What the extensions add {#what-the-extensions-add}

Ledger ignores each of these, because they live in comments, tags and metadata, or on ledgerlib's command line.

| Extension                                                 | What it adds                                                                                                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Journal sets](../extensions/journal-sets.md)             | Several journals read together with `-j`, one of them the focus.                                                                                                           |
| [Journal references](../extensions/journal-references.md) | The `journal`, `remote`, `aggregates` and `link` tags, which pair postings between journals or check an aggregate's total.                                                 |
| [Frontmatter](../extensions/frontmatter.md)               | `#ledgerlib` comment lines of plugins, plugin options and rule severities for one journal.                                                                                 |
| [Rule severities](../extensions/rule-severities.md)       | The `#ledgerlib rule` line, which makes a check stricter for one journal.                                                                                                  |
| [Plugin options](../extensions/plugin-options.md)         | The `#ledgerlib option` line, such as `from` for price journals.                                                                                                           |
| [format](../commands/format.md)                           | A formatter style in the format plugin's options, and the `format` command that applies it.                                                                                |
| [Lot booking](../extensions/booking.md)                   | The `booking` tag and the `lots` report, with realised gains.                                                                                                              |
| [Dated instruments](../extensions/instruments.md)         | Terms of a deposit, bill or bond on its account, and the `instruments` report.                                                                                             |
| [uuid](../commands/uuid.md)                               | A `uuid` tag that names a transaction, and the `uuid` command that adds it.                                                                                                |
| [transactions](../commands/transactions.md)               | The `transactions` command, which lists each transaction with its line, date, payee and uuid.                                                                              |
| [Config](configuration.md)                                | `config.ledgerlib`, `#ledgerlib` lines that choose plugins, their options, rule severities and the decimals cap of report rows, and that ledger reads as an empty journal. |
| [MCP server](../commands/mcp-server.md)                   | The reports and the writing tools, for an agent to call.                                                                                                                   |
| [plugins](../commands/plugins.md)                         | Lists the config in use and the plugins a run loads.                                                                                                                       |

## Mistakes in a journal {#mistakes}

### Several mistakes in one entry {#every-mistake-in-an-entry}

| ledger                                | ledgerlib                                             |
| ------------------------------------- | ----------------------------------------------------- |
| Reports the first mistake in an entry | Reports every one, so you can fix the entry in one go |

See [Mistakes](../features/mistakes.md#differences-from-ledger).

### The exit status {#exit-status}

**In short:** ledgerlib exits with status 1 for any number of errors in a journal, and when the output could not all be written. A wrong command line exits with status 2. **What to do:** in a script, test for a status other than 0, not for a count of errors.

| ledger                                   | ledgerlib                             |
| ---------------------------------------- | ------------------------------------- |
| Exits with the number of errors it found | Exits with 1 for any number of errors |

See [Mistakes](../features/mistakes.md#differences-from-ledger).

When the output is cut short or cannot be written:

| Case                                                  | ledger                                                                                                    | ledgerlib                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Output cut short because its reader closed early      | Exits 0 with nothing on stderr, except for a long register, where it exits 1, also with nothing on stderr | Exits 1 and prints nothing more           |
| Output that cannot be written, such as to a full disk | Exits 0 too                                                                                               | Exits 1 and says so in one line on stderr |

ledgerlib exits 1 whenever the result was not all written, because status 0 means the result was printed.

When the journal cannot be read, ledgerlib says `Cannot read <path>. Check that the file exists and can be read, then try again.` in place of ledger's own message:

| Case                                                                                              | ledger                                                                                                           | ledgerlib                                                                           |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A folder, `/` included, or a path that does not exist                                             | Exits 1 with `Cannot read journal file`                                                                          | Exits 1                                                                             |
| A file inside a folder you may not enter                                                          | Exits 1 with `Permission denied`                                                                                 | Exits 1                                                                             |
| A file you may not read                                                                           | On Linux, reads it as an empty journal: prints nothing and exits 0. On macOS, exits 1 with `Could not open file` | Exits 1, so a report never comes from a journal that was not read                   |
| A file that can be read, given on its own, whose name is no journal name, such as `(old).journal` | Reads it                                                                                                         | Refuses the name with status 2; name it with `-j`, such as `-j books=(old).journal` |

See [Exit statuses](../commands/index.md#exit-statuses).

### An unknown word with indented lines below it {#unknown-word-with-indented-lines}

| ledger                                                                               | ledgerlib                                                                                  |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Ignores the word's line and reports the first indented line as unexpected whitespace | Reads the lines as one directive and reports `core/unclaimed-directive` on the word's line |

See [Mistakes](../features/mistakes.md#differences-from-ledger).

### A line that begins nothing {#line-that-begins-nothing}

**In short:** ledger silently drops a line that starts with a stray character. ledgerlib reports it, so a mistyped line is not dropped unseen. **What to do:** fix or delete the line.

| Line starts with                                               | ledger                                           | ledgerlib                              |
| -------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------- |
| A character that begins no entry, such as `?`, `)`, `&` or `>` | Skips it without a message                       | Reports it as `syntax/unexpected-text` |
| `^`                                                            | Silently reads nothing more of the file after it | Reports it as `syntax/unexpected-text` |

See [Mistakes](../features/mistakes.md#differences-from-ledger).

### Indented lines after an unbalanced transaction {#lines-after-an-unbalanced-transaction}

| ledger                                                                                                      | ledgerlib                                    |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Skips the indented lines after a blank line that follows a transaction it cannot balance, without a message | Reports each of them as `syntax/orphan-line` |

See [Mistakes](../features/mistakes.md#differences-from-ledger).

## Journal syntax {#journal-syntax}

### Dates {#dates}

**What to do:** write dates as `2024-02-01` or `2024/02/01`.

| ledger                                                          | ledgerlib                                                                                                            |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Is laxer about the separator and the width of the month and day | Reads `YYYY-MM-DD` or `YYYY/MM/DD` only, with one separator, a two-digit month and day, and a year from 1400 to 9999 |

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [Transactions](../features/transactions.md#differences-from-ledger) and [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger).

### Virtual postings and posting states {#virtual-postings}

**In short:** ledgerlib does not read virtual postings, or a status on one posting. It refuses them, so they are never read as ordinary postings.

| Written                               | ledger                               | ledgerlib                          |
| ------------------------------------- | ------------------------------------ | ---------------------------------- |
| An account in parentheses or brackets | Reads it as a virtual posting        | Refuses it as `syntax/unsupported` |
| `*` or `!` before an account          | Reads it as the posting's own status | Refuses it as `syntax/unsupported` |

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [Transactions](../features/transactions.md#differences-from-ledger), [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger), [Monthly budget with envelopes](../use-cases/monthly-budget.md#differences-from-ledger) and [Shared expenses with flatmates](../use-cases/shared-expenses.md#differences-from-ledger).

### Balance assertions and assignments {#balance-assertions}

**In short:** ledgerlib does not read `= AMOUNT` on a posting. It refuses it, so a journal that relies on the check is never read with the check skipped.

| Written                            | ledger                                                    | ledgerlib                              |
| ---------------------------------- | --------------------------------------------------------- | -------------------------------------- |
| An amount after `=` on a posting   | Checks it against the account's balance                   | Refuses it as `syntax/unexpected-text` |
| A posting that has only `= AMOUNT` | Fills the posting so the balance comes out at that amount | Refuses it as `syntax/unexpected-text` |

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger), [A mortgage and its repayments](../use-cases/mortgage.md#differences-from-ledger), [Shared expenses with flatmates](../use-cases/shared-expenses.md#differences-from-ledger) and [Travel in other currencies](../use-cases/travel-currencies.md#differences-from-ledger).

### Automated transactions {#automated-transactions}

**In short:** ledgerlib does not read an automated transaction, a line that opens with `=` and a query, whose postings ledger adds to each later transaction with a matching posting. It refuses the line, so a journal that relies on the added postings is never read without them.

| Written                                                          | ledger                                                              | ledgerlib                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------- |
| A line that opens with `=`, such as `= /Food/`, and its postings | Adds its postings to each later transaction with a matching posting | Refuses it as `syntax/unexpected-text` |

See [Split dinner with friends](../use-cases/dinner-with-friends.md#differences-from-ledger), [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [Monthly budget with envelopes](../use-cases/monthly-budget.md#differences-from-ledger) and [Shared expenses with flatmates](../use-cases/shared-expenses.md#differences-from-ledger).

### Other metadata forms {#other-metadata-forms}

**In short:** three ways of writing metadata mean something to ledger that they do not mean to ledgerlib. ledgerlib keeps them as written and reads them as plain tags.

| Form              | ledger                                                                        | ledgerlib                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `:tag:`           | Gives it meaning as tags; only the first colon group of a comment counts      | Keeps it as written; the `tags` plugin reads it as tags                                                         |
| `Key::`           | Gives it meaning as typed metadata, whose value it works out as an expression | Keeps it as written; the `tags` plugin reads it as a tag, and reads its value only when it is one quoted string |
| An empty `; Key:` | Gives it meaning                                                              | Keeps it as written; the `tags` plugin reads it as a tag                                                        |

In ledgerlib only `uuid` gives any of them meaning.

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger) and [Transactions](../features/transactions.md#differences-from-ledger).

### Unknown directives {#unknown-directives}

**In short:** ledgerlib's reports refuse a directive they do not read. Its `format` leaves the line alone.

| ledger                                                             | ledgerlib                                                                                                                                                  |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print` ignores a line that starts with a keyword it does not know | `format` prints the line back unchanged, and the reports refuse every directive except `account`, `commodity`, `tag` and `P` as `core/unclaimed-directive` |

That includes `payee`, so a `payee` directive that renames a transaction by its uuid is not supported.

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [format](../commands/format.md#differences-from-ledger) and [uuid](../commands/uuid.md#differences-from-ledger).

### An unclosed comment block {#unclosed-comment-block}

| ledger                                                                                                                                         | ledgerlib                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Reads a `comment` block with no `end comment` to the end of the file, and one left open at the end of an included part to the end of that part | Does the same, and adds a warning |

See [Journal syntax](../guide/journal-syntax.md#differences-from-ledger), [format](../commands/format.md#differences-from-ledger) and [Include lines](../features/include.md#differences-from-ledger).

### An indented `#ledgerlib` line {#indented-ledgerlib-line}

**In short:** an indented `#ledgerlib` line outside a comment block is refused, because ledger can read it as a posting. **What to do:** start every `#ledgerlib` line at the left margin.

| Where the indented line sits                            | ledger                                                                                                     | ledgerlib                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Under a transaction                                     | Reads it as a posting to an account of that name, accepted silently when every other posting has an amount | Refuses it as `core/frontmatter-indented-line` |
| Under an `account` directive                            | Ignores the line                                                                                           | Refuses it as `core/frontmatter-indented-line` |
| At the top of a file, or after a top-level comment line | Refuses it                                                                                                 | Refuses it as `core/frontmatter-indented-line` |

ledgerlib refuses an indented `#ledgerlib` line wherever it sits outside a comment block, and reads only an unindented one as a setting.

See [Frontmatter](../extensions/frontmatter.md#differences-from-ledger).

### A first line after a byte order mark {#byte-order-mark}

**In short:** a byte order mark is an invisible character some editors save at the start of a file. ledger misreads the first line after one; ledgerlib reads that line only when it is a comment of two or more words, and refuses anything else. **What to do:** save the file without the mark, or begin it with a comment line of two or more words.

| Marked first line                                                                 | ledger                                                                                                | ledgerlib                            |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A comment of two or more words, such as `; household journal` or a ledgerlib line | Ignores it                                                                                            | Reads it                             |
| An `account` line                                                                 | Loses it without a message                                                                            | Refuses it: `syntax/unexpected-text` |
| A transaction header                                                              | Ignores the header, then stops at the first posting with "Unexpected whitespace at beginning of line" | Refuses it: `syntax/unexpected-text` |
| One word alone, such as `;note`                                                   | Stops with "Directive ... requires an argument"                                                       | Refuses it: `syntax/unexpected-text` |

::: details The exact rule

- ledger does not strip the mark: it reads the first line as a directive whose name is the line's first word with the mark in front. It ignores the line when more words follow and refuses it when none do. When the ignored line is a transaction header, the posting under it is an indented line with no entry above it, which ledger refuses.
- ledgerlib reads a marked comment line whose first word is followed by a blank and a further word. A form feed or vertical tab alone is not a word.
- A mark at the start of an included part is refused with `syntax/unexpected-text` too.

:::

See [Frontmatter](../extensions/frontmatter.md#differences-from-ledger).

### Printed layout {#printed-layout}

**In short:** ledgerlib's `format` changes only blanks, and only when the journal declares a style. ledger's `print` rewrites every transaction in a layout of its own.

| ledger                                                                                                      | ledgerlib                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print` writes every transaction in a layout of its own, whatever the journal looks like, and declares none | `format` keeps the journal's text and changes only the blanks covered by the formatter style the journal declares in its frontmatter, or prints it byte for byte when it declares none |

Ledger reads the result as the same journal.

See [format](../commands/format.md#differences-from-ledger).

### `alias` and `payee` lines under a declaration {#declaration-lines}

**In short:** ledger uses these lines to send a posting to another account or commodity. ledgerlib applies none of them, so it refuses each as an error. **What to do:** remove the line and write the declared name in the postings, or declare the name the postings use.

| Line                        | ledger applies it                                                                                                  | ledgerlib refuses it as       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| `alias` under an `account`  | A posting to `checking` goes to the account whose declaration has `alias checking`                                 | `accounts/account-alias`      |
| `payee` under an `account`  | A posting to an account ending in `Unknown` goes to the account whose `payee` line matches the transaction's payee | `accounts/account-payee`      |
| `alias` under a `commodity` | `10 UNIT` reads as `10 USD` under `commodity USD` with `alias UNIT`                                                | `commodities/commodity-alias` |

See [Accounts](../features/accounts.md#differences-from-ledger) and [Commodities and amounts](../features/commodities.md#differences-from-ledger).

## Commodities and amounts {#commodities}

### A decimal comma nothing declares {#european-numbers}

**In short:** ledger guesses whether a comma starts the decimals; ledgerlib reads a decimal comma only in a journal that says so. **What to do:** put `--decimal-comma` on a line of its own at the top of the journal, or write the decimals after a full stop.

| Written, with no `--decimal-comma` line | ledger                                                                        | ledgerlib                              |
| --------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------- |
| `1,5 EUR`                               | Reads the lone comma as a decimal comma                                       | Refuses it as `syntax/invalid-amount`  |
| `1.000,00 EUR`                          | Reads it as one thousand, and prints every euro after it with a decimal comma | Refuses it as `syntax/unexpected-text` |

Without the line, ledgerlib reads a comma only between groups of three digits and a full stop only before the decimals.

See [Commodities and amounts](../features/commodities.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### Where `--decimal-comma` goes {#decimal-comma-line}

**In short:** ledger reads its `--decimal-comma` option line wherever it stands, from there on, into every file it reads after it; ledgerlib reads it only in a journal's frontmatter, at the top of its root file. **What to do:** write the line once, in the root file, above the first amount and the first include line.

| Written                                                                | ledger                                                                                       | ledgerlib                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| The line after an amount or an include line                            | Reads the amounts above it with a full stop and those below with a comma                     | Refuses it as `syntax/number-format-after-amount`                          |
| The line in an included part                                           | Reads the rest of the part, the rest of the including file and every later file with a comma | Refuses it as `syntax/number-format-in-part`                               |
| The line twice                                                         | Reads the lines as one                                                                       | Reads them as one, and warns the second as `core/frontmatter-repeated`     |
| The line after an entry with no amount, such as an `account` directive | Reads the amounts below it with a comma                                                      | Refuses it as `syntax/number-format-late`                                  |
| The line beside `#ledgerlib config decimal-mark full-stop`             | Reads the line, and the other as a comment                                                   | Refuses the second as `syntax/number-format-conflict`, and the first stays |
| `#ledgerlib config decimal-mark comma` in a journal                    | Ignores it as a comment                                                                      | Refuses it as `core/frontmatter-invalid-value`                             |
| `1234.567 EUR` under the line                                          | Reads 1234567: it checks no group widths                                                     | Refuses it as `syntax/invalid-amount`                                      |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### The `--decimal-comma` flag and the config's default {#decimal-comma-default}

**In short:** ledger's `--decimal-comma` flag reads every file of a run with a decimal comma; ledgerlib's flag, and the config's `#ledgerlib config decimal-mark`, apply only to journals that declare no format, and warn each of them. **What to do:** write `--decimal-comma` in each journal that uses a decimal comma, so that ledger reads it alike on its own.

| Case                                                                         | ledger                        | ledgerlib                                                       |
| ---------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- |
| A journal with no line, read under the flag or the config's comma            | Reads it with a decimal comma | The same, with the warning `core/number-format-from-default`    |
| A journal holding `#ledgerlib config decimal-mark full-stop`, under the flag | Reads it with a decimal comma | Reads it with a full stop                                       |
| The MCP server                                                               | Has none                      | Takes no per-request decimal mark; the config's default applies |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger).

### Quantities in rows {#decimal-comma-rows}

**In short:** under `--decimal-comma`, ledger's `csv` writes quantities with a comma; ledgerlib's report rows always use a full stop. **What to do:** nothing; a program reads one notation from every journal.

| Output                                   | ledger                   | ledgerlib                                          |
| ---------------------------------------- | ------------------------ | -------------------------------------------------- |
| A quantity of twelve and a half, as data | `12,5` in its csv output | `12.5` in report rows, `--json` and the MCP server |
| The same amount in report text           | `12,50 EUR`              | `12,50 EUR`                                        |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger).

### Quoted commodities {#quoted-commodities}

| ledger                                                          | ledgerlib                              |
| --------------------------------------------------------------- | -------------------------------------- |
| Accepts a commodity name in double quotes, such as `"MUTUAL 1"` | Refuses it as `syntax/unexpected-text` |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### Rounding ties {#rounding-ties}

| ledger                                                                     | ledgerlib                          |
| -------------------------------------------------------------------------- | ---------------------------------- |
| Is not consistent when a value is exactly halfway between two shown values | Always rounds a tie away from zero |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger).

### Text after a format {#text-after-a-format}

**What to do:** delete the extra text.

| ledger                                                                                     | ledgerlib                                  |
| ------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Ignores anything after the sample amount of a `format` line, as in `format 1,000.00 EUR 3` | Refuses it as `commodities/invalid-format` |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger).

## Balancing {#balancing}

### A posting that cannot be filled {#unfillable-posting}

**In short:** a posting without an amount has nothing to be filled with when the other amounts already add up to zero and one of them is a zero amount in a second commodity. A zero with no commodity counts as a second commodity beside an amount that has one. ledgerlib refuses it in every order; ledger's answer depends on the order of the postings.

| ledger                                                                                                                                                                               | ledgerlib                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Accepts or refuses a posting without an amount, when the other amounts add up to zero and one of them is a zero amount in a second commodity, depending on the order of the postings | Refuses it in every order, with `balancing/unfillable` |

See [Balancing](../features/balancing.md#differences-from-ledger).

### A cost between two commodities {#inferred-cost}

| ledger                                                       | ledgerlib                                                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Infers a cost when two commodities balance with none written | Infers none, and refuses the transaction with `balancing/implied-cost`, an error no config can lower |

See [Balancing](../features/balancing.md#differences-from-ledger) and [Travel in other currencies](../use-cases/travel-currencies.md#differences-from-ledger).

### Exact comparison {#exact-comparison}

| ledger                                                                                                                                  | ledgerlib                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Compares amounts at the decimals of a commodity's `format` line, so it accepts `1.001 EUR` against `-1.000 EUR` under `format 1.00 EUR` | Compares exactly and reports the transaction with `balancing/unbalanced` |

See [Balancing](../features/balancing.md#differences-from-ledger).

### An elided amount beside a lot price {#elided-amount-beside-a-lot-price}

| ledger                                                                                                      | ledgerlib                                                                                               |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Fills a posting without an amount with the lot's commodity when another posting has a lot price and no cost | Refuses the transaction with `balancing/elided-against-lot-price`, so ledger never reads it differently |

See [Balancing](../features/balancing.md#differences-from-ledger) and [Investments and lots](../use-cases/investments.md#differences-from-ledger).

## Periodic transactions {#periodic-transactions}

### Period forms {#periodic-period-forms}

**In short:** ledger reads and budgets intervals of more than one unit, month and weekday names, dates relative to today, dates without a year or with unpadded, dotted or mixed separators, an interval written after the dates or twice, `in` beside another bound, and an end before the begin. ledgerlib reads one interval of one unit first, then dates written in full. A period made only of forms ledger reads and budgets, with one of these among them, is `budget/unsupported-period` rather than read against the day it runs; a config may lower that rule and still have journals ledger reads and budgets. Anything left over makes the period `budget/unread-period`, whose message says what ledger does: it refuses a note, a word it does not know, an impossible date or `ago` out of place, even after `biweekly`; it reads a year from 32 to 1399 or from 10000 to 65535, `every 0 months` a yearly period from 9998 after 1 January and a weekly one from the first week of 1400, but its budget report fails on them; and it reads a word after a number or a month name in ways its manual does not describe. ledgerlib also refuses some periods ledger budgets: a number from 1 to 31 alone, which ledger reads as a day of the month, a begin in 9999 with no end there, an interval or a date shift of more than 100 years, a begin from which two intervals pass 9999, an interval of weeks that begins within two intervals of 1400, and a begin it cannot date, such as `from monday`, beside a year near either end.

| ledger                                                                                                                                                                                                                                                                                   | ledgerlib                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Reads and budgets `biweekly`, `every 2 weeks`, `from oct`, `from monday`, `from 2024/1/1`, `from 2024.01.01`, `from 2024-01/01`, `from 10/1`, `from this month`, `in 2024 monthly`, `monthly weekly`, `in 2024 to 2025` and an end before the begin, relative dates against today's date | Refuses each with `budget/unsupported-period`, a rule a config can lower |
| Refuses `biweekly ; groceries`, `every 2 weeks foo`, `monthly from monday bar` and `biweekly between 2024 and 2025`                                                                                                                                                                      | Refuses each with `budget/unread-period`, saying ledger refuses it       |
| Reads `in 1300`, `in 10000`, `every 0 months`, `yearly from 9998-06-15` and `weekly from 1400-01-01`, and fails or never finishes its budget report on each                                                                                                                              | Refuses each with `budget/unread-period`                                 |
| Budgets `in 24`, `daily from 9999-12-31`, `every 13 months from 9998-06-01`, `weekly from 1400-01-14` and `every 3000 years`, and fails its budget report on `in 9999`, `weekly from 1400-01-12` and `every 4000 years`                                                                  | Refuses each with `budget/unread-period`                                 |

See [Periodic transactions](../features/periodic-transactions.md#differences-from-ledger).

### A period with no interval {#periodic-without-interval}

**In short:** ledger reads `~`, `~ 2024-02` or `~ from 2024-02 to 2024-04`, then fails its budget report on the journal, as it does on most periods with no interval. It budgets one whose begin is still to come, such as `~ 2027`, `~ from 2027`, `~ 9998-06-15`, `~ next year`, `~ 12/31` or `~ 2 weeks hence`. ledgerlib refuses every period with no interval when it reads the journal.

| ledger                                                                                                             | ledgerlib                                                         |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Reads the journal, then fails its budget report on most such periods, and budgets one whose begin is still to come | Refuses each with `budget/no-interval`, a rule a config can lower |

See [Periodic transactions](../features/periodic-transactions.md#differences-from-ledger).

### A cost or lot annotation on a periodic posting {#periodic-annotated-posting}

**In short:** ledger budgets a periodic posting written `10 ACME @ 10 SGD` as `10 ACME`, then fails a budget report that sets it against amounts in another commodity. ledgerlib refuses the posting.

| ledger                                                                     | ledgerlib                                                             |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Reads it, budgets the amount, and fails a budget report mixing commodities | Refuses it with `budget/annotated-posting`, a rule a config can lower |

See [Periodic transactions](../features/periodic-transactions.md#differences-from-ledger).

### A periodic transaction whose only posting has no amount {#periodic-empty-posting}

**In short:** ledger reads `~ monthly` followed by one posting without an amount, then stops a budget report on the journal with `Cannot negate an uninitialized amount`. ledgerlib refuses it when it reads the journal. Lowered, the posting budgets nothing and its account still counts as budgeted, so postings to it and below it show against an empty budget.

| ledger                                                            | ledgerlib                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| Reads it, then stops a budget report with an uninitialised amount | Refuses it with `budget/empty-posting`, a rule a config can lower |

See [budget](../commands/budget.md#differences-from-ledger).

### A periodic posting with nothing to fill {#periodic-unfillable-posting}

**In short:** in a periodic transaction whose amounts add up to zero, with a zero amount in a second commodity, a posting without an amount has nothing to be filled with. ledger reads it, though it refuses the same postings in a transaction, and then fails a budget report on the journal. ledgerlib refuses it, as in a transaction.

| ledger                                                            | ledgerlib                              |
| ----------------------------------------------------------------- | -------------------------------------- |
| Reads it, then fails a budget report with an uninitialised amount | Refuses it with `balancing/unfillable` |

See [Periodic transactions](../features/periodic-transactions.md#differences-from-ledger).

### A periodic transaction off in two commodities {#periodic-two-commodities}

**In short:** a periodic transaction such as `10 ACME` against `-200 USD` does not add up, and ledger reads it without a word and records no cost or price from it, as it would from a transaction. ledgerlib refuses it with `balancing/unbalanced`, not `balancing/implied-cost`; a config that lowers the rule reads it as ledger does.

| ledger                                         | ledgerlib                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| Reads it, and records no cost or price from it | Refuses it with `balancing/unbalanced`, which a config may lower |

See [Periodic transactions](../features/periodic-transactions.md#differences-from-ledger).

## Budgets {#budgets}

### The budget report's period {#budget-period}

**In short:** without a period, ledger's `budget` runs to today's date, so the same journal reports a larger budget each month. With one, it budgets only from where the transactions it reads fall: it prints nothing for a period without a transaction, and leaves out some weeks of a month, depending on where its transactions fall. ledgerlib never reads today's date. Without a period it covers the journal's first to last transaction, each periodic transaction aligned to its own interval, and extends to `--now` only when it is given; with one it budgets every interval of that period. With nothing budgeted, `--add-budget` and `--unbudgeted` cover the journal's own days, from its first transaction to its last or to `--now` when later; ledger's text shows no dates there, so only the rows and the interval blocks differ.

| ledger                                                                                                                                     | ledgerlib                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Without a period, budgets every interval up to today                                                                                       | Budgets the intervals of the journal's first to last transaction, or up to `--now` when given                            |
| With `-p 2025` on a journal with no transaction in 2025, prints nothing                                                                    | Prints the year's budget beside an actual of 0                                                                           |
| With `--add-budget` or `--unbudgeted` on a journal with no budget, under `-D`, `-W`, `-M`, `--quarterly` or `-Y`, prints one undated block | Gives each interval its own block, the intervals after the last transaction up to a later `--now` with their total alone |
| With `-p 2024-03` and a weekly budget, budgets only some of its weeks, depending on where its transactions fall                            | Budgets every Sunday of the month                                                                                        |

See [budget](../commands/budget.md#differences-from-ledger), [Monthly budget with envelopes](../use-cases/monthly-budget.md#differences-from-ledger) and [Subscriptions and recurring bills](../use-cases/subscriptions.md#differences-from-ledger).

### Where a posting counts {#budget-folding}

**In short:** ledgerlib counts a posting against the nearest of its account and its ancestors that a periodic transaction names, whatever that budget's span; the spans set only the budget each period shows, so an account whose budget runs nowhere in the period shows its spending against a budget of 0. Ledger's choice depends on the order the periodic transactions are written in, on which budgets run in the period, and on the account patterns given, by a rule that was not determined. In the cases checked it keeps a posting to a named account on that account, whether or not its budget runs; for a posting to a sub-account it takes the first periodic transaction at or above it, in the order written, whose budget runs in the period, else the first at or above it. So writing each deeper account's periodic transaction first makes some cases agree, but not all. Without account patterns, these differences are about which line shows the spending, and the parent's total is the same in both. With patterns, ledger leaves out a posting whose account, chosen in that order, the patterns do not select, so a total can differ. Over a period that spans a bounded budget's end, ledger counts that budget's postings only up to a cut that moves with the report's begin, where ledgerlib counts every posting of the period; in one generated journal it also left out a posting to an account whose budget had ended before the period. When ledger prints a parent on a line of its own, see [A parent with postings outside the report](#parent-own-line).

| ledger                                                                                                                                                                                                                                                                                                                                             | ledgerlib                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| With `~ monthly` for `Expenses:Food` written before `~ monthly` for `Expenses:Food:Dining`, counts a posting to `Expenses:Food:Dining:Cafe` against `Expenses:Food`                                                                                                                                                                                | Counts it against `Expenses:Food:Dining`, its nearest budgeted ancestor                                                                                                               |
| With `~ monthly` for `Expenses:Food` written before `~ monthly from 2024-03-01 to 2024-05-01` for `Expenses:Food:Dining`, and `-p 2024-02`, counts a posting to `Expenses:Food:Dining` against `Expenses:Food`                                                                                                                                     | Counts it against `Expenses:Food:Dining`, with a budget of 0, beneath `Expenses:Food`                                                                                                 |
| With `~ monthly from 2024-07-01 to 2024-08-01` for `Expenses:Food:Dining` written before `~ monthly` for `Expenses:Food`, and `-p 2024-09`, keeps a posting to `Expenses:Food:Dining` on it and counts one to `Expenses:Food:Dining:Cafe` against `Expenses:Food`; with the account pattern `Expenses`, counts both against `Expenses:Food:Dining` | Counts both against `Expenses:Food:Dining`, with a budget of 0, with or without the pattern                                                                                           |
| With one `~ monthly` budgeting `Expenses:Food` and then `Expenses:Food:Fruit`, and the account pattern `Fruit`, counts a posting to `Expenses:Food:Fruit` against `Expenses:Food`, which the pattern does not select, and leaves it out: Fruit shows its budget against an actual of 0                                                             | Counts it against `Expenses:Food:Fruit`, its nearest budgeted account, beside its budget                                                                                              |
| With `~ monthly` for `Expenses` written before `~ monthly` for `Expenses:Food:Fruit`, and the account patterns `Expenses$` and `Apple`, counts a posting to `Expenses:Food:Fruit:Apple` against `Expenses`, which the patterns select, and shows it there                                                                                          | Counts it against `Expenses:Food:Fruit`, its nearest budgeted account, whose budget the patterns do not select, and leaves it out: `Expenses` shows its budget against an actual of 0 |
| With `~ monthly from 2024-02-01 to 2024-03-01`, postings on the 5th and 25th of each month and `-p "from 2024-01-01 to 2024-05-01"`, counts those up to 5 March, the first after the end                                                                                                                                                           | Counts every posting of the period, January to April                                                                                                                                  |

See [budget](../commands/budget.md#differences-from-ledger).

### Intervals {#budget-intervals}

**In short:** ledger's `budget` with `--monthly` or another interval flag prints a budget of 0 for every account. ledgerlib gives a block of rows per interval, each the report ledger prints for that interval alone with `-p`.

| ledger                                      | ledgerlib                                          |
| ------------------------------------------- | -------------------------------------------------- |
| Prints a budget of 0 under an interval flag | Gives each interval its own block, with its budget |

See [budget](../commands/budget.md#differences-from-ledger).

### The percent {#budget-percent}

**In short:** ledger prints a percent of 0 where the budget is zero, and divides the quantities where the actual and the budget are in different commodities. Where the actual is in several commodities, it stops against a budget that is not zero, and prints the row out of line against a budget of zero. ledgerlib's percent is `null` in each case, and blank in its text.

| ledger                                                                                                                                          | ledgerlib                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `0` for a budget of zero                                                                                                                        | `null`, blank in the text                          |
| `10%` for an actual of `USD 5.00` against a budget of `EUR 50.00`                                                                               | `null`, blank in the text                          |
| Stops with "Cannot convert a balance with multiple commodities to an amount" for an actual in two commodities against a budget that is not zero | `null`, and the report goes on                     |
| Prints 0, with the actual's amounts out of line, for an actual in two commodities against a budget of zero                                      | `null`, blank in the text, and the amounts in line |

See [budget](../commands/budget.md#differences-from-ledger).

### Flags {#budget-flags}

**In short:** ledger's `balance` and `register` take `--budget`, `--add-budget` and `--unbudgeted`, and ledger has `--forecast` and `--budget-format`. ledgerlib reads budgets only in its budget report, where `--add-budget` and `--unbudgeted` are read, with neither forecasting nor a format. Given both, ledger prints the `--add-budget` report whichever comes first, and ledgerlib refuses the pair, since each asks for a different report. Its budget report also refuses `--flat` beside `--depth`, for which ledger prints nothing, a sort, on which ledger fails, a payee pattern, which leaves ledger's budget at 0, and a valuation: for `-V` and `-X` ledger values the report at market prices, and prints nothing when no price leads to the commodity, and for `-B` it prints the report as without it.

| ledger                                                                                                                                                                                                                                                       | ledgerlib                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `balance --budget`, `register --budget` and the other budget flags                                                                                                                                                                                           | Not read; the budget report alone budgets  |
| `--forecast` and `--budget-format`                                                                                                                                                                                                                           | Not read                                   |
| `budget --flat --depth 1` prints nothing; `budget -V` and `budget -X $` value the report at market prices, and print nothing when no price leads to the commodity; `budget -B` prints the report as without it; `budget -S` fails; `budget @Payee` budgets 0 | Refuses each as a request it cannot answer |
| `budget --add-budget --unbudgeted`, in either order, prints the `--add-budget` report                                                                                                                                                                        | Refuses the two together                   |

See [budget](../commands/budget.md#differences-from-ledger), [Monthly budget with envelopes](../use-cases/monthly-budget.md#differences-from-ledger), [Subscriptions and recurring bills](../use-cases/subscriptions.md#differences-from-ledger) and [A mortgage and its repayments](../use-cases/mortgage.md#differences-from-ledger).

## Costs and lot prices {#costs-and-lots}

### Virtual costs {#virtual-costs}

| ledger                                     | ledgerlib                   |
| ------------------------------------------ | --------------------------- |
| Accepts the virtual costs `(@)` and `(@@)` | Refuses them as unsupported |

See [Costs](../features/costs.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### A price without a commodity {#price-without-a-commodity}

| ledger                                                                                                        | ledgerlib  |
| ------------------------------------------------------------------------------------------------------------- | ---------- |
| Accepts a cost or a lot price on an amount with no commodity, or written without one, as in `10 ACME @ 20.00` | Refuses it |

See [Costs](../features/costs.md#differences-from-ledger), [Lot prices](../features/lot-prices.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### Total lot prices and lot value expressions {#total-lot-prices-and-value-expressions}

| Written                                        | ledger     | ledgerlib                 |
| ---------------------------------------------- | ---------- | ------------------------- |
| A total lot price <code v-pre>{{PRICE}}</code> | Accepts it | Refuses it as unsupported |
| A lot value expression `((...))`               | Accepts it | Refuses it as unsupported |

See [Lot prices](../features/lot-prices.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### Lot details after the cost {#lot-details-after-the-cost}

**What to do:** write lot details between the amount and the cost.

| ledger                                                   | ledgerlib  |
| -------------------------------------------------------- | ---------- |
| Accepts a lot price, date or note written after the cost | Refuses it |

See [Lot prices](../features/lot-prices.md#differences-from-ledger), [Journal syntax](../guide/journal-syntax.md#differences-from-ledger) and [Investments and lots](../use-cases/investments.md#differences-from-ledger).

### A negative lot price, or one in the lot's own commodity {#negative-or-self-priced-lots}

| Written                                | ledger     | ledgerlib  |
| -------------------------------------- | ---------- | ---------- |
| A negative lot price                   | Accepts it | Refuses it |
| A lot price in the lot's own commodity | Accepts it | Refuses it |

See [Lot prices](../features/lot-prices.md#differences-from-ledger).

### Lot dates {#lot-dates}

| ledger                                  | ledgerlib                                 |
| --------------------------------------- | ----------------------------------------- |
| Accepts a lot date such as `[2024-1-1]` | Needs the same form as a transaction date |

See [Lot prices](../features/lot-prices.md#differences-from-ledger).

### A plain lot price beside a fixated cost {#plain-lot-price-beside-a-fixated-cost}

| ledger                      | ledgerlib           |
| --------------------------- | ------------------- |
| Makes the lot price fixated | Refuses the posting |

See [Lot prices](../features/lot-prices.md#differences-from-ledger).

### A fixated lot beside other units {#fixated-lots-merged}

| ledger                                                                                                                         | ledgerlib        |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| Without valuation, sometimes shows a fixated lot on a line apart from the other units of its commodity and sometimes merges it | Always merges it |

See [Lot prices](../features/lot-prices.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

## Prices {#prices}

### `P` lines {#price-lines}

| On a `P` line                   | ledger     | ledgerlib                    |
| ------------------------------- | ---------- | ---------------------------- |
| Trailing text after the price   | Accepts it | Refuses it as a syntax error |
| A quoted commodity              | Accepts it | Refuses it as a syntax error |
| A `;` inside the commodity word | Accepts it | Refuses it as a syntax error |
| A one-digit hour                | Accepts it | Refuses it as a syntax error |

See [Prices](../features/prices.md#differences-from-ledger) and [Journal syntax](../guide/journal-syntax.md#differences-from-ledger).

### Where prices are kept {#price-journals}

**In short:** ledgerlib has no price file. Prices come from journals, and a journal names the journals of its set that hold them.

| ledger                                                                               | ledgerlib                                                                                                                                                                                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reads a price file named with `--price-db`, and refuses one that holds a transaction | Has no `--price-db`: a journal names price journals of its set with a `#ledgerlib option prices from` line, which ledger reads as a comment, and only their `P` lines are used as prices |

See [Prices](../features/prices.md#differences-from-ledger) and [Plugin options](../extensions/plugin-options.md#differences-from-ledger).

## Accounts and tags {#accounts-and-tags}

### Very deep accounts {#deep-account-chains}

| ledger                                              | ledgerlib         |
| --------------------------------------------------- | ----------------- |
| Crashes on account chains about 1,000 segments deep | Handles any depth |

See [Accounts](../features/accounts.md#differences-from-ledger).

### Undeclared accounts {#undeclared-accounts}

**In short:** ledgerlib has no `--strict` or `--pedantic`. A rule you turn on reports each undeclared account once.

| ledger                                                                                                                    | ledgerlib                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Warns about a posting to an undeclared account under `--strict`, at every such posting, and refuses it under `--pedantic` | Has neither option: the `accounts/undeclared-account` rule, off unless you turn it on, reports each account once, at its first posting |

See [Accounts](../features/accounts.md#differences-from-ledger) and [Rule severities](../extensions/rule-severities.md#differences-from-ledger).

### Undeclared tags {#undeclared-tags}

**In short:** ledgerlib has no `--strict` or `--pedantic`. A rule you turn on reports each undeclared tag once. Under ledger's strict checking, ledgerlib's own tags need a declaration too.

| ledger                                                                                                                                                              | ledgerlib                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Warns about every use of a tag no `tag` line declares under `--strict`, and refuses each such transaction under `--pedantic`; the declaration matches by exact case | Accepts the `tag` line and has neither option: the `tags/undeclared-tag` rule, off unless you turn it on, reports each tag once, at its first undeclared use |

ledger's check includes ledgerlib's own tags, such as `link` on a posting.

See [Rule severities](../extensions/rule-severities.md#differences-from-ledger), [Journal references](../extensions/journal-references.md#differences-from-ledger), [Dated instruments](../extensions/instruments.md#differences-from-ledger) and [uuid](../commands/uuid.md#differences-from-ledger).

### `check` and `assert` lines {#check-and-assert-lines}

**In short:** ledger runs the `check` and `assert` lines under a `tag` or `account` declaration. ledgerlib does not run them, so it takes ledger's severity for a false line, whether the line is true or false.

| Line     | ledger                               | ledgerlib                                              |
| -------- | ------------------------------------ | ------------------------------------------------------ |
| `check`  | A false `check` warns                | Warns about each `check` line, true or false           |
| `assert` | A false `assert` refuses the journal | Refuses each `assert` line, true or false, as an error |

See [Accounts](../features/accounts.md#differences-from-ledger) and [uuid](../commands/uuid.md#differences-from-ledger).

### Two transactions with one uuid {#repeated-uuids}

**In short:** ledgerlib reports every repeated uuid as an error, so balances never differ from ledger's without you being told.

| The two transactions' postings | ledger                       | ledgerlib                                 |
| ------------------------------ | ---------------------------- | ----------------------------------------- |
| Differ                         | Refuses the file             | Reports `uuid/duplicate-uuid` as an error |
| Are the same                   | Keeps one and counts it once | Reports `uuid/duplicate-uuid` as an error |

See [uuid](../commands/uuid.md#differences-from-ledger).

### Other ways of writing a uuid {#uuid-tag-forms}

| Written                                        | ledger                        | ledgerlib                                                               |
| ---------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------- |
| Two `uuid` lines on one transaction            | Keeps the last                | Reports an error and gives that transaction no uuid                     |
| A `uuid::` value that is not one quoted string | Works it out as an expression | Reports the unread value as an error and gives that transaction no uuid |
| A uuid on a posting                            | Reads it as an ordinary tag   | Ignores it with a warning                                               |

See [uuid](../commands/uuid.md#differences-from-ledger).

## Account and payee patterns {#patterns}

### Pattern syntax and case {#pattern-syntax}

|        | ledger                                  | ledgerlib                                                                                                  |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Case   | Folds case for ASCII letters only       | Folds case for all letters                                                                                 |
| Syntax | Reads its own regular expression syntax | Reads JavaScript regular expression syntax; syntax JavaScript does not share with ledger is not translated |

See [register](../commands/register.md#differences-from-ledger).

### Patterns that are slow to match {#slow-patterns}

| ledger                                          | ledgerlib                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Stops and reports that a pattern is too complex | Keeps matching, so a pattern built to be slow can run for seconds or longer on a long account name |

See [register](../commands/register.md#differences-from-ledger).

### Query words {#query-language}

| ledger                                                         | ledgerlib                                                                                             |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Reads words such as `payee`, `or`, `not` and `expr` as a query | Reads account patterns, `@PATTERN` payee patterns, one `and` and pattern groups, and refuses the rest |

See [Filters and sorting](../features/filters.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger), [balance](../commands/balance.md#differences-from-ledger), [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger) and [Subscriptions and recurring bills](../use-cases/subscriptions.md#differences-from-ledger).

### Symbols inside a pattern {#symbols-inside-a-pattern}

**In short:** the symbols `@ ! = % # /` inside a pattern are refused, because ledger reads each as the start of another query term. **What to do:** write `.` for the symbol.

| ledger                                                                                                                                               | ledgerlib           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Starts another query term at `@ ! = % # /`, even escaped and inside a word: `Food@Rail` is Food or paid to Rail, and `Food=x` drops every later word | Refuses the pattern |

In an account pattern ledgerlib reads the `:@:` marker of a resolved posting as part of the name.

See [Filters and sorting](../features/filters.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### Account and payee patterns together {#payee-and-account-patterns-together}

**What to do:** write `Food and @Rail`, which selects postings matching both.

| ledger                                                                                                                                                     | ledgerlib                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 3.4.1 reads `Food @Rail` as either one matching, although its manual describes narrowing to the payee, and its `and` joins only the two patterns beside it | Refuses account and payee patterns side by side, and several patterns on one side of `and` without brackets |

See [Filters and sorting](../features/filters.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### Brackets {#brackets}

| ledger                                                                                                                                | ledgerlib                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Reads brackets anywhere: nested, without `and`, and around `and` itself, and drops every word after a closing bracket with no partner | Reads one pair around one side of `and`, as in `\(Food Travel\) and @Grocer`, and refuses the rest |

See [Filters and sorting](../features/filters.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### `|` in a pattern {#vertical-bar}

| ledger                                                                                                                                   | ledgerlib                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Reads `\|` as or between query terms, binding more loosely than `and`; the term after it is an account pattern unless it starts with `@` | Reads it so in account patterns alone or in brackets, and refuses it in a payee pattern and beside `and` outside brackets |

See [Filters and sorting](../features/filters.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### A pattern that is only spaces {#blank-patterns}

| ledger                                       | ledgerlib                      |
| -------------------------------------------- | ------------------------------ |
| Ignores it: `balance ' '` reports everything | Refuses it as an empty pattern |

See [Filters and sorting](../features/filters.md#differences-from-ledger).

## Report options {#report-options}

### `--depth 0` {#depth-zero}

| ledger                                             | ledgerlib                            |
| -------------------------------------------------- | ------------------------------------ |
| Prints nothing for `--depth 0` or a negative depth | Refuses them; the depth is 1 or more |

See [Filters and sorting](../features/filters.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### `--flat` with `--depth` {#flat-with-depth}

| ledger                                                                                                                                                                | ledgerlib                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Hides every account deeper than the depth and lists the others that postings name, so `--flat --depth 1` prints nothing when every posting is two or more levels deep | Refuses the pair; use one of `--flat` or `--depth` |

ledger folds deeper accounts into their ancestor in the tree, but not in the flat list, where an account at the depth with no postings of its own is not listed and the amounts below it are lost from the lines.

See [Filters and sorting](../features/filters.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### A parent with postings outside the report {#parent-own-line}

**In short:** in the balance and budget trees, ledger prints a parent on a line of its own above its one shown child when the parent has postings of its own anywhere in the journal, outside the period or the account patterns, or inside them netting to zero, or, in the budget report, when a periodic transaction of its own has a begin, before or after the period. ledgerlib decides from what the report shows: a parent with nothing of its own there and one shown child prints joined to it, `Parent:Child`. The amounts are the same in both; ledgerlib's rows have one row fewer, and the child's depth is one less. A posting to a sibling, or a budget of the parent's own with only an end, before the period, does not make ledger print the parent's line.

| ledger                                                                                                                                                                             | ledgerlib                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `bal -p 2024-09 Expenses`, with a posting to `Expenses:Food:Dining` in April and one to `Expenses:Food:Dining:Cafe` in September, prints `Dining` and `Cafe` on lines of their own | Prints `Dining:Cafe` on one line, with the same amount  |
| `budget -p 2024-09` with `~ monthly to 2024-09-01` for `Expenses:Food:Dining` and a posting to it in April, prints `Dining` on a zero line of its own above `Cafe`                 | Prints `Dining:Cafe` on one line, with the same amounts |

See [balance](../commands/balance.md#differences-from-ledger) and [budget](../commands/budget.md#differences-from-ledger).

### The layout of `print` {#print-layout}

**In short:** ledgerlib's `print` prints each transaction as written, or in the style the journal declares. ledger's `print` rewrites each one in a layout of its own.

| ledger                                                                                                                                                                | ledgerlib                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print` writes each transaction in a layout of its own, with dates as `YYYY/MM/DD`, and leaves out an amount it can work out; `print --raw` keeps the text as written | `print` keeps each transaction's text as written, or changes only the blanks the formatter style the journal declares covers; `--raw` keeps it as written either way |
| In a journal with CRLF line endings, `print --raw` keeps each line's CRLF and puts a bare LF blank line between transactions                                          | Puts the journal's own CRLF blank line between transactions, so the output has one line ending throughout                                                            |
| A line of only spaces or tabs after a transaction stays in that transaction's text in `print --raw`                                                                   | Leaves it out, as it does every blank line between transactions                                                                                                      |

ledger reads either output as the same transactions. Both select the same transactions unless a posting has a date or a payee of its own: see [A posting's own date or payee](#posting-date-and-payee).

See [print](../commands/print.md#differences-from-ledger), [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger) and [Shared expenses with flatmates](../use-cases/shared-expenses.md#differences-from-ledger).

### An interval on `print` {#print-interval}

| ledger                                                                                                         | ledgerlib                                                        |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `print -M`, or an interval word in `-p`, prints one summary transaction per period instead of the transactions | Refuses it: `print` reads `-b`, `-e` and `-p` as a span of dates |

See [print](../commands/print.md#differences-from-ledger).

### A posting's own date or payee {#posting-date-and-payee}

**In short:** ledger gives a posting a date of its own from a date in brackets in its comment, such as `; [2024-02-01]`, and a payee of its own from a `Payee:` tag, and selects by them. ledgerlib reads both as comments, and selects by the transaction's date and payee only. **What to do:** write the posting in a transaction of its own, with the date and payee it should be selected by.

| ledger                                                                                                                                                                          | ledgerlib                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `print` and `register` select a posting by its own date as well as the transaction's: `print -b 2024-02-01` prints a 2024-01-15 transaction with a posting dated `[2024-02-01]` | Selects by the transaction's date only, so `print -b 2024-02-01` and `register -b 2024-02-01` leave it out |
| `print @Market` and `register @Market` select a transaction with a posting tagged `; Payee: Market`                                                                             | Selects by the transaction's payee only, so they leave it out                                              |

See [print](../commands/print.md#differences-from-ledger) and [register](../commands/register.md#differences-from-ledger).

### `--flat` on `register` {#flat-on-register}

| ledger                                             | ledgerlib                                 |
| -------------------------------------------------- | ----------------------------------------- |
| `reg --flat` prints the same as `reg`, ignoring it | Refuses it: only `balance` takes `--flat` |

See [register](../commands/register.md#differences-from-ledger).

### Sort keys {#sort-keys}

**In short:** ledgerlib sorts by a short list of named keys. ledger sorts by any expression.

| ledger                                                           | ledgerlib                                                                                                                                             |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Takes any value expression after `--sort`, such as `abs(amount)` | Takes the keys `date`, `amount`, `payee` and `account` in `register` (`amount` and `account` with an interval) and `total` and `account` in `balance` |

ledgerlib refuses:

- other keys;
- a key given twice;
- `register -S total`, which would order by the running total it adds up;
- `balance -S amount`, which does not order by the total shown.

See [Filters and sorting](../features/filters.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

### Sorting totals in several commodities {#sorting-totals-in-several-commodities}

**In short:** when totals hold several commodities, the two tools can order the same accounts differently.

| ledger                                                                                                                                                                                                                      | ledgerlib                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Orders balance totals in several commodities by a rule that was not determined and is not monotone: on one journal `bal -S total` lists `Assets`, at 100 EUR and 100 USD, before `Equity:Opening`, at -100 EUR and -100 USD | Compares commodity first, then quantity, and lists `Equity:Opening` first there |

See [Filters and sorting](../features/filters.md#differences-from-ledger).

### Register dates {#register-dates}

| ledger                                                     | ledgerlib                  |
| ---------------------------------------------------------- | -------------------------- |
| Prints dates as `%y-%b-%d` by default, such as `24-Jan-05` | Always prints `YYYY-MM-DD` |

See [Split dinner with friends](../use-cases/dinner-with-friends.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger), [Everyday ledger](../use-cases/everyday-ledger.md#differences-from-ledger), [Monthly budget with envelopes](../use-cases/monthly-budget.md#differences-from-ledger), [Subscriptions and recurring bills](../use-cases/subscriptions.md#differences-from-ledger), [Shared expenses with flatmates](../use-cases/shared-expenses.md#differences-from-ledger), [Travel in other currencies](../use-cases/travel-currencies.md#differences-from-ledger), [A mortgage and its repayments](../use-cases/mortgage.md#differences-from-ledger) and [Investments and lots](../use-cases/investments.md#differences-from-ledger).

### Repeated or backward dates {#repeated-or-backward-dates}

| Given                         | ledger          | ledgerlib  |
| ----------------------------- | --------------- | ---------- |
| `--begin` or `--end` twice    | Keeps the later | Refuses it |
| An end on or before the begin | Accepts it      | Refuses it |

See [Periods](../features/periods.md#differences-from-ledger).

## Periods and intervals {#periods}

### Relative dates {#relative-dates}

**What to do:** write dates in full.

| ledger                                                                                                       | ledgerlib                                                        |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Reads `last month`, `this year`, `today`, `N days ago`, month names and dates without a year against `--now` | Refuses them, naming the word, so no period depends on the clock |

See [Periods](../features/periods.md#differences-from-ledger) and [register](../commands/register.md#differences-from-ledger).

### Date forms in a period {#period-date-forms}

| ledger                     | ledgerlib                                                   |
| -------------------------- | ----------------------------------------------------------- |
| Reads many forms of a date | Reads `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY-MM` and `YYYY` only |

See [Periods](../features/periods.md#differences-from-ledger).

### Odd intervals {#odd-intervals}

| ledger                                                                                                                   | ledgerlib    |
| ------------------------------------------------------------------------------------------------------------------------ | ------------ |
| Reads `biweekly`, `bimonthly` and `every N` intervals, aligned by the first posting in ways its manual does not document | Refuses them |

See [Periods](../features/periods.md#differences-from-ledger).

### An interval given twice {#interval-given-twice}

| ledger              | ledgerlib  |
| ------------------- | ---------- |
| Keeps the later one | Refuses it |

See [Periods](../features/periods.md#differences-from-ledger).

### A loose date beside an interval {#loose-dates-beside-an-interval}

**In short:** with an interval, a begin or an end must fall on the first day of a unit.

| ledger                                                                                           | ledgerlib                                                                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Labels the first interval from the start of its unit but reads postings only from the begin date | Refuses a begin or end that is not the first day of a day, week (Sunday), month, quarter or year |

See [Periods](../features/periods.md#differences-from-ledger).

### An interval on `balance` {#interval-on-balance}

| ledger                        | ledgerlib                                     |
| ----------------------------- | --------------------------------------------- |
| `bal -M` ignores the interval | Refuses it: only `register` takes an interval |

See [Periods](../features/periods.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

## Valuation {#valuation}

### Revalued and adjustment rows {#revalued-and-adjustment-rows}

| Row            | ledger adds it to a register under valuation                                 | ledgerlib                                        |
| -------------- | ---------------------------------------------------------------------------- | ------------------------------------------------ |
| `<Revalued>`   | At each price date and at `--now`                                            | Prints none of them, with or without an interval |
| `<Adjustment>` | When rounding disagrees or a running total's value changes between intervals | Prints none of them, with or without an interval |

See [Valuation](../features/valuation.md#differences-from-ledger), [register](../commands/register.md#differences-from-ledger), [Periods](../features/periods.md#differences-from-ledger) and [Travel in other currencies](../use-cases/travel-currencies.md#differences-from-ledger).

### Exchange to one commodity {#exchange-to-one-commodity}

| ledger                                                             | ledgerlib                |
| ------------------------------------------------------------------ | ------------------------ |
| `-X` takes a comma list of commodities, or `COMMODITY1:COMMODITY2` | `-X` takes one commodity |

See [Valuation](../features/valuation.md#differences-from-ledger), [balance](../commands/balance.md#differences-from-ledger) and [Travel in other currencies](../use-cases/travel-currencies.md#differences-from-ledger).

### `VALUE` metadata {#value-metadata}

**In short:** ledgerlib values by prices only, so it refuses a tag that sets a value by hand. **What to do:** remove the tag.

| ledger                                                                                                                                                                                            | ledgerlib                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Under `-V` or `-X`, values a posting tagged `; VALUE:: AMOUNT`, or every posting of a transaction tagged so, at that amount per unit, so `10 ACME` tagged `; VALUE:: 300 USD` shows as `3000 USD` | Refuses a `VALUE` tag that has a value, on a posting or a transaction, as `tags/valuation-tag`, an error |

The usual way to value a commodity is a `P` line, which applies to every holding of it, so it may not reproduce a value set for one posting.

See [Valuation](../features/valuation.md#differences-from-ledger).

### `value` lines under a declaration {#value-lines}

**In short:** ledgerlib values by prices only, so it refuses a `value` line under a declaration.

| `value` line under | ledger, under `-V` or `-X`, in place of prices | ledgerlib refuses it as an error |
| ------------------ | ---------------------------------------------- | -------------------------------- |
| A `commodity`      | Values the commodity by it                     | `commodities/commodity-value`    |
| An `account`       | Values whatever is posted to the account by it | `accounts/account-value`         |

The usual way to value a commodity is a `P` line, which applies to every holding of it, so it may not reproduce a value set for one account.

See [Valuation](../features/valuation.md#differences-from-ledger), [Accounts](../features/accounts.md#differences-from-ledger) and [Commodities and amounts](../features/commodities.md#differences-from-ledger).

### A default commodity {#default-commodity}

| ledger                                                                                                                                                                                                                | ledgerlib                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Reads a `default` line under a `commodity` declaration as marking the default commodity, and then leaves some commodities unconverted under `-V`: `10 ACME` stays `10 ACME` beside a price that values it at `USD200` | Does not apply the line, so it refuses it as `commodities/commodity-default`, an error |

See [Commodities and amounts](../features/commodities.md#differences-from-ledger) and [Valuation](../features/valuation.md#differences-from-ledger).

## Include lines {#include-lines}

### Paths outside the journal's folders {#include-outside-the-folders}

| ledger                                                                                                           | ledgerlib                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Reads an include line with an absolute path, a path starting with `~`, or a `..` that climbs out of every folder | Reads parts only from inside the folders it was given, and refuses such a line as `include/not-allowed` |

See [Include lines](../features/include.md#differences-from-ledger).

### Include lines that loop {#include-cycle}

| ledger                                    | ledgerlib                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Crashes when two files include each other | Reports `include/cycle` at the include line that closes the loop and reads the rest of the journal |

A journal named through a link from another folder whose parts lead back to the file itself is refused too, which ledger may read.

See [Include lines](../features/include.md#differences-from-ledger).

### `!include` and `@include` {#include-other-spellings}

**What to do:** write `include`.

| ledger                                       | ledgerlib                                     |
| -------------------------------------------- | --------------------------------------------- |
| Reads `!include` and `@include` as `include` | Refuses them as `core/include-other-spelling` |

See [Include lines](../features/include.md#differences-from-ledger).

### Matching file names {#include-matching-names}

**In short:** ledgerlib matches a file name exactly, apart from the wildcards `*`, `?` and `[...]`. ledger reads the last name of every include path as a loose pattern.

| In the last name of an include path         | ledger                                                                                         | ledgerlib                            |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------ |
| Letters and `.`                             | Matches letters in any case and `.` as any character, so `include A.journal` reads `a.journal` | Matches names exactly, case included |
| Wildcards and operators                     | Reads regular expression operators such as `(a\|b)`                                            | Reads `*`, `?` and `[...]` only      |
| A file whose name holds a control character | Reads it                                                                                       | Refuses the match                    |

ledgerlib refuses, naming the files, an include line ledger would read as other files, a path with regular expression operators or a set ledger reads unlike its characters, and a match whose name holds a control character.

See [Include lines](../features/include.md#differences-from-ledger).

### Linked files and folders {#include-links}

**In short:** where a link makes the part to read depend on how its address is spelled, ledgerlib refuses the include line.

| ledger                                                                                     | ledgerlib                         |
| ------------------------------------------------------------------------------------------ | --------------------------------- |
| Reads a linked part's include lines from the link's folder                                 | Refuses it as `include/ambiguous` |
| Follows a `..` after a linked folder on the disk                                           | Refuses it as `include/ambiguous` |
| Reads the file of a part reached through a link again when that part's wildcard matches it | Refuses it as `include/ambiguous` |

See [Include lines](../features/include.md#differences-from-ledger).

### A byte order mark at a part's start {#include-byte-order-mark}

**What to do:** save the part without a byte order mark.

| ledger                                                                                                                         | ledgerlib                                                    |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Reads a part that starts with a byte order mark as other text: it fails on the line after the mark, or ignores the mark's line | Reports the mark as unexpected text at the part's first line |

See [Include lines](../features/include.md#differences-from-ledger).

### A part read twice {#include-repeated}

| ledger                                                              | ledgerlib                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Reads a part as many times as include lines name it, without a word | Reads it as many times too, and warns at the include line that reads it again |

See [Include lines](../features/include.md#differences-from-ledger).

### Limits on parts {#include-limits}

| ledger                                    | ledgerlib                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Has no limit on the parts a journal reads | Reads at most 1,000 parts for one journal, counting each part read again, and nests at most 32 include lines deep |

The line that would pass either limit is `include/limit`.

See [Include lines](../features/include.md#differences-from-ledger).

### A journal given as text {#include-journal-given-as-text}

**What to do:** name the journal by its address.

| ledger                                                                                 | ledgerlib                                                                                                                                             |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Follows an include line in a journal read from standard input, from the working folder | Refuses an include line in a journal given as text, such as an MCP request's `source`, as `include/not-allowed`: it has no address to read parts from |

See [Include lines](../features/include.md#differences-from-ledger).

## Writes {#writes}

### A directive that changes the entries after it {#write-after-later-entry-directives}

**In short:** some ledger directives change how every entry after them reads. ledgerlib reads none of them, so a write it checked could read otherwise in ledger, and the MCP server's writing tools refuse to write below one, or anywhere in a journal that holds a `commodity` `alias` or `value`. **What to do:** remove the directive, or write the entry above it.

| ledger                                                                                                            | ledgerlib                                                                              |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Reads a transaction below one of these directives under another account, tag, cost, commodity, valuation or payee | Refuses the write as `journal/unwritable`, even when the config turns their errors off |

::: details Which directives

Counted when they come before the place written:

- `alias`, `C` and `value`;
- an open `apply account`, `apply tag`, `apply fixed` or `apply rate`;
- a `payee` with an `alias` or `uuid` line;
- an `account` with an `alias`, `payee` or `value` line;
- a `commodity` with an `alias` or `value` line;
- an `account` or `tag` with an `assert` line, true or false, which ledger refuses the journal over when it fails.

Counted wherever they come:

- a `commodity` `alias`: after a transaction in the aliased commodity, ledger refuses the journal;
- a `commodity` `value`: it sets the valuation `-V` shows wherever it comes.

:::

See [MCP server](../commands/mcp-server.md#differences-from-ledger).

## Known gaps {#known-gaps}

Each of these agrees with ledger on every case checked, but ledger's rule was not determined, so a case not checked may differ.

### Shortening a long account in a register row {#account-cut-in-a-register-row}

| ledger                                                                                                                               | ledgerlib                       |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| Shortens an account of three or more segments to fit its column, splitting the cut between segments in a way that was not determined | Cuts the earliest segment first |

See [register](../commands/register.md#differences-from-ledger).

### Choosing between chains of prices {#choice-between-price-chains}

| ledger                                         | ledgerlib                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Chooses by a rule its manual does not document | Uses the newest price, then the chain whose oldest price is newest, then the shorter chain |

Equally ranked chains may differ from ledger.

See [Valuation](../features/valuation.md#differences-from-ledger) and [balance](../commands/balance.md#differences-from-ledger).

## Not implemented {#not-implemented}

ledger offers these and ledgerlib does not, yet. Nothing in a journal depends on them, so a journal still reads the same in both.

| Feature                                     | ledger                                                                     | ledgerlib                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `register --empty`                          | Shows rows with a zero amount.                                             | Keeps them hidden.                                                        |
| `--start-of-week`, `--align-intervals`      | Move where intervals start.                                                | Weeks start on Sunday, intervals on their unit.                           |
| `--download`                                | Fetches quotes.                                                            | Prices come from your journals.                                           |
| `--historical`                              | Changes how `-V` values amounts.                                           | Not read.                                                                 |
| `accounts` command                          | Lists the accounts.                                                        | Use `balance` to see the tree.                                            |
| `convert` command                           | Prints transactions from a bank's CSV file.                                | Write each transaction, or add it through the MCP server's writing tools. |
| `print -S`, `--head`, `--tail`, `--cleared` | Sorts the transactions, or prints the first, the last or the cleared ones. | Refuses them with a message.                                              |

## Refused by both {#refused-by-both}

ledger refuses these mistakes too, so they are not differences. ledgerlib reports each in its own words, at the line where ledger reports it, and reads the entries around it as ledger does.

- A transaction whose postings do not balance.
- A date that does not exist, such as `2024-13-45`, in a transaction, a `P` line or a lot date.
- An amount that is not a number, such as `ten dollars`.
- An indented line with no entry above it, or under a `P` line.
- A `P` line with nothing after the `P`, with no commodity or no price, with a word joined to the `P`, with a time without seconds or an hour out of range, or with a price expression such as `($20.00 * 2)`.
- A cost with no price, an `@@` with no total, a negative total cost, a fixated cost with no price, or two costs on one posting.
- A line starting with `-`, which ledger reads as a command-line option.
- Under `--decimal-comma`, a full stop before the decimals or a comma between groups, as in `12.50 EUR` or `1,000.00 EUR`, in an amount or a `format` line.
- An include line naming a part that is not there, a wildcard that matches nothing, or a folder. ledgerlib reports a folder as `include/not-allowed`, where ledger says the file was not found.
- An empty lot price `{}` or `{=}`, two lot prices on one amount, or a lot price or lot note with no closing bracket.
