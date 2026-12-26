# tags

Reads the `tag` directive, which tells ledger that a tag name is expected, and reads the tags written in transaction and posting comments. A basic feature.

|               |                                                                                                                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loaded        | By default; the [config file](../reference/configuration.md) can leave it out                                                                                                           |
| Needs         | Nothing                                                                                                                                                                                 |
| Feature pages | [Journal syntax](../guide/journal-syntax.md), [Valuation](../features/valuation.md)                                                                                                     |
| Commands      | [balance](../commands/balance.md), [register](../commands/register.md), [lots](../commands/lots.md) and [instruments](../commands/instruments.md), which no longer refuse the directive |

## Reads

The tags in the comments of a transaction and of a posting, in the forms ledger reads:

| Comment                          | Tag                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| `; Key: value`                   | `Key` with a value; the value runs to the end of the comment                             |
| `; Key:: "value"`                | `Key` with the text inside the quotes as its value                                       |
| `; Key:: value`                  | Any other typed value: `Key` with an expression, kept as the text written                |
| `; Key:` or `; Key::`            | `Key` with no value                                                                      |
| `; :a:b:` or `; trip :a:b: here` | `a` and `b`, each with no value; an empty part such as the middle of `:a::b:` is skipped |

A comment is read as `Key: value` or `Key:: value` only when it starts with the key, a colon and a space, or ends right after the colon; so `; note trip: x` is no tag. Any other comment is searched for a group: only the first word that opens and closes with a colon counts, so `; :a: :b:` and `; x :a: y :b:` give only `a`, while `; note :trip: more` gives `trip`. A key may contain colons (`; a:b: c` is the key `a:b`) but no whitespace, and may not start or end with a colon. Whitespace means plain spaces, tabs and line breaks: a no-break space is part of a word, so a no-break space after the colon in `; trip: market` makes it no tag. For the `uuid` tag this means `; :a: :uuid:` is not a uuid tag, and ledger loads it. Keys match in any casing of the letters A to Z; other letters must match exactly, so `Ä:` and `ä:` are two keys. ledger works out a typed value as an expression. ledgerlib reads it only when it is one string in double or single quotes with nothing after the closing quote, as `; trip:: "market"` or `; trip:: 'market'`, and takes the backslash escapes ledger takes: `\"` and `\'` for a quote, `\\` for a backslash, `\t`, `\n`, `\r`, `\b`, `\f` and `\v` for those control characters, and a backslash before any other character for that character. Any other typed value, such as `; trip:: 2 + 3` or `; trip:: "a" x`, is an expression ledgerlib keeps as written.

The `tag` directive and its name, such as `tag UUID`. Indented `check` and `assert` lines under it are not run. Ledger runs them, warning when a `check` is false and refusing the journal when an `assert` is false, so ledgerlib warns about each `check` line and refuses each `assert` line as an error. Without this plugin a `tag` line is refused as an [unclaimed directive](../reference/diagnostics.md#core).

## Provides

For each transaction and posting, the list of its tags, so another plugin can ask for them. The core reads only `Key: value` into a transaction's metadata; this is the one place the other forms are read. No other plugin gives a meaning to an expression or a tag with no value, except [`uuid`](uuid.md), which reports a `uuid` tag written that way. A `VALUE` tag with a value, in any form and casing, is refused as an error: ledger values its posting, or every posting of its transaction, by it under `-V` and `-X` in place of prices, and ledgerlib values only by prices. A `VALUE` flag, an empty `VALUE:` or an empty quoted `VALUE:: ""` is accepted, as ledger values by prices then. The `tag` directive is kept for ledger: ledger uses a declaration only to quiet `--strict` and `--pedantic`, and ledgerlib keeps the line so that a journal written for ledger still reads. Turn on `tags/undeclared-tag` to be told about the tags those options would report: a tag on a transaction or posting, in any form, with no `tag` line above it spelled in the same case. Tags under an `account` directive are not checked, as ledger does not check them. A name written twice in different cases on one transaction, or on one posting, counts once in its first spelling, as ledger keeps it: `; Trip: market` then `; trip: beach` needs only `tag Trip`. Only the letters A to Z fold this way: with `tag Ä`, a later `; ä: beach` is a second name and needs its own declaration. Declare `tag UUID` for the [`uuid` tag](../commands/uuid.md), spelled as the journal writes it because ledger matches the declaration by exact case, and `tag link` for the `link` tag of [Journal references](../extensions/journal-references.md).

## Options

None.

## Rules

| Code                                                        | Default | Floor   |
| ----------------------------------------------------------- | ------- | ------- |
| [`tags/missing-tag-name`](../reference/diagnostics.md#tags) | error   | none    |
| [`tags/valuation-tag`](../reference/diagnostics.md#tags)    | error   | warning |
| [`tags/unrun-check`](../reference/diagnostics.md#tags)      | warning | none    |
| [`tags/unrun-assert`](../reference/diagnostics.md#tags)     | error   | none    |
| [`tags/undeclared-tag`](../reference/diagnostics.md#tags)   | off     | none    |

A rule with a floor cannot be set below it in the config, because ledgerlib would then read some journals otherwise than ledger; [Rule severities](../extensions/rule-severities.md#a-rule-s-floor) explains why each has one.
