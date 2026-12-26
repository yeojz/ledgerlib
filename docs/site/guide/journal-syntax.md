# Journal syntax

Write journals in the subset of ledger's syntax that ledgerlib reads; anything it refuses is named by a diagnostic code. Check a file with [`format`](../commands/format.md), which parses it and prints it back unchanged, or lists what it refuses.

Provided by the journal reader; no plugin is involved.

## Grammar at a glance

::: details Full journal: `grammar.journal`

```ledgerlib-journal grammar.journal

```

:::

```sh
ledgerlib format grammar.journal
```

The output is the journal itself.

## Features

### Transactions and postings

| Part              | Accepted                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| Date              | `YYYY-MM-DD` or `YYYY/MM/DD`                                                                                          |
| Status            | Optional `*` (cleared) or `!` (pending)                                                                               |
| Code              | Optional `(code)`                                                                                                     |
| Payee             | The rest of the line                                                                                                  |
| Comments          | `;` at entry level or after a posting; a `;` line under a transaction is a note on it                                 |
| Metadata          | `; key: value` on a transaction or posting; the key holds no whitespace and may hold colons inside, not at either end |
| Postings          | Indented account, then an optional amount; one posting may leave its amount out                                       |
| Directives        | `account`, `commodity`, `tag` and `P`                                                                                 |
| Blank lines, CRLF | Blank lines separate entries; LF and CRLF endings are kept as written                                                 |

See [Transactions](../features/transactions.md) and [Balancing](../features/balancing.md).

### Amounts

An amount is a number with an optional commodity before or after it: `$20.00`, `-20.00 EUR`, `1,000.50`. A journal that writes `1.000,50` puts `--decimal-comma` on a line of its own at its top. See [Commodities and amounts](../features/commodities.md).

### Prices

A `P` line gives the price of one unit of a commodity from a date on. The time is optional and written `HH:MM:SS`; a `;` note may end the line; nothing else may follow the price.

```text
P 2024-02-02 09:30:00 ACME $21.00 ; closing quote
```

See [Prices](../features/prices.md).

### Periodic transactions

A line starting with `~` and a period, such as `~ monthly`, is a periodic transaction: postings as in a transaction, read by the [budget](../commands/budget.md) report and left out of every other report. The period is the rest of the line; a note goes on the line below.

```text
~ monthly
    Expenses:Food  400.00 SGD
    Assets:Bank:Checking
```

See [Periodic transactions](../features/periodic-transactions.md).

### Costs and lot details

Write them after a posting amount: the `{}`, `[]` and `()` details at most once each, in any order, then an optional `@` or `@@` cost.

| Written    | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| `@ PRICE`  | The cost of one unit                                                                         |
| `@@ PRICE` | The cost of all the units                                                                    |
| `@ =PRICE` | A fixated cost                                                                               |
| `{PRICE}`  | The lot price, per unit                                                                      |
| `{=PRICE}` | A fixated lot price, held under every valuation except `-X` into the posting's own commodity |
| `[DATE]`   | The lot's date                                                                               |
| `(NOTE)`   | A note on the lot                                                                            |

A price needs a commodity other than the amount's, and so does the amount. The one valuation that ignores a fixated price is `-X` into the posting's own commodity: `10 ACME {=USD 20.00}` under `-X ACME` reports `10 ACME`. See [Costs](../features/costs.md), [Lot prices](../features/lot-prices.md) and [Valuation](../features/valuation.md).

### Comment blocks and frontmatter

A `comment` line starts a block that runs to `end comment`; ledger ignores what is inside. The journal's [frontmatter](../extensions/frontmatter.md) is a few comment lines at its top that start with `#ledgerlib`, each holding one setting:

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error
```

### Account tags

A `; key: value` line under an `account` directive is an ordinary tag to ledger, so a journal using these stays readable by it. ledgerlib gives the tags in the table below meaning.

```text
account Assets:Shared:Household
    ; journal: household
