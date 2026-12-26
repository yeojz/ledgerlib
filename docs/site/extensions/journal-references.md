# Journal references

Let an account stand for another journal, such as a shared household account, so a posting between two journals shows on both sides.

Provided by [`accounts`](../plugins/accounts.md), [`balancing`](../plugins/balancing.md), [`journal-references`](../plugins/journal-references.md), [`balance`](../plugins/balance.md) and [`register`](../plugins/register.md).

## Features

### Declaring a journal reference

A `journal` tag on an `account` directive names the journal on the other side. Sub-accounts inherit it, and the nearest declaration up the tree wins. A posting to the account or a sub-account is a journal posting. Each journal names the other.

```text
account Assets:Shared:Household
    ; journal: household

2024-01-05 Contribution to household
    Assets:Shared:Household    200.00 USD
    Assets:Bank:Checking
```

```text
account Equity:Contributions:Personal
    ; journal: personal
```

::: details Full journal: `personal.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
    ; journal: household

2024-01-01 Opening balance
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-05 Contribution to household
    Assets:Shared:Household    200.00 USD
    Assets:Bank:Checking

2024-01-20 Groceries
    Expenses:Groceries    50.00 USD
    Assets:Bank:Checking
```

:::

::: details Full journal: `household.journal`

```text
account Assets:Pool:Cash
account Equity:Contributions:Personal
    ; journal: personal

2024-01-05 Contribution from personal
    Assets:Pool:Cash    200.00 USD
    Equity:Contributions:Personal    -200.00 USD
```

:::

Load both with `personal` first, so it is the [focus journal](journal-sets.md):

```sh
ledgerlib balance -j personal=personal.journal -j household=household.journal
```

```text
          950.00 USD  Assets
          750.00 USD    Bank:Checking
          200.00 USD    Shared:Household:@:Equity:Contributions:Personal
       -1,000.00 USD  Equity:Opening
           50.00 USD  Expenses:Groceries
--------------------
                   0
```

Loaded alone, a journal posting acts as an ordinary posting and warns that the other journal is not loaded.

### How postings are paired

A journal posting pairs with a posting in the other journal when all three hold.

| Test      | Meaning                                                                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date      | The two transactions have the same date.                                                                                                                                                        |
| Amount    | The amounts are equal and opposite, in the same commodity.                                                                                                                                      |
| Reference | The journal posting is made to an account that points at the other journal, and the other posting points back, or, when the reference names a `remote` account, is to that account or below it. |

Exactly one posting must fit, and it must fit no other posting. A left-out amount counts once [`balancing`](../plugins/balancing.md) has filled it in.

### The resolved display

A resolved posting shows as `<posting account>:@:<remote account>`, with the other journal's name left out, since the reference names it; a posting that pairs through another journal's `remote` line, and so has no reference of its own, shows that journal's name first, as below. In the balance report it is a child of the local account; the register shortens a long one but keeps the marker and the end. Nobody writes `@:` in a journal; the `@` segment is reserved.

`--depth N` cuts the resolved name the same way in both reports, counting the `@` marker as one segment. A cut at or above the marker leaves the local account, which takes the amount; a deeper one keeps that many segments of the remote account, and remote accounts that cut to the same name add up. `Assets:Shared:Household` has three segments, so depth 3 and 4 show it alone and depth 5 adds one segment of the remote account:

```sh
ledgerlib balance --depth 5 -j personal=personal.journal -j household=household.journal
```

```text
          950.00 USD  Assets
          750.00 USD    Bank:Checking
          200.00 USD    Shared:Household:@:Equity
       -1,000.00 USD  Equity:Opening
           50.00 USD  Expenses:Groceries
--------------------
                   0
```

```sh
ledgerlib register --depth 5 -j personal=personal.journal -j household=household.journal Shared
```

```text
2024-01-05 Contribution to ho.. As:Sh:Househo:@:Equity   200.00 USD   200.00 USD
```

### Linking postings

When two journal postings share a date and amount, give a posting and its counterpart the same `link` tag. A linked posting pairs only with the same link and the opposite amount, even on a different day.

```text
2024-02-01 Top-up
    Assets:Shared:Household    100.00 USD
        ; link: top-up-first
    Assets:Bank:Checking
```

::: details Full journal: `personal-linked.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
    ; journal: household

2024-02-01 Top-up
    Assets:Shared:Household    100.00 USD
        ; link: top-up-first
    Assets:Bank:Checking

2024-02-01 Top-up
    Assets:Shared:Household    100.00 USD
        ; link: top-up-second
    Assets:Bank:Checking
```

:::

::: details Full journal: `household-linked.journal`

