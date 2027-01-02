# print

Print the transactions of a journal back as journal text, all of them or those that account patterns, payee patterns or dates select.

| Plugin                               | Role                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| [`print`](../plugins/print.md)       | Provides the `print` report: selects the transactions and prints them.                 |
| [`accounts`](../plugins/accounts.md) | Names each posting's account, which account patterns are matched against.              |
| [`format`](../plugins/format.md)     | Reads the formatter style the journal declares, in which each transaction is laid out. |
| [`uuid`](../plugins/uuid.md)         | Reads each transaction's uuid for the rows; without it the uuid is `null`.             |

## Usage

```sh
ledgerlib print <file> [pattern...]
ledgerlib print -j name=path [-j name=path...] [pattern...]
```

`print` prints the transactions of the journal it is given, or of the first journal of a set, in the order the file has them, one blank line apart. A part an include line reads has its transactions printed where the include line is. Only transactions are printed: no `account` or `commodity` declaration, periodic transaction, comment, `P` line, include line or `#ledgerlib` line. The result is a journal ledger reads as those transactions.

### Print every transaction

Full journal: `books.journal`, which reads a part, `2024/march.journal`, through an include line.

```text
; Household books
account Assets:Bank:Checking
account Expenses:Food
account Expenses:Travel
account Equity:Opening

2024-01-01 Opening balance
    Assets:Bank:Checking   SGD 1,000.00
    Equity:Opening

2024-02-03 * Grocer
    ; Weekly shop
    Expenses:Food     SGD 45.50
    Assets:Bank:Checking

P 2024-02-10 USD SGD 1.35

include 2024/march.journal
```

`2024/march.journal`:

```text
2024-03-04 Hotel
    Expenses:Travel      USD 120.00 @ SGD 1.35
    Assets:Bank:Checking

2024-03-18 Grocer
    Expenses:Food  SGD 30.00
    Assets:Bank:Checking
```

```sh
ledgerlib print books.journal
```

```text
2024-01-01 Opening balance
    Assets:Bank:Checking   SGD 1,000.00
    Equity:Opening

2024-02-03 * Grocer
    ; Weekly shop
    Expenses:Food     SGD 45.50
    Assets:Bank:Checking

2024-03-04 Hotel
    Expenses:Travel      USD 120.00 @ SGD 1.35
    Assets:Bank:Checking

2024-03-18 Grocer
    Expenses:Food  SGD 30.00
    Assets:Bank:Checking
```

The journal declares no formatter style, so each transaction is printed exactly as written, blanks included. A transaction whose amounts are all zero, or that has no postings, is left out, as ledger leaves it out.

### Select transactions

An account pattern selects every transaction with a posting to a matching account, and prints the whole transaction, every posting included:

```sh
ledgerlib print books.journal Food
```

```text
2024-02-03 * Grocer
    ; Weekly shop
    Expenses:Food     SGD 45.50
    Assets:Bank:Checking

2024-03-18 Grocer
    Expenses:Food  SGD 30.00
    Assets:Bank:Checking
```

A pattern written `@PATTERN` matches the payee, and `and` joins account patterns to payee patterns:

```sh
ledgerlib print books.journal Travel and @Hotel
```

```text
2024-03-04 Hotel
    Expenses:Travel      USD 120.00 @ SGD 1.35
    Assets:Bank:Checking
```

`-b`, `-e` and `-p` keep the transactions dated in a period, the end date left out:

```sh
ledgerlib print -p 2024-03 books.journal
```

```text
2024-03-04 Hotel
    Expenses:Travel      USD 120.00 @ SGD 1.35
    Assets:Bank:Checking

2024-03-18 Grocer
    Expenses:Food  SGD 30.00
    Assets:Bank:Checking
```

Patterns are matched against each account as it is written. A journal posting to another journal of a set is printed and matched under its own account, never under the `Local:@:Remote` name that `balance` and `register` show.

### Print in the journal's style

Full journal: `styled.journal`, which declares a formatter style at its top.

```text
#ledgerlib option format indent 4
#ledgerlib option format amount-column 44

2024-02-03   *  Grocer
  ; Weekly shop
  Expenses:Food     SGD 45.50
  Assets:Bank:Checking

2024-03-04 Hotel
      Expenses:Travel  USD 120.00 @ SGD 1.35
      Assets:Bank:Checking
```

```sh
ledgerlib print styled.journal
```

```text
2024-02-03 * Grocer
    ; Weekly shop
    Expenses:Food                  SGD 45.50
    Assets:Bank:Checking

2024-03-04 Hotel
    Expenses:Travel               USD 120.00 @ SGD 1.35
    Assets:Bank:Checking
```

Each transaction is laid out as [format](format.md) lays it out: only blanks change. `--raw` prints the transactions as written instead:

```sh
ledgerlib print --raw styled.journal
```

```text
2024-02-03   *  Grocer
  ; Weekly shop
  Expenses:Food     SGD 45.50
  Assets:Bank:Checking

2024-03-04 Hotel
      Expenses:Travel  USD 120.00 @ SGD 1.35
      Assets:Bank:Checking
```

### What the printed transactions leave out

The printed text is a journal of its own, and ledger reads it without the lines `print` leaves out:

