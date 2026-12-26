# Transactions

Write a transaction as a dated header line followed by indented postings and notes.

Provided by the journal reader; no plugin is involved.

## Features

### The header

A header holds a date, then optionally a status, a code and a payee.

| Part   | Written                                    | Meaning                             |
| ------ | ------------------------------------------ | ----------------------------------- |
| Date   | `2024-01-02` or `2024/01/02`               | When it happened                    |
| Status | `*` (cleared) or `!` (pending), or nothing | How far along it is                 |
| Code   | `(101)`                                    | A reference such as a cheque number |
| Payee  | The rest of the line                       | Who was paid, or who paid you       |

The payee may be empty, and a header may stand alone with no postings.

### Postings

A posting is one indented line with an account and, usually, an amount. Accounts and payees end at a hard separator: two spaces, a tab, or a space and a tab. Write at least two spaces between account and amount. See [Accounts](accounts.md) and [Commodities and amounts](commodities.md).

### Notes and metadata

A `;` after the payee, following two spaces or a tab, or on a line directly under the header notes the transaction; after a single space it stays part of the payee. A `;` after a posting, or on the lines below it, notes that posting. Metadata is `; key: value` inside a note; the key has no spaces, does not start or end with a colon, and may hold colons inside (`a:b: c` is the key `a:b`); the value is not empty. Spaces here mean ASCII whitespace: a no-break space is neither a separator nor trimmed.

```text
2024-01-02 * (101) Employer  ; paid in two currencies
    ; period: january
    Assets:Bank:Checking     1,000.00 USD  ; note: main pay
    Income:Salary           -1,000.00 USD
```

::: details Full journal: `header.journal`

```text
2024-01-02 * (101) Employer  ; paid in two currencies
    ; period: january
    Assets:Bank:Checking     1,000.00 USD  ; note: main pay
    Assets:Bank:Travel         200.00 EUR
    Income:Salary           -1,000.00 USD
    Income:Bonus              -200.00 EUR

2024-01-05 ! Grocery store
    Expenses:Groceries          20.00 USD
    Assets:Bank:Checking       -20.00 USD

2024-01-06 Closed day
```

:::

```sh
ledgerlib register header.journal
```

```text
2024-01-02 Employer             Assets:Bank:Checking   1,000.00 USD 1,000.00 USD
                                Assets:Bank:Travel       200.00 EUR   200.00 EUR
                                                                    1,000.00 USD
                                Income:Salary          -1,000.00 USD   200.00 EUR
                                Income:Bonus            -200.00 EUR            0
2024-01-05 Grocery store        Expenses:Groceries        20.00 USD    20.00 USD
                                Assets:Bank:Checking     -20.00 USD            0
```

The register prints neither status, code, notes nor metadata, and lists nothing for the header-only transaction. ledgerlib keeps them all.

## Troubleshooting

| Message                                                     | What to do                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`syntax/invalid-date`](../reference/diagnostics.md#syntax) | Write a real date as `YYYY-MM-DD` or `YYYY/MM/DD`; `2024-02-30` does not exist. |
| No message; an amount shows up inside the account name      | Put two spaces or a tab between the account and the amount.                     |

A single space does not end an account name, so this posting has no amount of its own.

Full journal: `onespace.journal`

```text
2024-01-05 Grocery store
    Expenses:Groceries 20.00 USD
    Assets:Bank:Checking   -20.00 USD
```

```sh
ledgerlib balance onespace.journal
```

```text
          -20.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries 20.00 USD
--------------------
                   0
```

## Differences from ledger

| Case                                                                                                                        | ledger                                                                                       | ledgerlib                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [Dates](../reference/compatibility.md#dates)                                                                                | Laxer about the separator and the width of the month and day.                                | One separator throughout, a two-digit month and day, and a year from 1400 to 9999; anything else is `syntax/invalid-date`. |
| [Metadata written `:tag:`, `Key::`, or with an empty value](../reference/compatibility.md#other-metadata-forms)             | Reads them as tags; an empty value sets the tag; works out a `Key::` value as an expression. | Keeps them as ordinary comments; the `tags` plugin reads a `Key::` value only when it is one quoted string.                |
| [A posting account in parentheses or brackets, or starting with `*` or `!`](../reference/compatibility.md#virtual-postings) | Reads it as a virtual posting, or as the posting's own status.                               | Refuses it as `syntax/unsupported`.                                                                                        |