```text
account Assets:Pool:Cash
account Equity:Contributions:Personal
    ; journal: personal

2024-02-01 Top-up received
    Assets:Pool:Cash    100.00 USD
    Equity:Contributions:Personal    -100.00 USD
        ; link: top-up-first

2024-02-01 Top-up received
    Assets:Pool:Cash    100.00 USD
    Equity:Contributions:Personal    -100.00 USD
        ; link: top-up-second
```

:::

```sh
ledgerlib balance -j personal=personal-linked.journal -j household=household-linked.journal
```

```text
                   0  Assets
         -200.00 USD    Bank:Checking
          200.00 USD    Shared:Household:@:Equity:Contributions:Personal
--------------------
                   0
```

### A reference only one journal declares

A `remote` line beside the `journal` tag names the account of the other journal that the postings pair with. The other journal then needs to declare nothing: its posting to that account, or to an account below it, pairs on the same date for the opposite amount, or by `link`, as above. Sub-accounts take the remote account with the reference.

```text
account Assets:Shared:Household
    ; journal: household
    ; remote: Equity:Contributions:Members
```

::: details Full journal: `member.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
    ; journal: household
    ; remote: Equity:Contributions:Members

2024-01-01 Opening balance
    Assets:Bank:Checking    1,000.00 USD
    Equity:Opening

2024-01-05 Contribution to household
    Assets:Shared:Household    200.00 USD
    Assets:Bank:Checking
```

:::

::: details Full journal: `household-members.journal`

```text
account Assets:Pool:Cash
account Equity:Contributions:Members

2024-01-05 Contribution received
    Assets:Pool:Cash    200.00 USD
    Equity:Contributions:Members
```

:::

```sh
ledgerlib balance -j member=member.journal -j household=household-members.journal
```

```text
        1,000.00 USD  Assets
          800.00 USD    Bank:Checking
          200.00 USD    Shared:Household:@:Equity:Contributions:Members
       -1,000.00 USD  Equity:Opening
--------------------
                   0
```

The household's journal shows the pair too, from its side, though it names no member. With no reference of its own to name the member's journal, it shows that journal's name first behind the marker:

```sh
ledgerlib balance -j household=household-members.journal -j member=member.journal
```

```text
          200.00 USD  Assets:Pool:Cash
         -200.00 USD  Equity:Contributions:Members:@:member:Assets:Shared:Household
--------------------
                   0
```

So two members whose accounts have the same name stay apart. With a second member's journal, `member-b.journal`, paying 150.00 USD the next day, and the household's journal recording both:

::: details Full journal: `member-b.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
    ; journal: household
    ; remote: Equity:Contributions:Members

2024-01-06 Contribution to household
    Assets:Shared:Household    150.00 USD
    Assets:Bank:Checking
```

:::

::: details Full journal: `household-two.journal`

```text
account Assets:Pool:Cash
account Equity:Contributions:Members

2024-01-05 Contribution received
    Assets:Pool:Cash    200.00 USD
    Equity:Contributions:Members

2024-01-06 Contribution received
    Assets:Pool:Cash    150.00 USD
    Equity:Contributions:Members
```

:::

```sh
ledgerlib balance -j household=household-two.journal -j member-a=member.journal -j member-b=member-b.journal
```

```text
          350.00 USD  Assets:Pool:Cash
         -350.00 USD  Equity:Contributions:Members
         -200.00 USD    @:member-a:Assets:Shared:Household
         -150.00 USD    @:member-b:Assets:Shared:Household
--------------------
                   0
```

Loaded alone, the household's journal is an ordinary journal, and the member's warns that the household's is not loaded. When the household's journal also points back at the member, the remote account narrows its postings to that account, and a posting outside it is reported rather than paired. A posting of the household's journal that two members' postings both fit pairs with neither; give each pair its own `link` tag.

### An account that aggregates several journals

When the household records what its members contribute as one total, its postings cannot pair with each member's postings one by one. Name each member's journal on its own `journal` line, and the account every member keeps for the household in an `aggregates` line:

```text
account Equity:Members:Funds
    ; journal: member-a
    ; journal: member-b
    ; aggregates: Assets:Shared:Household
```

The account's postings are not paired; they show as ordinary postings. Instead, for each commodity, its balance and each member's balance of `Assets:Shared:Household` and the accounts below it must add up to zero, over the whole of every journal. The members' journals declare nothing about the household. When the household nests one aggregate inside another, such as `Equity:Members:Rent` aggregating `Assets:Shared:Rent` inside `Equity:Members` aggregating `Assets:Shared`, each posting on either side counts for the nearest aggregate only, so a member's rent counts towards the rent aggregate and not the outer one too.

