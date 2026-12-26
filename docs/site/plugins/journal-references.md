# journal-references

Matches a posting written in one journal with its other side in another, through the `journal` tag on an account. A ledgerlib extension.

|               |                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                            |
| Needs         | [`accounts`](accounts.md), [`balancing`](balancing.md)                                                   |
| Feature pages | [Journal references](../extensions/journal-references.md), [Journal sets](../extensions/journal-sets.md) |
| Commands      | [balance](../commands/balance.md) and [register](../commands/register.md), through the report plugins    |

## Reads

The `journal`, `remote` and `aggregates` tags on `account` directives and the `link` tag on postings, with the filled-in amounts to match by date and amount. A `remote` tag names the account of the other journal that the postings pair with, so the other journal need not point back. An `aggregates` tag, with a `journal` line for each journal, names the account those journals keep, whose balances and the account's own must add up to zero.

## Provides

For each journal posting, the matching posting in the other journal; and for a posting another journal's `remote` tag pairs with, that journal's posting.

## Options

| Option           | Value                         | Default | Set in      |
| ---------------- | ----------------------------- | ------- | ----------- |
| `allow-unpaired` | A list of the run's journals. | `[]`    | Config only |

`allow-unpaired` turns off `unpaired-journal-posting` for the journals it names, so a journal that records only some of what other journals pair with it does not warn about the rest: `#ledgerlib option journal-references allow-unpaired ["household"]`. A journal may not loosen its own rules, so only the [config file](../reference/configuration.md) sets it; a journal's option line for it is refused as `core/frontmatter-config-only-option` and allows nothing. Each journal's other warnings stay.

## Rules

| Code                                                                                              | Default |
| ------------------------------------------------------------------------------------------------- | ------- |
| [`journal-references/invalid-journal-name`](../reference/diagnostics.md#journal-references)       | warning |
| [`journal-references/journal-name-case`](../reference/diagnostics.md#journal-references)          | warning |
| [`journal-references/unknown-journal`](../reference/diagnostics.md#journal-references)            | warning |
| [`journal-references/self-reference`](../reference/diagnostics.md#journal-references)             | warning |
| [`journal-references/shadowed-journal-tag`](../reference/diagnostics.md#journal-references)       | warning |
| [`journal-references/remote-without-journal`](../reference/diagnostics.md#journal-references)     | warning |
| [`journal-references/missing-remote-account`](../reference/diagnostics.md#journal-references)     | warning |
| [`journal-references/claimed-twice`](../reference/diagnostics.md#journal-references)              | warning |
| [`journal-references/remote-mismatch`](../reference/diagnostics.md#journal-references)            | warning |
| [`journal-references/aggregate-unbalanced`](../reference/diagnostics.md#journal-references)       | warning |
| [`journal-references/repeated-journal-tag`](../reference/diagnostics.md#journal-references)       | warning |
| [`journal-references/remote-on-aggregate`](../reference/diagnostics.md#journal-references)        | warning |
| [`journal-references/invalid-option`](../reference/diagnostics.md#journal-references)             | error   |
| [`journal-references/unknown-allowed-journal`](../reference/diagnostics.md#journal-references)    | error   |
| [`journal-references/unpairable-journal-posting`](../reference/diagnostics.md#journal-references) | warning |
| [`journal-references/ambiguous-journal-posting`](../reference/diagnostics.md#journal-references)  | warning |
| [`journal-references/unpaired-journal-posting`](../reference/diagnostics.md#journal-references)   | warning |
| [`journal-references/reserved-account-segment`](../reference/diagnostics.md#journal-references)   | warning |
