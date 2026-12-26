# Rule severities

Make a check stricter for one journal: turn it on as a warning, or make it an error that stops the report.

Provided by the journal reader; no plugin is involved.

## Features

### The rule line

Every message ends with a rule code such as `balancing/unbalanced`. In [frontmatter](frontmatter.md), a line `#ledgerlib rule <code> <severity>` sets a code to `off`, `warning` or `error`, written without quotes. An error stops the report and exits with status 1; a warning prints and the report runs. Each rule has a default, listed on its plugin page and in [Diagnostics](../reference/diagnostics.md).

```text
#ledgerlib rule journal-references/unknown-journal error
```

### Tighten only

A journal may make a rule stricter, in the order `off`, `warning`, `error`, never looser. The person running the journals sets the base severities under `rules` in the [config file](../reference/configuration.md), or in the [config of a program](../reference/composing-plugins.md) that embeds ledgerlib. Without one, the defaults apply.

### Turning on a rule

[`accounts/undeclared-account`](../plugins/accounts.md) is off by default. Here it is an error, and one account is misspelled.

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error

2024-03-02 Grocery store
    Expenses:Grocries    15.00 USD
    Assets:Bank:Checking
```

::: details Full journal: `strict.journal`

```text
#ledgerlib plugin uses accounts
#ledgerlib rule accounts/undeclared-account error

account Assets:Bank:Checking
account Expenses:Groceries

2024-03-01 Grocery store
    Expenses:Groceries    20.00 USD
    Assets:Bank:Checking

2024-03-02 Grocery store
    Expenses:Grocries    15.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance strict.journal