::: details Full journal: `household-total.journal`

```text
account Assets:Pool:Cash
account Equity:Members:Funds
    ; journal: member-a
    ; journal: member-b
    ; aggregates: Assets:Shared:Household

2024-01-31 Members' contributions for January
    Assets:Pool:Cash    350.00 USD
    Equity:Members:Funds
```

:::

::: details Full journal: `member-a-plain.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household

2024-01-05 Contribution to household
    Assets:Shared:Household    200.00 USD
    Assets:Bank:Checking
```

:::

::: details Full journal: `member-b-plain.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household

2024-01-06 Contribution to household
    Assets:Shared:Household    150.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance -j household=household-total.journal -j member-a=member-a-plain.journal -j member-b=member-b-plain.journal
```

```text
          350.00 USD  Assets:Pool:Cash
         -350.00 USD  Equity:Members:Funds
--------------------
                   0
```

The two contributions add up to the household's total, so nothing is reported. When a member's contribution is not entered yet, the totals do not add up, and one warning on the household's declaration gives the difference and each journal's part:

::: details Full journal: `member-b-pending.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
```

:::

```sh
ledgerlib balance -j household=household-total.journal -j member-a=member-a-plain.journal -j member-b=member-b-pending.journal
```

```text
household-total.journal:2:1: warning: The USD balances of this account and of "Assets:Shared:Household" in the journals it aggregates do not add up to zero; they are off by -150.00 USD. This account holds -350.00 USD, journal "member-a" 200.00 USD and journal "member-b" 0.00 USD. Find the entry recorded on one side only, or correct its amount. [journal-references/aggregate-unbalanced]
          350.00 USD  Assets:Pool:Cash
         -350.00 USD  Equity:Members:Funds
--------------------
                   0
```

When a journal the account names is not loaded, its tag is reported as an unknown journal and the totals are not checked, so the household's journal balances alone. A journal the account names that has nothing under `Assets:Shared:Household` is reported too, and so is a `remote` line beside the `aggregates` line, which does nothing there. A member's journal beside an aggregate declares nothing about the household: a `journal` tag on its `Assets:Shared:Household`, with or without a `remote` line, makes each of its postings there an unpaired journal posting, since the aggregate's postings are never paired. An account that is not an aggregate keeps only its first `journal` line, and warns about the others.

### Allowing a journal's unpaired postings

A household's journal may record what it pays for a member that the member's journal does not record, such as a taxi the member never repays. Each such posting warns as unpaired in the household's journal:

::: details Full journal: `household-paid.journal`

```text
account Assets:Pool:Cash
account Equity:Members:A
    ; journal: member-a

2024-01-09 Groceries for member-a
    Equity:Members:A    40.00 USD
    Assets:Pool:Cash

2024-01-20 Taxi for member-a
    Equity:Members:A    15.00 USD
    Assets:Pool:Cash
```

:::

::: details Full journal: `member-a-paid.journal`

```text
account Assets:Bank:Checking
account Assets:Shared:Household
    ; journal: household

2024-01-09 Household paid for groceries
    Assets:Shared:Household    -40.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib balance -j household=household-paid.journal -j member-a=member-a-paid.journal
```

```text
household-paid.journal:10:1: warning: No posting in journal "member-a" on 2024-01-20 has the opposite amount. Check the date and amount on the counterpart, or give both postings the same "link" tag. [journal-references/unpaired-journal-posting]
          -55.00 USD  Assets:Pool:Cash
           55.00 USD  Equity:Members:A
           40.00 USD    @:Assets:Shared:Household
--------------------
                   0
```

The `allow-unpaired` option turns that warning off for the journals it names. A journal may not loosen its own rules, so it is set in the [config file](../reference/configuration.md), here a `config.ledgerlib` in the folder the command runs in:

```text
#ledgerlib option journal-references allow-unpaired ["household"]
```

```sh
ledgerlib balance -j household=household-paid.journal -j member-a=member-a-paid.journal
```

```text
          -55.00 USD  Assets:Pool:Cash
           55.00 USD  Equity:Members:A
           40.00 USD    @:Assets:Shared:Household
--------------------
                   0
```

The member's journal still warns about its own unpaired postings, and the household's other warnings stay. The same line at the top of the household's journal is refused with `core/frontmatter-config-only-option` and allows nothing.

## Troubleshooting

Every diagnostic in a journal is a warning, so a report still prints, and a journal can make one stricter ([Rule severities](rule-severities.md)). The two diagnostics about the config's `allow-unpaired` are errors and stop the run.

