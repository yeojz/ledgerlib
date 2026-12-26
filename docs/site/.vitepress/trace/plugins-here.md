# What each plugin did with home.journal

The landing page's trace shows one sentence per plugin, read from this table, about the journal beside it, `home.journal`. The docs build refuses a plugin that ran without a sentence here, a sentence for a plugin that did not run, and an empty sentence. The tests beside this file check each sentence against the run, so change them together with the journal.

| Plugin               | What it did with this journal                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `commodities`        | This journal has no `commodity` line, so each commodity is shown the way its amounts are written.                                      |
| `accounts`           | Read the one `account` line, which declares `Assets:Bank:Checking`, and built the tree of accounts the balance adds up.                |
| `balancing`          | Filled in the amount you left out of the Example Grocer transaction, -45.00 SGD, and found both transactions in balance.               |
| `budget`             | This journal has no line starting with `~`, so there was no budget to check.                                                           |
| `journal-references` | This journal was read on its own and no account has a `journal` tag, so there were no postings between journals to match.              |
| `tags`               | Read the `UUID` tag in the Example Grocer transaction's comment. The journal has no `tag` line.                                        |
| `prices`             | Read the one `P` line, the price of ACME on 2024-01-31, which `balance -V` uses to value the 5 ACME in Assets:Brokerage at 100.00 SGD. |
| `uuid`               | Found a uuid on the Example Grocer transaction and none on the Example Broker one; `ledgerlib uuid` would add it.                      |
| `balance`            | Answered the `balance` report: four accounts and a grand total.                                                                        |
| `register`           | Answered the `register` report: one row for each of the four postings, with a running total.                                           |
| `lots`               | Opened one lot, 5 ACME bought at 20.00 SGD. Nothing was sold, so there is no realised gain.                                            |
| `instruments`        | No account here is tagged as a deposit, bill or bond, so its report lists no placement.                                                |
| `format`             | The journal declares no formatter style, so `ledgerlib format` prints it as it is written.                                             |
| `print`              | Answered the `print` report: both transactions, each printed as it is written, with no `account` or `P` line.                          |