- `account`, `commodity` and `tag` declarations. Under ledger's `--strict` or `--pedantic`, an account, commodity or tag that only a declaration named is reported. Add the declarations above the printed transactions if you check them that way.
- `commodity` declarations with a `format` line, so ledger may show an amount with other decimal places.
- `P` lines and price journals, so valuation of the printed transactions has no prices.
- Periodic transactions, the lines starting with `~`, so a budget report of the printed text has no budget.
- The transactions that patterns or dates leave out. A check that counts on one of them, such as a balance assertion, would no longer hold. ledgerlib refuses balance assertions in a journal, so a journal it prints has none, but one you add to the printed text sees only the transactions printed.

### Read the rows

With `--json` the reply carries `rows` beside `output`: one row of kind `printed-transaction` for each transaction printed, with its uuid and its fields as the [transactions](transactions.md#read-the-rows) listing gives them, each amount exactly as written. A printed row does not say where the transaction is in the file: the transactions listing does, for the uuid the row names.

```sh
ledgerlib print --json -b 2024-03-10 books.journal
```

```text
{
  "ok": true,
  "command": "print",
  "output": "2024-03-18 Grocer\n    Expenses:Food  SGD 30.00\n    Assets:Bank:Checking\n",
  "rows": [
    {
      "kind": "printed-transaction",
      "uuid": null,
      "date": "2024-03-18",
      "payee": "Grocer",
      "postings": [
        {
          "account": "Expenses:Food",
          "amount": {
            "commodity": "SGD",
            "quantity": "30.00"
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
      "version": "9ac0d5f935412596e24bd703aa77d44c",
      "parts": [
        {
          "address": "2024/march.journal",
          "version": "18a84d25b8b036a3489320c07a5bbf72"
        }
      ]
    }
  ]
}
```

## Options

`print` takes `-j`, `--json`, `--config` and `-h`, see [Commands](index.md), and these:

| Option                  | Effect                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `-b DATE`, `--begin`    | Print the transactions dated on or after DATE, written `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. |
| `-e DATE`, `--end`      | Print the transactions dated before DATE, written the same way.                           |
| `-p PERIOD`, `--period` | Print the transactions of a span of dates, such as `2024-03`. It takes no interval.       |
| `--raw`                 | Print each transaction as written, even when the journal declares a formatter style.      |
| `--`                    | Everything after it is a pattern, even if it starts with `-`.                             |

It refuses the intervals, `--depth`, `-S`, `--flat`, `-V`, `-X`, `-B` and `--now`, each with a message. Sorting, `--head`, `--tail` and `--cleared` are not offered yet.

## Troubleshooting

| Message                                                                                                                                                                                        | What to do                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `Missing the journal file to print.`                                                                                                                                                           | Give the journal's file, as in `ledgerlib print books.journal`, or `-j name=path`.               |
| `The print report has no intervals: ledger then prints one summary transaction per period instead of the transactions as written. Use the register with the interval to see totals by period.` | Remove `-D`, `-W`, `-M`, `--quarterly` or `-Y`, or the interval word in `-p`.                    |
| `The print report prints transactions in journal order and does not sort them, so it does not take -S or --sort. Remove it.`                                                                   | Remove `-S`.                                                                                     |
| `The print report prints whole transactions, so it does not take --depth. Remove it.`                                                                                                          | Remove `--depth`.                                                                                |
| `print prints amounts as written, so it does not take -V, -X, -B or --now. Remove them.`                                                                                                       | Remove those options; use `balance` or `register` to see amounts at market value or at cost.     |
| `print does not take --flat, which only balance and budget read. Remove it.`                                                                                                                   | Remove `--flat`.                                                                                 |
| `Unknown option "--head". To match an account that starts with "-", put -- before the pattern.`                                                                                                | `print` has no `--head`, `--tail` or `--cleared` yet; remove the option.                         |
| `No loaded plugin provides the "print" report. ...`                                                                                                                                            | The config file turns off the `print` plugin. Remove its `#ledgerlib plugin disable print` line. |
| An error diagnostic, such as [`balancing/unbalanced`](../reference/diagnostics.md#balancing), and nothing printed                                                                              | Fix each error on stderr; `print` waits until the journal has none.                              |
| ledger reports an account, commodity or tag as undeclared in the printed text                                                                                                                  | `print` leaves the declarations out; add them above the printed transactions.                    |

## Differences from ledger

| Case                                                                                         | ledger                                                                                  | ledgerlib                                                                          |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Layout of a printed transaction](../reference/compatibility.md#print-layout)                | Writes each transaction in a layout of its own and leaves out an amount it can work out | Prints each transaction as written, or in the formatter style the journal declares |
| [Blank lines in a CRLF journal](../reference/compatibility.md#print-layout)                  | Separates the transactions with an LF blank line                                        | Separates them with the journal's own CRLF blank line                              |
| [A line of only blanks after a transaction](../reference/compatibility.md#print-layout)      | Keeps it in the transaction's text with `--raw`                                         | Leaves it out                                                                      |
| [A posting's own date or payee](../reference/compatibility.md#posting-date-and-payee)        | Selects a transaction by a posting's own date in brackets or `Payee:` tag as well       | Selects by the transaction's date and payee only                                   |
| [An interval on `print`](../reference/compatibility.md#print-interval)                       | Prints one summary transaction per period                                               | Refuses it                                                                         |
| [`print -S`, `--head`, `--tail`, `--cleared`](../reference/compatibility.md#not-implemented) | Sorts, or prints the first, last or cleared transactions                                | Refuses them                                                                       |