```

| Tag          | Effect                                                                 | Page                                                      |
| ------------ | ---------------------------------------------------------------------- | --------------------------------------------------------- |
| `journal`    | The account stands for another journal, as does each sub-account       | [Journal references](../extensions/journal-references.md) |
| `booking`    | How sales close lots: `fifo`, `lifo` or `strict`                       | [Lot booking](../extensions/booking.md)                   |
| `instrument` | The account is a deposit, bill or bond, with its terms in further tags | [Dated instruments](../extensions/instruments.md)         |

### Transaction uuid

A `; UUID: <value>` line under a transaction's date line names that transaction. ledger reads the key in any casing and compares the value exactly, so any text works, and it refuses or drops a transaction that repeats a uuid; ledgerlib reports a repeat as an error. A typed `; uuid:: "<value>"` with its value in quotes is the same uuid. A typed `uuid` with any other value, or with no value, is an error, since ledger works it out as an expression or may refuse it where ledgerlib does not. The [`uuid`](../commands/uuid.md) command adds a random one to every transaction that has none. A `tag UUID` line above the first transaction declares the tag for ledger's `--strict` and `--pedantic`, which match the declaration by exact case.

```text
tag UUID

2024-01-01 * Opening balance
    ; UUID: 3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening
```

### Tag declarations

A `tag` line declares a tag name. ledger reads a declaration only under its `--strict` and `--pedantic` options, which report every tag on a transaction or posting that no `tag` line above it declares in the same case. ledgerlib keeps the line, and the `tags/undeclared-tag` rule, off by default, reports what those options would: turn it on in the [frontmatter](../extensions/frontmatter.md) as `"warning"` or `"error"`. Each tag is reported once, at its first undeclared use, in any of its forms, `:Trip:` and `Trip::` included. A name written twice in different cases on one transaction, or on one posting, is checked in its first spelling only, as ledger keeps only that one; only the letters A to Z count as one name across cases.

Indented `check` and `assert` lines under a `tag` or `account` line hold a condition that ledger tests: a false `check` warns and a false `assert` refuses the journal. ledgerlib does not test them, so it warns about each `check` line and refuses each `assert` line, as ledger would for a false one. Here the second transaction writes `trip` in another case, and `Receipt` is never declared.

```text
tag Trip
    check value =~ /^(market|beach)$/

2024-03-02 Grocery store
    ; trip: beach
    Expenses:Food    15.00 USD  ; Receipt: 1001
    Assets:Bank:Checking
```

::: details Full journal: `tags.journal`

```ledgerlib-journal tags.journal