```

```text
strict.journal:12:1: error: The account "Expenses:Grocries" is used but never declared. Add "account Expenses:Grocries" above its first use, or check the account name for a typo. [accounts/undeclared-account]
```

### A rule's floor

Some rules stand between ledgerlib and a journal ledger reads otherwise. Each has a floor, the lowest severity the config may set, declared by the plugin or the core that owns it. Floored at `error`, ledgerlib would otherwise read the postings themselves differently from ledger: their amounts, commodities, accounts or parts. Floored at `warning`, the postings read the same, and only a value or a budget ledgerlib cannot compute as ledger does would differ, so the rule can be made a warning but never turned off. A config line below a rule's floor refuses the config file; a journal's own rule line cannot go below the config in any case.

| Rule                                                                          | Floor     | Why                                                                                      |
| ----------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------- |
| [`commodities/invalid-format`](../reference/diagnostics.md#commodities)       | `error`   | A full-stop journal's `format 1.000,00 EUR` makes ledger read `1.500 EUR` as 1500.       |
| [`commodities/commodity-alias`](../reference/diagnostics.md#commodities)      | `error`   | Ledger reads `10 EURO` under `alias EURO` as `10 EUR`.                                   |
| [`accounts/account-alias`](../reference/diagnostics.md#accounts)              | `error`   | Ledger posts to the account an `alias` line names.                                       |
| [`accounts/account-payee`](../reference/diagnostics.md#accounts)              | `error`   | Ledger posts a `payee` line's payee to that account.                                     |
| [`balancing/elided-against-lot-price`](../reference/diagnostics.md#balancing) | `error`   | Ledger fills the posting with the lot's commodity.                                       |
| [`core/unclaimed-directive`](../reference/diagnostics.md#core)                | `error`   | Ledger applies a directive such as `D` or `alias` to the entries after it.               |
| [`core/include-other-spelling`](../reference/diagnostics.md#core)             | `error`   | Ledger reads the part `!include` names.                                                  |
| [`include/not-allowed`](../reference/diagnostics.md#include)                  | `error`   | Ledger reads a part outside the journal's folder.                                        |
| [`include/ambiguous`](../reference/diagnostics.md#include)                    | `error`   | Ledger reads another file, matching `.` as any character or a name in another case.      |
| [`include/limit`](../reference/diagnostics.md#include)                        | `error`   | Ledger reads the parts past the limit.                                                   |
| [`balancing/implied-cost`](../reference/diagnostics.md#balancing)             | `error`   | Ledger reads a transaction off in two commodities as a purchase at the price they imply. |
| [`uuid/duplicate-uuid`](../reference/diagnostics.md#uuid)                     | `error`   | Ledger reads two equal transactions of one uuid as one.                                  |
| [`uuid/unread-uuid-tag`](../reference/diagnostics.md#uuid)                    | `error`   | Ledger works out a typed uuid tag, and may read it as another transaction's uuid.        |
| [`commodities/commodity-default`](../reference/diagnostics.md#commodities)    | `warning` | Ledger's `-V` values the commodity otherwise.                                            |
| [`commodities/commodity-value`](../reference/diagnostics.md#commodities)      | `warning` | Ledger's `-V` uses the `value` line in place of prices.                                  |
| [`accounts/account-value`](../reference/diagnostics.md#accounts)              | `warning` | Ledger's `-V` uses the account's `value` line.                                           |
| [`tags/valuation-tag`](../reference/diagnostics.md#tags)                      | `warning` | Ledger's `-V` uses the `VALUE` tag in place of prices.                                   |
| [`budget/unsupported-period`](../reference/diagnostics.md#budget)             | `warning` | Ledger budgets the period, and ledgerlib does not.                                       |
| [`core/number-format-from-default`](../reference/diagnostics.md#core)         | `warning` | Ledger reading the file alone reads it with a full stop.                                 |
| [`core/number-format-flag-not-applied`](../reference/diagnostics.md#core)     | `warning` | `ledger --decimal-comma` reads the journal with a decimal comma.                         |

### Core and syntax rules

The core's codes are on [Diagnostics](../reference/diagnostics.md#core); `core/unclaimed-directive` is set like a plugin rule, though never below its floor of `error`, but the `core/frontmatter-*` codes describe the ledgerlib lines themselves, so a journal cannot change them. Codes starting `syntax/` are fixed: errors, except `syntax/unclosed-comment-block`, a warning ([Diagnostics](../reference/diagnostics.md#syntax)). Codes starting `include/` are about [Include lines](../features/include.md) and are set like a plugin rule, though `include` is not a plugin; turning one off, where it has no floor, hides the message, and the part is still not read ([Diagnostics](../reference/diagnostics.md#include)).

## Troubleshooting

| Message                                                                                                                                         | What to do                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [`core/frontmatter-invalid-value`](../reference/diagnostics.md#core), "must be ..."                                                             | Write `error`, `warning` or `off`, without quotes.                                                                                   |
| [`core/frontmatter-unknown-rule`](../reference/diagnostics.md#core), "no loaded plugin declares it"                                             | Check the code's spelling, or load the plugin that declares it.                                                                      |
| [`core/frontmatter-unknown-rule`](../reference/diagnostics.md#core), "cannot set the severity of the diagnostics about its own ledgerlib lines" | Remove the rule line; only the config can set it.                                                                                    |
| [`core/frontmatter-loosened-rule`](../reference/diagnostics.md#core)                                                                            | Remove the rule line; the stricter severity stays.                                                                                   |
| [`core/unclaimed-directive`](../reference/diagnostics.md#core)                                                                                  | Check the directive's spelling, or remove it.                                                                                        |
| `The rule "..." cannot be set to "...", below its floor "..."`, in the config file                                                              | Set the rule to its floor or above in the [config file](../reference/configuration.md#changing-rule-severities), or remove the line. |

The loosened warning is easy to misread: the stricter severity stays, and the original error still prints.

```text
#ledgerlib rule balancing/unbalanced off
```

::: details Full journal: `loose.journal`

```text
#ledgerlib rule balancing/unbalanced off

2024-03-01 Grocery store
    Expenses:Groceries    20.00 USD
    Assets:Bank:Checking    -19.00 USD
```

:::

```sh
ledgerlib balance loose.journal
```

```text
loose.journal:1:1: warning: This journal sets the rule "balancing/unbalanced" to "off", which is looser than the "error" the config sets, so "error" stays. Remove the line, or ask whoever chooses the config to relax the rule. [core/frontmatter-loosened-rule]
loose.journal:3:1: error: The postings do not add up to zero; they are off by 1.00 USD. Change an amount, or leave one posting without an amount so it takes up the difference. [balancing/unbalanced]
```

## Differences from ledger

| Case                                                                                                 | ledger                                                                                                      | ledgerlib                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [Reporting an account that was never declared](../reference/compatibility.md#undeclared-accounts)    | `--strict` makes it a warning and `--pedantic` an error.                                                    | Has neither option. A journal sets `accounts/undeclared-account` to `"warning"` (like `--strict`) or `"error"` (like `--pedantic`).             |
| [Reporting a tag that was not declared above its use](../reference/compatibility.md#undeclared-tags) | `--strict` warns on every transaction and posting that uses it; `--pedantic` refuses each such transaction. | Has neither option. A journal sets `tags/undeclared-tag` to `"warning"` or `"error"`, which reports each tag once, at its first undeclared use. |