| Message                                                                                           | What to do                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`journal-references/unknown-journal`](../reference/diagnostics.md#journal-references)            | Fix the name in the tag, or load that journal with `-j`.                                                                                                                       |
| [`journal-references/journal-name-case`](../reference/diagnostics.md#journal-references)          | Write the name exactly as loaded; names are case-sensitive.                                                                                                                    |
| [`journal-references/invalid-journal-name`](../reference/diagnostics.md#journal-references)       | Use a name that is one account segment, with no colon.                                                                                                                         |
| [`journal-references/self-reference`](../reference/diagnostics.md#journal-references)             | Point the tag at another journal, or remove it.                                                                                                                                |
| [`journal-references/shadowed-journal-tag`](../reference/diagnostics.md#journal-references)       | Move the tag to the account's first declaration.                                                                                                                               |
| [`journal-references/remote-without-journal`](../reference/diagnostics.md#journal-references)     | Add a `journal` line naming the other journal, or remove the `remote` or `aggregates` line.                                                                                    |
| [`journal-references/missing-remote-account`](../reference/diagnostics.md#journal-references)     | Fix the account in the `remote` or `aggregates` line, or declare it in the other journal.                                                                                      |
| [`journal-references/aggregate-unbalanced`](../reference/diagnostics.md#journal-references)       | Find the entry recorded on one side only, using each journal's part the warning gives.                                                                                         |
| [`journal-references/repeated-journal-tag`](../reference/diagnostics.md#journal-references)       | Keep one `journal` line, or add an `aggregates` line if the account stands for several journals.                                                                               |
| [`journal-references/remote-on-aggregate`](../reference/diagnostics.md#journal-references)        | Remove the `remote` line; an aggregate's postings are not paired.                                                                                                              |
| [`journal-references/invalid-option`](../reference/diagnostics.md#journal-references)             | Write `allow-unpaired` in the config as a list of quoted journal names.                                                                                                        |
| [`journal-references/unknown-allowed-journal`](../reference/diagnostics.md#journal-references)    | Fix the journal's name in `allow-unpaired`, or load the journal with `-j`.                                                                                                     |
| [`core/frontmatter-config-only-option`](../reference/diagnostics.md#core)                         | Move the `allow-unpaired` line from the journal to the config file. Two such lines are reported as `core/frontmatter-repeated` or `core/frontmatter-conflict` first.           |
| [`journal-references/claimed-twice`](../reference/diagnostics.md#journal-references)              | Give each pair its own `link` tag, so each posting fits one counterpart.                                                                                                       |
| [`journal-references/remote-mismatch`](../reference/diagnostics.md#journal-references)            | Make the `remote` line and the account of the posting that points back agree.                                                                                                  |
| [`journal-references/unpaired-journal-posting`](../reference/diagnostics.md#journal-references)   | Check the date and amount on the counterpart, or add a shared `link` tag. If the journal records on purpose what the other does not, name it in the config's `allow-unpaired`. |
| [`journal-references/ambiguous-journal-posting`](../reference/diagnostics.md#journal-references)  | Put the same `link` tag on both sides, as under Linking postings.                                                                                                              |
| [`journal-references/unpairable-journal-posting`](../reference/diagnostics.md#journal-references) | Write the journal posting's amount, in one commodity, instead of leaving it out.                                                                                               |
| [`journal-references/reserved-account-segment`](../reference/diagnostics.md#journal-references)   | Rename the account segment `@`.                                                                                                                                                |

## Differences from ledger

| Case                                                                                                                                   | ledger                                                                                                     | ledgerlib                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [The `journal` tag, the `link` tag, pairing and the `:@:` display](../reference/compatibility.md#what-the-extensions-add)              | Reads the `journal` tag on an `account` directive as ordinary account metadata and does nothing with it.   | Gives them a meaning. They are ledgerlib's own, and ledger has no journal sets.    |
| [The `remote` line on an `account` directive](../reference/compatibility.md#what-the-extensions-add)                                   | Reads it as ordinary account metadata and does nothing with it, under `--strict` and `--pedantic` too.     | Pairs the journal postings with that account of the other journal.                 |
| [The `aggregates` line, and several `journal` lines, on an `account` directive](../reference/compatibility.md#what-the-extensions-add) | Reads them as ordinary account metadata and does nothing with them, under `--strict` and `--pedantic` too. | Checks that the account and that account of every journal it names add up to zero. |
| [A `link` tag on a posting that no `tag` directive declares](../reference/compatibility.md#undeclared-tags)                            | A warning under `--strict` and an error under `--pedantic`, because ledger knows nothing of the tag.       | Accepts it.                                                                        |
