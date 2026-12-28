# Getting started

Write your first journal and run a report to see how much you spent.

## 1. Install ledgerlib

With Node.js 24.3 or later, run this in your terminal:

```sh
npm install --global @ledgerlib/cli
```

To try it without installing it, put `npx` in front of each command on this page, as in `npx ledgerlib --help`.

## 2. Write your first journal

Open a plain-text editor and save the following as `personal.journal`.

```ledgerlib-journal personal.journal

```

Each transaction starts with a date and a description. The indented lines are called _postings_. They say which accounts changed, and the amounts in each transaction add up to zero. At the grocery store, 50 USD goes to groceries and 50 USD leaves checking.

## 3. See what you spent

In your terminal, open the folder where you saved the journal and run:

```ledgerlib-run spending
ledgerlib balance personal.journal "^Expenses"
```

You spent **75.00 USD**, with 50.00 USD on groceries and 25.00 USD on transport. The report only counts accounts starting with `Expenses`, so the money you started with stays out of the total.

Try adding a purchase of your own, then run the same command to see the total change. For more ideas, pick a [use case](../use-cases/index.md).

## Troubleshooting

- **ledgerlib can't find the journal.** Run the command in the folder where you saved `personal.journal` and check that your editor kept the file name as written.
- **The transaction doesn't balance.** Check that the money leaving one account matches the money going into the other.

::: details See an example of an unbalanced transaction

In this journal, groceries cost 50 USD but only 45 USD leaves checking.

```ledgerlib-journal unbalanced.journal

```

```ledgerlib-run balance-unbalanced exits-1
ledgerlib balance unbalanced.journal
```

Change `-45.00 USD` to `-50.00 USD` and run the report again.

:::