```

:::

```ledgerlib-run balance-tags warns
ledgerlib balance tags.journal
```

## Troubleshooting

Each refusal prints on stderr and exits with status 1. `format` runs the parser alone, so it reports the `syntax` codes; the reports also report the others.

| Syntax                                                                                                                                                                          | Code                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Virtual posting, an account in parentheses or brackets                                                                                                                          | [`syntax/unsupported`](../reference/diagnostics.md#syntax)                                                                                                                                                                                       |
| Quoted commodity, groups before a decimal comma, such as `1.000,00 EUR`, with no `--decimal-comma` line, value expression, balance assertion, an automated `=` transaction line | [`syntax/unexpected-text`](../reference/diagnostics.md#syntax)                                                                                                                                                                                   |
| Decimal comma, such as `1,5 EUR`, with no `--decimal-comma` line                                                                                                                | [`syntax/invalid-amount`](../reference/diagnostics.md#syntax)                                                                                                                                                                                    |
| Secondary date, or a date out of range                                                                                                                                          | [`syntax/invalid-date`](../reference/diagnostics.md#syntax)                                                                                                                                                                                      |
| Quoted commodity, bad time or trailing text on a `P` line                                                                                                                       | [`syntax/invalid-commodity`](../reference/diagnostics.md#syntax), [`syntax/invalid-time`](../reference/diagnostics.md#syntax), [`syntax/unexpected-text`](../reference/diagnostics.md#syntax)                                                    |
| Indented line under a `P` line, or with nothing above it                                                                                                                        | [`syntax/indented-price-line`](../reference/diagnostics.md#syntax), [`syntax/orphan-line`](../reference/diagnostics.md#syntax)                                                                                                                   |
| `end comment` with no open block                                                                                                                                                | [`syntax/unmatched-comment-block-end`](../reference/diagnostics.md#syntax)                                                                                                                                                                       |
| Refused cost and lot forms                                                                                                                                                      | [`syntax/unsupported`](../reference/diagnostics.md#syntax) and others                                                                                                                                                                            |
| `P` line pricing a commodity in itself                                                                                                                                          | [`prices/self-price`](../reference/diagnostics.md#prices)                                                                                                                                                                                        |
| Directive other than `account`, `commodity`, `tag` and `P`                                                                                                                      | [`core/unclaimed-directive`](../reference/diagnostics.md#core)                                                                                                                                                                                   |
| A `#ledgerlib` line ledgerlib cannot read                                                                                                                                       | [`core/frontmatter-invalid-line`](../reference/diagnostics.md#core), [`core/frontmatter-invalid-value`](../reference/diagnostics.md#core)                                                                                                        |
| A transaction that does not add up                                                                                                                                              | [`balancing/unbalanced`](../reference/diagnostics.md#balancing)                                                                                                                                                                                  |
| `check` or `assert` under `tag` or `account`                                                                                                                                    | [`tags/unrun-check`](../reference/diagnostics.md#tags), [`tags/unrun-assert`](../reference/diagnostics.md#tags), [`accounts/unrun-check`](../reference/diagnostics.md#accounts), [`accounts/unrun-assert`](../reference/diagnostics.md#accounts) |
| A tag with no `tag` line above it in the same case, when the rule is on                                                                                                         | [`tags/undeclared-tag`](../reference/diagnostics.md#tags)                                                                                                                                                                                        |

## Differences from ledger

| Case                                                                                                                      | ledger                                                                                                                | ledgerlib                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [Dates](../reference/compatibility.md#dates)                                                                              | Laxer about the separator and the width of month and day                                                              | `YYYY-MM-DD` or `YYYY/MM/DD`, two-digit month and day, years 1400 to 9999                                                            |
| [Unclosed `comment` block](../reference/compatibility.md#unclosed-comment-block)                                          | Runs to the end of the file                                                                                           | The same, plus a warning                                                                                                             |
| [`P` line](../reference/compatibility.md#price-lines)                                                                     | Accepts trailing text, a quoted commodity and a one-digit hour                                                        | Syntax errors                                                                                                                        |
| [Virtual costs](../reference/compatibility.md#virtual-costs)                                                              | Accepts `(@)` and `(@@)`                                                                                              | Refused; see [Costs](../features/costs.md)                                                                                           |
| [Double-brace lot prices and lot value expressions](../reference/compatibility.md#total-lot-prices-and-value-expressions) | Accepts both                                                                                                          | Refused; see [Lot prices](../features/lot-prices.md)                                                                                 |
| [Lot details after the cost](../reference/compatibility.md#lot-details-after-the-cost)                                    | Accepts them                                                                                                          | Refused; see [Lot prices](../features/lot-prices.md)                                                                                 |
| [A cost or lot price with no commodity](../reference/compatibility.md#price-without-a-commodity)                          | Accepts it                                                                                                            | Refused; see [Costs](../features/costs.md) and [Lot prices](../features/lot-prices.md)                                               |
| [Virtual postings](../reference/compatibility.md#virtual-postings)                                                        | Accepts parentheses or brackets, and `*` or `!` before a posting's account                                            | Refused                                                                                                                              |
| [Unknown directives](../reference/compatibility.md#unknown-directives)                                                    | `print` ignores a keyword line it does not know                                                                       | `format` prints it back; the reports refuse it. Read several files with [Journal sets](../extensions/journal-sets.md)                |
| [Other metadata forms](../reference/compatibility.md#other-metadata-forms)                                                | `:tag:` tags (only the comment's first colon group counts), `Key::` typed metadata and an empty `; Key:` have meaning | The `tags` plugin reads them as tags; only `uuid` gives them meaning, and only a quoted typed value is read                          |
| [Quoted commodities](../reference/compatibility.md#quoted-commodities)                                                    | Accepts them                                                                                                          | Refused; see [Commodities and amounts](../features/commodities.md)                                                                   |
| [Decimal commas](../reference/compatibility.md#european-numbers)                                                          | Guesses them with no `--decimal-comma` line                                                                           | Refused unless the journal holds a `--decimal-comma` line; see [Commodities and amounts](../features/commodities.md#a-decimal-comma) |
| [Where `--decimal-comma` goes](../reference/compatibility.md#decimal-comma-line)                                          | Reads the option line anywhere, from there on, into every later file                                                  | Reads it only at the top of the journal's root file, before any amount and include line                                              |
| [Balance assertions](../reference/compatibility.md#balance-assertions)                                                    | Checks an amount written after `=` on a posting, and fills a posting that has only `= AMOUNT`                         | Refused                                                                                                                              |
| [Automated transactions](../reference/compatibility.md#automated-transactions)                                            | Adds the postings of a transaction opening with `=` to each later transaction that matches                            | Refuses the `=` line as `syntax/unexpected-text`                                                                                     |

The full list is on [Compatibility](../reference/compatibility.md).
