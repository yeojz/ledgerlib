# accounts

Reads the `account` directive and builds the tree of accounts from the colons in their names. A basic feature.

|               |                                                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                                                             |
| Needs         | Nothing                                                                                                                                                                                   |
| Feature pages | [Accounts](../features/accounts.md), [Valuation](../features/valuation.md)                                                                                                                |
| Commands      | [balance](../commands/balance.md), [register](../commands/register.md), [lots](../commands/lots.md) and [instruments](../commands/instruments.md), through the plugins that need the tree |

## Reads

The `account` directives with their tags, and the account of every posting. The first declaration of an account is the one kept, wherever it sits in the journal, so its tags apply to every posting. An undeclared account still has its place in the tree. For `accounts/undeclared-account`, a declaration counts only for the postings below it, and a periodic transaction's postings count as uses, though their accounts take no place in the tree. Indented `check` and `assert` lines under a declaration are not run. Ledger runs them against every posting to the account, warning when a `check` is false and refusing the journal when an `assert` is false, so ledgerlib warns about each `check` line and refuses each `assert` line as an error. Indented `alias` and `payee` lines are refused as errors, because ledger moves postings by them and ledgerlib does not. An indented `value` line is refused as an error too, because ledger values what is posted to the account by it, in place of prices, and ledgerlib does not.

## Provides

Each account's parent, children and declaration with its tags.

## Options

None.

## Rules

| Code                                                                    | Default | Floor   |
| ----------------------------------------------------------------------- | ------- | ------- |
| [`accounts/missing-account-name`](../reference/diagnostics.md#accounts) | error   | none    |
| [`accounts/account-alias`](../reference/diagnostics.md#accounts)        | error   | error   |
| [`accounts/account-payee`](../reference/diagnostics.md#accounts)        | error   | error   |
| [`accounts/account-value`](../reference/diagnostics.md#accounts)        | error   | warning |
| [`accounts/unrun-check`](../reference/diagnostics.md#accounts)          | warning | none    |
| [`accounts/unrun-assert`](../reference/diagnostics.md#accounts)         | error   | none    |
| [`accounts/undeclared-account`](../reference/diagnostics.md#accounts)   | off     | none    |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one.
