# ledgerlib

A plain-text accounting toolkit. A core parser reads journals written in a ledger-cli-compatible subset, and plugins attach meaning, checks and reports to what the core parsed. This context exists so that the journal language, the plugin vocabulary and the multi-journal vocabulary mean one thing everywhere.

## Language

### Journal language

**Journal**:
The entries owned by one party, such as a person or a household, as text a journal store holds at an address; the file store holds each journal as a file. A journal may be split into parts by include lines, and is still one journal with one name. A journal is given its name by the journal set that includes it, and other journals refer to it by that name. Nothing in the text declares the name, so one journal may take different names in different sets.
_Avoid_: Ledger file, book, data file, file (for the general case)

**Entry**:
Any top-level item in a journal: a transaction, a periodic transaction, a directive, a comment, a comment block, or an invalid entry. A journal's tables list every entry in file order as a view, invalid entries included.
_Avoid_: Record, line item, statement

**Entry boundary**:
Where one entry ends and the next begins: a blank line, or a line that is not indented, outside a comment block. An indented line belongs to the entry above it, and a comment block runs from its opening line to its closing line.
_Avoid_: Sync point, resume point, record separator

**Invalid entry**:
The lines from one entry boundary to the next that the core could not read as an entry. It keeps its text, so the journal's source is unchanged, every syntax error inside it is reported, and the journal's tables list it among their entries as an invalid entry view, never among their transactions or directives.
_Avoid_: Error entry, bad entry, broken transaction

**Recovery**:
Reading on past an invalid entry from the next entry boundary, so that one run reports the syntax errors of every entry and reads every other entry as it would without it.
_Avoid_: Error tolerance, resynchronisation, skipping

**Transaction**:
A dated entry of two or more postings whose amounts balance.
_Avoid_: Txn, trade, entry

**Periodic transaction**:
An entry that opens with `~` and a period expression in place of a date and payee, followed by postings as in a transaction, such as `~ monthly`. It states what is expected over each interval of its period, for budgets, and is not a transaction: it has no date, and no report, total, account tree or listing other than the budget's reads it. Its amounts still take part in commodity styles, its accounts are checked for declarations, and a declaration of an account or commodity it first uses goes above it, as ledger's `--pedantic` reads it; its tags are not checked, as ledger 3.4.1 does not check them, and ledgerlib has no rule for undeclared commodities.
_Avoid_: Budget transaction, recurring transaction, automated transaction (ledger's `=` entry), scheduled transaction

**Posting**:
One line of a transaction or a periodic transaction naming an account and an amount.
_Avoid_: Split, leg, line

**Account**:
A colon-separated hierarchical name that postings are made to, such as `Assets:Bank:Checking`.
_Avoid_: Category, bucket, ledger

**Commodity**:
The unit an amount is denominated in: a currency code such as `SGD`, or a ticker such as `ACME`.
_Avoid_: Currency (when a security is meant), symbol, asset

**Amount**:
An exact decimal quantity together with its commodity, such as `1,250.00 SGD`.
_Avoid_: Value, money, number

**Commodity style**:
How a journal writes a commodity's amounts: the symbol before or after the number, a space between them or not, its decimal mark, its group mark or none, and the number of decimal places. It is inferred from the amounts a journal's postings write until a `format` line under the commodity's `commodity` directive fixes it, and every amount a report prints in that commodity uses it.
_Avoid_: Format (that is the `commodity` directive's sub-directive), display precision (alone)

**Decimal mark**:
The mark between a number's whole part and its decimals, a full stop in `1,000.00`. It is the journal's, from its number format.
_Avoid_: Decimal point, decimal separator, radix

**Group mark**:
The mark between a number's groups of three digits, a comma in `1,000.00`. A commodity style has the journal's group mark when the commodity's amounts are written with groups, and none otherwise.
_Avoid_: Thousands separator, thousands mark, comma groups

**Number format**:
A journal's decimal mark and group mark, the same for every amount in the journal and its parts: a full stop before the decimals and a comma between groups, as in `1,000.00`, or, in a journal that declares it with ledger's `--decimal-comma` line, a comma before the decimals and a full stop between groups, as in `1.000,00`.
_Avoid_: Locale, number style, European numbers

**Price**:
The worth of one unit of a commodity in another commodity from a moment on, written as a `P` directive such as `P 2024-01-15 ACME $20.00`, or recorded by a cost. A price written with no time of day holds from the start of its date.
_Avoid_: Quote, rate, cost (a cost is what a posting paid)

**Price journal**:
A journal of a set that holds prices for other journals, which name it with the prices plugin's `from` option in their frontmatter.
_Avoid_: Price database, pricedb, price file

**Market value**:
An amount's worth in another commodity at a moment, read from the price table. It is kept exact, as a fraction, and rounded only to display.
_Avoid_: Value (alone), worth, converted amount

**Valuation**:
Reporting amounts at market value. Market valuation takes each commodity to the commodity of its latest price, unless some price is written in that commodity; exchange valuation converts every commodity it can to one named commodity, through chains of prices.
_Avoid_: Revaluation, conversion (for market valuation)

**Cost**:
What a posting paid for its amount, written after it as `@ PRICE` per unit or `@@ PRICE` in total. A cost records a price at the transaction's date.
_Avoid_: Price (a price is a `P` directive), rate, exchange

**Weight**:
What a posting adds to its transaction's balance: its lot price when that is in the cost's commodity or there is no cost, otherwise its cost, otherwise its amount. A weighed posting is what a weight is computed from, an amount, a lot price and a cost, read from a posting view or from columns.
_Avoid_: Balance amount, converted amount

**Lot**:
Units of a commodity in one account acquired by one posting, at one cost and date, tracked so that later sales can be matched to it.
_Avoid_: Position, holding, batch

**Lot annotation**:
The `{PRICE}`, `[DATE]` and `(NOTE)` written after a posting amount, in any order. On a purchase they describe the lot it opens; on a sale they name the lots it may close.
_Avoid_: Lot tag, lot metadata

**Lot price**:
The per-unit price written in a lot annotation, `{PRICE}`. On a purchase it is what a unit of the lot cost; on a sale it names the lots the sale may close, and the sale balances at it.
_Avoid_: Cost (a cost is written with `@`), basis price

**Fixated price**:
A lot price or cost written with `=`, as `{=PRICE}` or `@ =PRICE`, that values its posting at that price under every valuation, whatever later prices say.
_Avoid_: Fixed rate, locked price, historical value

**Booking method**:
How a sale chooses which open lots it closes, among those its lot annotation allows: `fifo` (oldest lot date first), `lifo` (newest first) or `strict` (refuse when more than one choice remains). Declared by a `booking` tag on the `account` directive.
_Avoid_: Lot selection, matching rule, accounting method

**Disposal**:
Units of one lot closed by one posting.
_Avoid_: Sale (a sale may close several lots), lot match, close

**Cost basis**:
What the units of a lot cost: the acquiring posting's weight, per unit or for the units in question.
_Avoid_: Book value, purchase price

**Realised gain**:
A disposal's proceeds, from the closing posting's cost, less its cost basis. A loss is a negative gain.
_Avoid_: Capital gain, profit, P&L

**Instrument**:
An account whose `account` directive declares it, by an `instrument` tag and the tags of its terms, as a deposit, a bill or a bond that matures on a date. Its terms are not inherited by sub-accounts.
_Avoid_: Product, security (for a deposit), fixed income

**Placement**:
One lot of an instrument: units put into it by one posting, earning from that posting's date until they are withdrawn or the instrument matures.
_Avoid_: Deposit (for the act), tranche, position

**Maturity**:
The date an instrument's `maturity` tag names, when its placements stop earning and repay their maturity value.
_Avoid_: Expiry, end date, term end

**Day-count basis**:
How the days between two dates count as a fraction of a year: `act/365`, `act/360`, or `30/360` read as 30E/360.
_Avoid_: Day convention, accrual basis

**Face value**:
What one unit of a bill repays at maturity, written as its `face` tag.
_Avoid_: Par, nominal, redemption value

**Accrued interest**:
What a placement has earned and not yet been paid at a date: interest on a deposit or bond since its last payout, or the share of a bill's discount its days so far have earned. It is reported, never posted.
_Avoid_: Interest receivable, unrealised interest, yield

**Balance assertion**:
A posting annotation stating what the account's balance must be after that posting.
_Avoid_: Check, reconciliation

**Directive**:
A non-transaction entry introduced by a keyword, such as `account` or `commodity`. The core parses its shape; a plugin gives it meaning.
_Avoid_: Command, statement, declaration

**Frontmatter**:
A journal's own config: the ledgerlib lines at the top of its top part, before its first entry other than a comment or comment block. It may say which plugins the journal uses, set their plugin options and tighten rule severities for this journal only, and it never names the journal. Ledger reads every one of its lines as a comment.
_Avoid_: Header, journal config, self-description, preamble, frontmatter block

**Ledgerlib line**:
One top-level comment line that opens with `#ledgerlib` and a blank, then a keyword and its words. A journal reads `plugin uses <name>`, `option <plugin> <name> <value>` and `rule <code> <severity>`; the config file reads `option` and `rule` lines too, and also `plugin import <specifier>`, `plugin disable <name>`, `set <surface> <name> <value>` and `config <name> <value>`. The value of an option or a setting is the rest of the line, read as JSON. The core reads the lines of a journal and hands any other keyword or verb to its caller, so it holds no list of the config file's. A ledgerlib line is a comment to ledger, so it is read only where it sits unindented; an indented one is an error, because ledger reads it as a posting under a transaction.
_Avoid_: Directive (ledger has none by that name), pragma, magic comment, setting line

**Uses**:
What a journal says of a plugin it needs, with `#ledgerlib plugin uses <name>` or with an option line for it: the plugin must be loaded for the journal to run, and the line loads nothing. It differs from what a plugin requires, which is another plugin it is built on and is ordered after.
_Avoid_: Requires (that is a plugin of a plugin), loads, imports, enables

**Metadata**:
Key-value tags attached to a transaction or posting.
_Avoid_: Annotation, attribute, properties

**Tag**:
A name a comment attaches to its transaction or posting, in one of ledger's forms: a value tag `Key: value`, a typed tag `Key:: "value"`, whose value ledger reads as an expression and ledgerlib reads only when it is one quoted string, an expression tag, which is a typed tag with any other value, such as `Key:: 2 + 3`, kept as written and not read, or a flag with no value, written as a bare `Key:` or in the comment's first word that opens and closes with a colon, such as `:Key:` or `:KeyA:KeyB:`. Keys compare in any casing of the letters A to Z; other letters, such as `Ä` and `ä`, make different keys. Metadata is the value tags the core reads; the tags plugin reads every form.
_Avoid_: Label, attribute, annotation

**Uuid**:
The value of a transaction's `uuid` tag, a value tag such as `; UUID: 3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b` or a typed tag such as `; UUID:: "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b"`, that names that transaction within its journal. The key is read in any casing and the value is compared exactly, as ledger reads them; ledgerlib writes the key as `UUID` with a random uuidv4, or with the uuid a caller gives, which may be any one line of text that reads back as itself, and ledger's `convert` writes a checksum. A uuid identifies a transaction and never orders anything: order is the journal's file order.
_Avoid_: Id, key, GUID, sequence number

### Multi-journal vocabulary

**Include line**:
A line `include <path>` that reads the parts its path names into the journal at that line, as ledger's `include` directive does. The path is the rest of the line with the spaces at its ends removed, so quotes and a `;` are part of it. It is resolved by the journal store against the folder the part holding it was reached in, as ledger resolves it, within the store's space: a wildcard `*`, `?` or `[...]` may appear in its last name only, and the matching parts are read in byte order of their names, the part holding the line skipped. An include line takes no indented lines, and one inside a comment block is not an include line.
_Avoid_: Include directive (in code and docs it is a line, not a directive a plugin claims), import, require

**Part**:
One text a journal is read from: its top part, and each part an include line reads, at its own address and version in the journal store. A part read twice is read twice. Only the top part's frontmatter counts; ledgerlib lines in another part are reported and ignored.
_Avoid_: Included file, fragment, segment (that is one name of an account), sub-journal

**Top part**:
The part of a journal that a request names by its address, from which every include line of that journal is reached.
_Avoid_: Root journal, root file, main file, focus journal (that is the journal a report is about)

**Include chain**:
The include lines that reached a part, nearest first, each named by the address of the part that holds it, its line and its column. A line issue in a part carries it as `includedFrom`.
_Avoid_: Include stack, trace, path (alone)

**Spliced source**:
The one text the core reads a journal from: its top part, with each part an include line reads put in right after that line, and a line ending added after a part that lacks one, which belongs to no part. Tokens, rows and diagnostics hold offsets into it; the parts table locates them in their parts.
_Avoid_: Merged text, combined source, concatenation

**Reading**:
One time a part is read into a journal: the top part's one reading, and one for each time an include line reads a part, so a part read twice has two readings, each with its own include chain. A reading's extent in the spliced source holds the parts it reads in turn. An empty part has a reading and no part span.
_Avoid_: Instance, occurrence, inclusion, load

**Part span**:
A stretch of a journal's spliced source that comes from one reading of a part, one row of the parts table. A part with an include line in its middle has two spans, one each side of the include line; a span starts at a line start of its part and is never empty.
_Avoid_: Segment, chunk, region

**Parts table**:
The core's table of a journal's part spans, in source order, each with its reading and where it sits in the part and in the spliced source, beside the table of readings, each with its part's address, include chain and extent, so that an offset is located in its part. A journal parsed from one text has one reading, with no address, and one span, or none when the text is empty.
_Avoid_: Segments table, source map, file table

**Store's space**:
The addresses a journal store resolves an include line within: the file store's folder; for the command-line tool, the folders of the journals named on its command line and everything below them; every address the memory store can hold. An include line whose path leaves it is refused.
_Avoid_: Root, sandbox, jail, scope

**Journal reference**:
An account declared, by a `journal` tag on its `account` directive, as standing for another journal. Its sub-accounts inherit the reference, and the nearest declaration up the tree that carries a `journal` tag wins.
_Avoid_: External account, mount point, journal root, pointer

**Aggregate**:
An account declared, by an `aggregates` tag and a `journal` tag for each journal, as standing for an account every one of those journals keeps, such as a household's record of what all its members contributed. Its postings are not paired; instead, for each commodity, its balance and every named journal's balance of the aggregated account and the accounts below it add up to zero. When aggregates nest, each posting on either side counts for the nearest one only. A sub-account inherits it, as it does a journal reference.
_Avoid_: Rollup, consolidation, multi-journal reference

**Journal posting**:
A posting to a journal reference or to one of its sub-accounts, so that its counterparty is another journal rather than an account of this one. With only this journal loaded it behaves as an ordinary posting.
_Avoid_: Transfer, cross-reference, external posting, inter-journal entry

**Journal set**:
The named collection of journals handed to the toolkit in one run, keyed by journal name. A set of one journal is the common case.
_Avoid_: Workspace, book, bundle, project

**Focus journal**:
The journal of a journal set that reports are about. The other journals of the set are read to resolve its journal postings.
_Avoid_: Primary journal, main journal, current journal, root journal

**Remote account**:
An account that lives in another journal, named by that journal and the account within it. It appears in output when a journal posting has been resolved. A `remote` tag on a journal reference names one, so the reference's postings pair with that journal's postings to it or below it, though that journal declares nothing; it is never written as a posting's account.
_Avoid_: Foreign account, qualified account, external account

**Resolved journal posting**:
A journal posting whose counterpart in the other journal has been found, so that it can be displayed with its remote account, as `<posting account>:@:<remote account>`. A posting another journal's `remote` tag pairs with has no reference to name that journal, so it shows the journal's name first: `<posting account>:@:<journal>:<remote account>`. The segment `@` is reserved for this display.
_Avoid_: Matched transfer, reconciled posting

**Link**:
A user-chosen tag placed on both sides of a pair of journal postings to pair them explicitly when date and amount alone would not.
_Avoid_: Id, reference, correlation

### Architecture vocabulary

**Core**:
The part of the toolkit that parses a journal into its tables with no plugins loaded, and reports the syntax errors it finds. It knows the shapes of entries but not their meaning.
_Avoid_: Engine, kernel, runtime

**Plugin**:
A unit that claims directive keywords, annotates parsed entries, validates them or produces reports. Every behaviour beyond parsing is a plugin. Its declared name is its only identity: rule codes, options, the plugins that require it and the journals that use it all name it so.
_Avoid_: Extension, module, feature, add-on

**Plugin factory**:
The default export of a module an import line names: a function the orchestrator calls once with the ledgerlib API, which returns the plugin. The plugin takes the core, its columns and the built-in plugins' keys from that API, so it shares the host's copy wherever it is installed and needs no ledgerlib package at run time. A program that builds its own host passes plugin objects and never calls a factory.
_Avoid_: Plugin constructor, plugin module, setup function

**Ledgerlib API**:
What a plugin factory is handed: the core's runtime exports a plugin may use, the core's columns under `columns`, the built-in plugins' keys and helpers under `plugins`, and the host's core version under `version`. In code it is `ledgerlib`, of type `Ledgerlib`, both from `@ledgerlib/plugins`; the type leaves out `columns`, whose layout may change in any release, and a plugin that reads it names `Columns` from `@ledgerlib/core/columns`. It leaves out what only a program that builds a host needs, such as `createHost` and the built-in plugins themselves.
_Avoid_: SDK, context, runtime, host object

**Phase**:
One of the fixed steps of a run, in order: parse, load, annotate, validate, report. A plugin may hook any of them; only load may be asynchronous. Loading plugins into the host happens when the host is created and is not the load phase.
_Avoid_: Hook, stage, lifecycle, pass

**Plugin service**:
A typed value one plugin provides during a run for later plugins and reports to use, such as an account tree or a price table; the orchestrator brings the plugin services of a run together to answer a request. In code it is declared with `defineService` and named by a `ServiceKey`. A plugin service may work out its value the first time it is read rather than while the journal is checked, as lots books its accounts, so long as anything that can give a diagnostic is worked out while the journal is checked.
_Avoid_: Registry, store, shared state

**Journal tables**:
What the core's parse gives for one journal: its source and its tables, with its entries, its transactions, its directives by keyword and its comment blocks by argument as views, each in file order. The host gives every hook the tables of the journal it visits as `tables`, and provides every journal's tables as a plugin service, so a hook reads another journal of the set by that journal's name.
_Avoid_: Flat journal, column store, journal view, journal index

**Account tree**:
The plugin service holding one journal's accounts as a tree of name segments, each account with its parent, its sub-accounts and its first `account` directive, if it has one. Each account in it is a tree account, `TreeAccount` in code. Reports fold accounts to a depth and total them through it.
_Avoid_: Chart of accounts, account hierarchy, account list

**Price table**:
The plugin service holding the prices one journal can see: its own and those of the price journals it names. It answers the latest price of a commodity at a moment and converts between commodities.
_Avoid_: Price history, price database

**Plugin options**:
What the config sets for one plugin with its `option` lines, or a journal's frontmatter with its own, validated by that plugin's options hook and provided to its later hooks as a typed plugin service of the journal. The config's options apply to every journal of the run and take the place of the frontmatter's for that whole plugin, with a warning on each journal line they drop, except a plugin's journal-only options, which the config may not set, and its config-only options, which a journal may not set.
_Avoid_: Settings (a surface's own values, never plugin options), plugin config

**Journal-only options**:
Plugin options that only a journal's frontmatter may set, because they describe that journal: the format plugin's formatter style and the prices plugin's price journals. A config that sets them for the run is refused, never ignored.
_Avoid_: Frontmatter-only options, local options, per-journal config

**Config-only options**:
Plugin options that only the config may set, because they loosen a journal's own rules, which a journal may not do itself: the journal-references plugin's `allow-unpaired`. Each of a journal's option lines for such a plugin is refused with a warning and sets nothing.
_Avoid_: Run-only options, global options, config-wide options

**Config**:
What the host runs, chosen by the person running the journals: the plugins to load, their plugin options, the rule severities and the decimals cap. Libraries build it in code with `defineConfig`; the command-line tool and the MCP server build it from the config file's `plugin`, `option`, `rule` and `config` lines.
_Avoid_: Configuration, settings (a surface's own values, never the config), options (alone), profile

**Config file**:
A file named `config.ledgerlib` that holds only ledgerlib lines, comments, comment blocks and blank lines, read by the same reader as a journal's frontmatter; a transaction, directive or include line in it is an error, and ledger reads it as an empty journal. The command-line tool finds it by walking up from the working directory or takes it from `--config`; the MCP server reads it only from `--config`. Every built-in plugin loads unless a `plugin disable` line turns it off, and each `plugin import` line loads a plugin from an installed package or from a file in the config file's own folder. It names code and never holds it. The config file is special only to the orchestrator: to the core it is a text like any other, and one reached by an include line is a part.
_Avoid_: Configuration file, rc file, ledgerlib.config.json, ledgerlib.config.ts

**Settings**:
One surface's own values in the config file, each set with `#ledgerlib set <surface> <name> <value>`, such as `#ledgerlib set mcp timeout 60` for the MCP server: what that surface does, never the plugins, their options or the rule severities, which are the config.
_Avoid_: Config (that is what the host runs), options, preferences

**Config setting**:
A value of the config for every surface and every journal of a run, set with `#ledgerlib config <name> <value>` in the config file and never in a journal, such as `#ledgerlib config decimals-max 5`. It differs from a surface's settings, which change what one surface does, and from a plugin option, which a journal may set.
_Avoid_: Global option, system setting, set line

**Surface name**:
The second word of a `set` line, naming whose settings it holds, such as `mcp`. Every surface checks every `set` line, so a mistake in one is reported wherever the file is read.
_Avoid_: Section (the JSON file's word), block, group, namespace, profile

**Import line**:
`#ledgerlib plugin import <specifier>` in the config file, which loads one plugin factory and calls it for its plugin, active once imported. A specifier that starts with `./` is a path to a file inside the config file's folder; any other is an installed package's name, resolved from that folder. Only a config file in the working directory or one named with `--config` may hold one, and a built-ins-only build refuses every one.
_Avoid_: Require, load line, plugin path

**Disable line**:
`#ledgerlib plugin disable <name>` in the config file, which turns one built-in plugin off, and so lets an import line load a plugin that declares the same name in its place.
_Avoid_: Exclude, remove, builtins list

**Built-in plugins**:
The plugins the orchestrator ships with, and so the command-line tool and the MCP server, keyed by the name each declares. Each loads unless the config file has a disable line for it; a plugin's declared name is its only identity, with no alias and no namespace.
_Avoid_: Plugin registry, catalogue, default plugins

**Built-ins-only build**:
A build of the command-line tool or the MCP server that runs only the built-in plugins, because whoever compiled it set the constant `LEDGERLIB_BUILD_BUILTINS_ONLY`. It refuses every import line in the first round of the config file's checks, before looking for the plugin. The published packages are not one.
_Avoid_: Locked build, safe mode, sandbox

**Annotation**:
Derived meaning a plugin attaches to a transaction, posting or directive through its view, without altering the source text, stored as the value of a column at that view's row.
_Avoid_: Decoration, enrichment, metadata

**Row**:
One token row or branch row of the tree table, or one transaction, posting, amount, directive or comment block of a journal in one parse, named by its number in its table. A row identifies what it stands for within one run only, because an edit moves every later row; across edits a transaction is identified by its uuid.
_Avoid_: Id, key, index (alone)

**Table**:
The rows of one kind and their columns: the tree table, transactions, postings, amounts, directives, comment blocks and names. The core owns its tables and decodes them once per parse; plugins read them and never write them.
_Avoid_: Collection, store, dataset

**Annotated table**:
A parsed table whose rows can carry plugin columns: the transaction, posting and directive tables. A plugin defines its columns on one of them, and a column's key names that table in its type. The code's registry of them is `AnnotatedTables`, each name mapped to the view of its rows, and `AnnotatedTable` is one of their names.
_Avoid_: Plugin table, column table, table name (alone)

**Tree table**:
The table of a journal's syntax, in source order: a token row for every token, and a branch row for every piece of syntax that encloses tokens, such as an entry, a posting or an amount. Token rows are the tree's leaves. Each row holds its kind, its start and end offsets, and the row just past its subtree, so a branch row's children follow it. The code names a branch row's kinds `BRANCH_KIND`, from `BRANCH_BASE`, and a token row's `TOKEN_KIND`. "Node" in this repository means only the JavaScript runtime, as in `@ledgerlib/fs-node`.
_Avoid_: Node, node row, syntax tree, AST

**Column**:
One field of a table, with one value per row. A plugin column is one a plugin defines on an annotated table and writes, from directive rows in the parse phase or from any rows in the annotate phase. A column's key names its table in its type as well as its value, so a key used on a view of another table fails to compile and, from JavaScript or past a cast, throws. The core's own columns are read through views, which are the compatible API; their layout, the row numbers, flag bits and the exact-quantity table that `@ledgerlib/core/columns` exposes for the built-in plugins, may change in any release, so a plugin that reads them pins an exact version of the core.
_Avoid_: Field (alone), attribute, property

**View**:
An object for one row with the field names plugins read, such as a transaction's `date` and `postings`, whose values come from the columns when they are read. Its type is named with a `View` suffix, such as `TransactionView`, `PostingView` or `InvalidEntryView`. A view's getters make a new view on every read, and a list of views, such as the entries and the transactions, may or may not share one view of a row, so a view's identity means nothing: code compares their rows, never the views. Lists of views come from the tables; the view of one row comes from `viewsOf(tables)`, as in `views.transaction(row)`.
_Avoid_: Proxy, wrapper, node (for a view)

**Diagnostic**:
One entry of what a check or a request found, and the name of the list an answer holds them in. A diagnostic is one of two kinds of issue, a line issue or a request issue, and says which in its `on` field, `line` or `request`. In code, `Diagnostic` is `LineIssue | RequestIssue`, and a response's `diagnostics` lists its line issues, journals in set order and each in the order of its spliced source, then its request issues.
_Avoid_: Error, warning, lint, problem, diagnostic for a line issue alone

**Issue**:
One diagnostic: a line issue or a request issue. A list of issues is a list of diagnostics, as a config read's `issues` is a list of what is wrong with the config.
_Avoid_: Problem, error (alone)

**Line issue**:
Something wrong at a line of a journal, found by the core or a plugin, after which the answer still comes back: its journal, the journal's address when the store holds it, the include chain that reached its part as `includedFrom`, its line and column in that part, its severity, `error` or `warning`, a code such as `syntax/<name>` or `<plugin>/<rule>`, and a message. In code it is `LineIssue`, with `on: "line"`. Before the orchestrator locates it in its part, a line issue holds a span of the journal's spliced source in place of its address, line and column: the core's `SpanIssue`, a `JournalSpanIssue` once the run names its journal, and a `RaisedSpanIssue` when the embedder raises it, without the severity the rules give it. A plugin's or the core's own reading may hold one before it knows its code, severity or span, as the frontmatter's `FrontmatterSpanIssue`, the lots plugin's `BookingLineIssue` and the instruments plugin's `TermsLineIssue` and `PlacementLineIssue` do; the host gives it the rest when it reports it.
_Avoid_: Diagnostic (for a line issue alone), finding, lint

**Request issue**:
Something that stopped a request: a mistake in the config, a journal that cannot be used as it is, a store that failed, a bad request, or a server that stopped the call. Its kind says who acts, from a closed list: `config`, `journal`, `request`, `store` or `server`. A `journal` request issue is about one address and stays true until that journal or the request changes; a `store` request issue means the store itself failed. Each names its subject, what it is about: the config file or the built-in config, a journal's address or the journal store, or the command. Each has a code a program reads, its kind then what happened, such as `journal/missing` or `journal/moved`, so that it is told apart without reading the message; codes may be added, so a program keeps a default for one it does not know. Unlike a line issue it has no place in a journal. In code it is `RequestIssue`, with `on: "request"`; the config's own reading holds one before its subject is known as a `ConfigRequestIssue`, and the core holds what a plugin finds in the config's options as a `ConfigOptionsRequestIssue`.
_Avoid_: Issue (alone, for this kind only), error (alone), problem

**Round-trip**:
The guarantee that a parse loses nothing: the token rows of a journal's tree table cover its source in order, with no gap or overlap, so the journal's text is its source and each view's text is the source between its offsets. The check of this guarantee is the tiling invariant: the token rows tile the source, and every branch row encloses the rows of its subtree.
_Avoid_: Format, pretty-print, reformat, print (that is the print report)

**Formatter style**:
How a journal asks to be laid out, declared in its own frontmatter with the format plugin's options: the indent of posting and note lines, and the column posting amounts end at. It changes only whitespace that ledger does not read, never a payee, an account, an amount's spelling, a cost, a lot annotation or a comment's text. A journal without one is printed back as written.
_Avoid_: Format (that is the `commodity` directive's sub-directive), layout, prettier config, code style

**Formatting**:
Printing a journal back with its formatter style applied, so that ledger reads the result as the same journal and formatting it again changes nothing. The `format` command, the write tools for the transaction they write, and the print report for each transaction it prints, format the same way.
_Avoid_: Pretty-printing, reformatting, normalising, canonicalising

### Report vocabulary

**Period**:
The span of dates a report reads, from its begin date, included, to its end date, excluded. A posting dated outside it is left out of the report and of every total, so a register's running total starts again at its begin date.
_Avoid_: Range, window, date filter

**Period expression**:
Text naming a period, an interval or both, such as `2024-03` or `monthly from 2024-01-01 to 2024-07-01`, as a request or a periodic transaction writes it, in the subset of ledger's period expressions ledgerlib reads: dates written in full, as a year or as a year and month. Relative words such as `last month` and month names are refused rather than read against the clock.
_Avoid_: Date expression (ledger's name for one date), query, range

**Interval**:
The length a register groups its postings by, a periodic transaction repeats by, or a budget report gives a block of rows for, such as a week or a month. Each interval starts at the start of its calendar unit, weeks on Sunday; a periodic transaction that begins within one has a first interval from that day.
_Avoid_: Bucket, frequency, granularity, period (that is the span)

**Depth**:
How many segments of an account name a report shows. A deeper account is folded into its ancestor at that depth, which takes its amounts.
_Avoid_: Level, collapse

**Payee pattern**:
A regular expression searched within a transaction's payee, read with the same rules as an account pattern except that a `|` is refused, because ledger reads what follows it as an account pattern. It selects whole transactions, so every posting of a matching transaction is reported, whatever its account, unless account patterns narrow them.
_Avoid_: Payee filter, description pattern

**Pattern group**:
Account patterns or payee patterns written inside one pair of brackets on one side of `and`, as in `( Food Transport ) and @Shop`, any one of which may match. Without the brackets ledger's `and` joins only the two patterns beside it, so a request with several account patterns and several payee patterns is written as two pattern groups.
_Avoid_: Bracket group, sub-expression, pattern list

**Sort key**:
A name a report orders its rows by, such as `date`, `amount` or `total`, written as ledger writes it, with a leading `-` for descending order. Rows that tie keep their journal order.
_Avoid_: Sort field, order by, sort expression

**Print report**:
The focus journal's transactions that a report's patterns and period select, printed as ledger input in spliced file order, one blank line apart: each as written, or formatted when the journal declares a formatter style. An account pattern or a payee pattern selects whole transactions, so every posting of a selected transaction is printed, each under its account as written. It prints no directive, comment, include line or frontmatter, so ledger may read the printed transactions differently from the journal, such as when a balance assertion counts on a transaction the selection leaves out. Its rows are the printed transaction rows of the transactions it prints.
_Avoid_: Export, dump, reprint, transactions listing (that is the transactions report)

**Report query**:
What a report function reads beside the run result: the selection of postings, by period, payee patterns and account patterns, the depth, the sort keys and the measure, each posting's amount or its cost basis. A register grouped by an interval also reads the interval. The orchestrator builds one from a request's patterns and flags.
_Avoid_: Query (alone), filter, request (that is what a caller sends)

**Report row**:
One part of a report as plain data, carried in the response beside the report's text so that a program reads the report without parsing it. Each row has a kind: an account row or a total row of a balance report, a posting row or a period row of a register, budget account rows and budget total rows of a budget report, a lot row, a disposal row and a realised gain row of the lots report, an as-of row and placement rows of the instruments report, a transaction row of the transactions report, or a printed transaction row of the print report. A program picks rows by kind, never by position. A row from one transaction points to the journal by that transaction's uuid alone, null when it has none; only a transaction row also carries its transaction place. Its amounts are a commodity and a plain decimal quantity with no display grouping, whatever the commodity style, carried in full when its decimals end, so a row holds at least the digits its text shows and may hold more, and otherwise rounded at the decimals cap with its row fraction beside it; a transaction row carries each amount exactly as written and never a fraction. Null stands for a value that is unknown or absent, such as a lot without a cost.
_Avoid_: Record, line, result, row (alone)

**Account row**:
An account a balance report shows, with its full name, its depth in the printed tree and its total.
_Avoid_: Balance line, account line

**Total row**:
The total of every account a balance report reads, shown after its account rows.
_Avoid_: Grand total line, footer

**Balance fold**:
Each account's exact totals, per commodity, of the postings a balance report's query selects by its period, its payee patterns and its measure, before its account patterns, depth, sort and flat list are applied. From the second balance of a run result on, the balance report keeps the four it used last, each folded for every account of its selection, so another balance over the same selection in that run reads no posting, and they go when the run result goes. A run's first balance folds only the postings it shows and keeps nothing.
_Avoid_: Memo, cache (alone), interim sums, balance cache

**Posting row**:
A posting a register shows, with its transaction's date, payee and uuid, its account, its amount and the running total after it.
_Avoid_: Register line, entry row

**Period row**:
The sum of one account's postings within one interval, as a register grouped by an interval shows it, with the interval's begin and end and the running total after it.
_Avoid_: Subtotal row, bucket row

**Budget report**:
A report of each budgeted account's actual amount beside its budget over a period, with the difference, the actual less the budget, and the actual as a percent of the budget, rounded half to even. With a period it covers exactly that period; without one, the focus journal's first to last transaction, each periodic transaction aligned to its own interval. Each periodic transaction budgets its amounts on the first day of each of its intervals, so a yearly one falls whole in its first month.
_Avoid_: Forecast (ledger's projection of a budget forward), envelope, plan report

**Budgeted account**:
An account a periodic transaction of the focus journal names, whatever that transaction's span and whatever the account patterns select. A posting to it or to one of its sub-accounts counts against it, or against the nearest budgeted account above it, and shows only when the account patterns select a periodic posting of that account; the spans set only the budget each block shows.
_Avoid_: Budget account, planned account

**Unbudgeted account**:
An account with postings that neither it nor any account above it is budgeted, whatever the account patterns select. The budget report hides it, adds it with an empty budget, or shows it alone, as asked.
_Avoid_: Unplanned account, other

**Budget account row**:
One account within one interval of a budget report, or within its whole period when no interval is asked for: its full name, its depth in the printed tree, the interval's begin and end, and its actual, budget and difference amounts and its percent, null when the budget is zero or the commodities differ. It sums many transactions, so it carries no uuid.
_Avoid_: Budget line, budget row (alone)

**Budget total row**:
The total of one interval's accounts in a budget report, or of its whole period, with the columns of a budget account row.
_Avoid_: Budget footer, grand total

**Lot row**:
An open lot as the lots report shows it: its account, commodity, open quantity, lot price, cost basis of the open units, date and note, with the uuid of the transaction that opened it.
_Avoid_: Holding row, position row

**Disposal row**:
A disposal as the lots report shows it: its date, account, commodity, quantity, proceeds, cost basis and realised gain, the uuid of the transaction that closed the lot, and the lot it closed, named by the uuid of the transaction that opened it, its date, lot price and note.
_Avoid_: Sale row, closing row

**Realised gain row**:
The last row of the lots report: the known realised gains summed per commodity, and how many disposals were left out because their gain is unknown.
_Avoid_: Gain total row, summary row

**As-of row**:
The first row of the instruments report: the date its placements are reported at, which the request's `now` or the orchestrator's clock supplied.
_Avoid_: Header row, date row

**Placement row**:
A placement as the instruments report shows it: its account, its instrument's kind and maturity, its date, the date it closed when it has, its open units, principal, accrued interest, value, maturity value and what it has earned, with the uuid of the transaction that opened it.
_Avoid_: Statement row (the plugins' `PlacementStatement` type is the instruments plugin service's figures for one placement, not a row), instrument row

**Transaction row**:
A transaction as the transactions report lists it and a write answers it: the fields a write takes, each amount exactly as written, with its uuid, its place, what it holds beyond the fields a write took at first, and what a replace loses even when it is given every field.
_Avoid_: Entry row, record

**Transaction place**:
Where a transaction sits, as a transaction row names it: the address of its part, absent for a journal given inline, its first line there, and its include chain when that part is not the top part, named `address`, `line` and `includedFrom` as a line issue names them. It names the transaction in the answer it came in; an edit above it in its part moves it. Only a transaction row carries one: every other report row points to the journal by its transaction's uuid alone, and a program takes that uuid to the transactions listing to find the place.
_Avoid_: Row place (no other row has one), location (that is what `tables.locate` answers), position, source

**Printed transaction row**:
A transaction the print report prints, as plain data: the fields of its transaction row without the transaction place, so it names its transaction by uuid alone, as every report row but the transaction row does.
_Avoid_: Transaction row (that one carries the place), print row

**Row fraction**:
The exact value of a report row's amount whose decimals never end, carried beside its rounded decimal as `fraction`: a `numerator` and a `denominator` in lowest terms, each as text, the sign on the numerator. Present only when the decimal was rounded, so its presence marks a decimal that is not exact. It has no cap on its size.
_Avoid_: Ratio, rational (that is the code's exact number type), exact value (alone)

**Decimals cap**:
The decimal places a report row's amount is rounded to when its decimals never end, set for every surface by the config file's `#ledgerlib config decimals-max <n>` line, or by `decimalsMax` in a config built in code: a whole number from 0 to 18, and 5 when unset. Never fewer than the places the text shows for the commodity, so the places used are the larger of the two, rounded half away from zero, as the text rounds; the amount's fraction then gives the exact value. A value whose decimals end is never cut: it is carried in full whatever the cap. Whether an account or a period appears is still decided by the value the text shows, so a row may hold a value the text shows as zero.
_Avoid_: Precision (that is the commodity style's), rounding, scale

**Page**:
The part of a report's rows a request asks for with an offset and a limit, from a report that gives its rows a page at a time: the transactions report, the print report, the register and the lots report. It holds the whole report's rows from the offset on, at most the limit of them, counted from the end when the offset is negative, and the part of the report's text those rows were rendered into, so the pages of a report joined in order are the whole report. A limit is at most 10,000 rows. The answer gives the row count beside it. A journal that changed between two pages shows as a new version in the answer, as for any request.
_Avoid_: Chunk, batch, slice, window, cursor

**Register index**:
What the register keeps on the run result for one request asked a page at a time: how many rows it shows, the running total at the first position after every thousand rows, and for a sorted register the order of its rows, or for one by interval where each interval starts. The first page of the request builds it; a later page starts from the running total nearest it. It is named by every word of the request but the moment given with `--now`, and by the decimals cap, each journal keeps the four used last, and it goes with the run result, as the balance folds do.
_Avoid_: Cache (alone), cursor, page index

**Row count**:
How many rows the whole report has, given beside a page of it, so a program knows how many pages there are and where the last one starts.
_Avoid_: Total (that is a sum of amounts), length, size

### Surface vocabulary

**Surface**:
A way ledgerlib is offered to a person or a program, such as the command-line tool or the MCP server. Every surface answers through the orchestrator and adds no accounting of its own.
_Avoid_: Frontend, client (that is what calls a surface), interface (alone)

**Orchestrator**:
The in-process package the command-line tool and the MCP server sit on: it opens journals through a journal store, runs the core and the plugins over them and keeps the most recent run result, answers requests in a response, and makes version-checked writes, taking runs and writes one at a time in the caller's process. It keeps no job queue of its own and sends nothing over a network. It is the one interface every surface calls to validate a journal set, run one of its reports or write to one of its journals, and to list the rules and plugins in use and the addresses of the journals its store holds; every surface is a thin client over it. Plugins provide plugin services during a run, and the orchestrator brings them together to answer requests. It is built from a journal store, a config and a clock, and adds no accounting of its own. It was named the api before, in `@ledgerlib/api`, and records written before the rename use that name.
_Avoid_: api, service, engine, host, gateway, session, workspace

**Request**:
What a caller asks the orchestrator for: the command, the journal set as addresses or inline source with the focus journal first, and the command's patterns and flags.
_Avoid_: Query, call, job

**Response**:
The one JSON shape every orchestrator answer takes, on every surface, for a report, a listing and a write alike: whether it succeeded, the command, its text and its rows, with the row count when it answers a page, its diagnostics, each line issue with its journal, the journal's address when the store holds it, line and column, then each request issue that stopped the request, and every journal the request names, each with its address and, once read, its version. A successful write's response also says what it wrote: the address, the journal's version after the call, and whether it changed anything. A surface that needs more than the response names its own type `<Surface>Response`, such as a future `McpResponse` or `HttpResponse`, which extends `Response` with fields beside the response's top-level fields, never reuses their names and never nests the response under a key. The transport keeps its own details, such as the HTTP status line or the JSON-RPC wrapper, and a protocol's own message keeps its protocol's name, as the JSON-RPC response does.
_Avoid_: Envelope (that is envelope budgeting), result (alone), payload, output

**Journal source**:
Where the orchestrator reads journals from by address, without writing them: what the command-line tool gives the orchestrator. A journal store is a journal source that can also be written.
_Avoid_: Read-only store, reader

**Journal store**:
Where the orchestrator reads and writes journals by address: a folder on disk, memory, or a remote store. Each read gives the journal's text and a version, a short token that changes whenever the text does, each write replaces the text only while the journal is still at its expected version, and the store lists the addresses of the journals it holds. A store that refuses says why with a code: nothing at the address, an address it refuses, a journal it cannot read or will not write, a moved version, or its own failure; a refused write wrote nothing. The store also resolves an include line into the addresses of the parts it reads, within the store's space, or refuses the line with a reason. Only a store knows files: the core, the plugins, the orchestrator and the store package manipulate text and never import Node.js or the file store. What every store must do, its types, refusals, include path grammar, version token and contract cases, is the package `@ledgerlib/store`, beside the memory store.
_Avoid_: Filesystem (for the general case), repository, backend, storage

**Address**:
What a journal store names a journal by, such as `personal.journal` in the file store or `kv:household` in another. The store alone decides what an address means: the file store reads it as a path inside its folder, and resolves an include line's path against the address of the part that holds it. A store gives each journal it holds one canonical address, the one its `read` answers with and its include resolution gives, so that two spellings of one journal compare equal. The orchestrator compares addresses and never reads one as a path.
_Avoid_: Path (for the general case), key, location, ref

**Expected version**:
The version a write was computed from, of the one part it changes: the one its read gave, or the one the caller names because it read that part at that version, or none when it creates the part. The store writes only while the journal is still at it, and the orchestrator refuses a write whose caller named a version the journal has moved from.
_Avoid_: Etag, revision, base version

**Moved version**:
A journal whose version is no longer the expected one when a write reaches the store, because something else wrote it since it was read. The store refuses that write rather than save over the change. A store says which writers it checks: the file store checks every ledgerlib process through the write lock, and catches any other program only at its last version check.
_Avoid_: Conflict (alone), stale write, race

**Write lock**:
The file a file store holds beside a journal, `.<name>.lock`, from its last version check until the new text is in place, so two ledgerlib processes writing one journal take turns. It records its owner's identity. A lock is stale, and taken over, when an owner on the same machine is gone, or when an owner on another machine made it more than a minute ago; a lock whose owner on the same machine still runs is never taken over.
_Avoid_: Mutex, lockfile (as one word), lease

**Run result**:
What a run settles: the journal set parsed, loaded, annotated and validated, with its diagnostics and plugin services, ready for any report to read.
_Avoid_: Run state, session, snapshot

**Run result cache**:
The orchestrator's memory of the most recent run result, kept by the caller and never by a plugin. One orchestrator keeps it for its own config, plugins and ledgerlib version, keyed by each journal's name and its address and version, or its inline text. A hit runs only the report; a miss pays the full parse and run.
_Avoid_: Result cache (that names a store of finished results across runs, the run store, which is not planned), memo, warm state

**MCP server**:
The surface that offers the orchestrator to an agent over the Model Context Protocol, as tools and resources.
_Avoid_: Agent server, daemon, MCP (alone)

**Tool**:
One command the MCP server offers an agent: `validate`, `balance`, `register`, `lots` or `instruments`, each taking a request, `transactions`, which lists the focus journal's transactions as rows with their uuids, `journal_addresses`, which lists the addresses of the journals the journal store holds, or a write tool. Every tool answers with a response, and its annotations say whether it only reads and whether repeating it is safe.
_Avoid_: Function, action, endpoint

**Write tool**:
A tool that changes the focus journal: `append_transaction`, `replace_transaction`, `declare_account`, `declare_commodity` or `assign_uuids`. Each call changes exactly one part of it, which the answer names: a replace the part holding the uuid, an append the part it names or else the top part, a declaration the part where ledger --pedantic needs it, and `assign_uuids` the part it names or else the one part missing uuids. It takes typed fields and, optionally, an expected version, writes ledger syntax in the journal's formatter style, and first runs the journal set with the change in every journal that reads that part, refusing it when the changed journal would have an error line issue or the version has moved. Every write tool is safe to repeat except `append_transaction` without a uuid: declaring a name already declared just as the tool would write it succeeds and writes nothing, while a name declared with more, such as a comment or a sub-directive, is refused; `replace_transaction` with the fields the transaction already has writes nothing; and `append_transaction` given a uuid writes nothing when that transaction is already there and refuses a different transaction under that uuid.
_Avoid_: Edit tool, mutation, command (alone)

**Resource**:
A read-only listing the MCP server offers an agent by URI: the rule listing, `ledgerlib://rules`, the plugins in use, `ledgerlib://plugins`, and the addresses of the journals the journal store holds, `ledgerlib://journal-addresses`. Each answers with a response whose rows are the listing. A resource URI joins words with hyphens, while a tool name joins them with underscores, as `journal_addresses`.
_Avoid_: Document, endpoint

### Compatibility vocabulary

**Conformance test**:
A test that runs a fixture through the released ledger binary and compares its result with ours.
_Avoid_: Oracle, differential test, golden

**Ledger-transparent**:
Said of a journal that ledger reads as the same journal with ledgerlib's additions ignored. Every journal ledgerlib accepts is ledger-transparent.
_Avoid_: Ledger-compatible, ledger-safe

**Rule floor**:
The lowest severity a config may give a rule whose loosening would let ledgerlib read a journal otherwise than ledger without saying so, declared by the plugin or the core that owns the rule. A rule floored at error is one where ledgerlib would read the postings themselves otherwise, such as their amounts, commodities, accounts or parts; one floored at warning is one where the postings read the same and only a value or a budget ledgerlib cannot compute as ledger does would differ. A config line below the floor is refused; a rule with no floor may be turned off.
_Avoid_: Minimum severity, locked rule, unloosenable rule

**Provenance**:
The record of which public document each compatible behaviour was derived from, kept so that no behaviour traces to upstream source code.
_Avoid_: Attribution, credits, sources

### Documentation vocabulary

**Use case**:
One way of keeping accounts from start to finish, kept as a source, `docs/site/use-cases/<slug>.md`, and a folder of the same name beside it holding its journals and its snapshot. The site shows it as a card in the gallery and as its own explorer page, and does not build the source as a page. The source's sections are The journal, Questions, Troubleshooting, What this journal cannot answer and Differences from ledger.
_Avoid_: Guide, tutorial, recipe, use-case page

**Run block**:
A fence whose info string starts with `ledgerlib-run` and an id, holding one `ledgerlib` command as the reader types it, with `exits-1` or `exits-2` when it fails on purpose, `first-line` when only its first line shows, and `warns` when it succeeds with warnings on stderr, which show before its output. The command runs with no shell, in a copy of the folder beside the page that holds the block. In a use case's source, the folder is the use case's, and the explorer shows the command and its output from the snapshot of that run with its lines read. On another docs page in a folder moved to run blocks, the folder is named for the page, the run keeps no lines read, and the page shows the command and its output from the snapshot; a test holds each such snapshot to a fresh run.
_Avoid_: Example, code sample, pasted output

**Journal block**:
A fence whose info string is `ledgerlib-journal` and a journal file of the folder beside it: in a use case's source, the explorer shows the file as it is; on any other docs page, the page shows it.
_Avoid_: Journal excerpt, inline journal

**Question**:
A run block in a use case's Questions or Troubleshooting section, with the `###` heading that names it and the caption of one or two sentences that asks it and reads its answer. The explorer shows one question at a time.
_Avoid_: Step, example

**Snapshot**:
The committed file `runs.snapshot.json` in a use case's folder, or in the folder beside a docs page moved to run blocks: for each run block, its command, exit status, standard output and standard error as the built tool printed them, and, for a use case, the journal lines the run read. The explorer or the page is built from it, and a test proves it equals a fresh run.
_Avoid_: Golden file, fixture, cache

**Lines read**:
The journal entries a run read, kept in its snapshot: the transactions its command selected, the periodic transactions too for `budget`, or the entries its diagnostics name for a run that fails. The snapshot also keeps the lines each report row of the output read. The explorer lights a run's lines read, or one row's when the reader points at it.
_Avoid_: Highlights, source map

**Explorer**:
A use case's own page, `/use-cases/<slug>`: its questions as tabs, the chosen one's caption, command and output beside the journal it reads with its lines read lit, or one output row's when the reader points at, focuses or chooses it, then what its journal cannot answer and its differences from ledger. Without a script, every question stands one under another.
_Avoid_: Playground, demo, trace, walkthrough

**Gallery**:
The page `/use-cases/` that shows a card for each use case, with its title, summary, commands and whether it is covered fully or partly.
_Avoid_: Index, overview, catalogue

## Naming

Exported names in code follow these rules, so that a reader who knows them can guess a name. Every exported function belongs to one of these families:

- `define*` declares an identity: a config, a plugin, a column, a plugin service or plugin options. Each gives the value the rest of the code names it by: `defineService` gives a `ServiceKey`, `defineColumn(table)` a function that gives that table's `ColumnKey`s, `defineOptions` an `OptionsDefinition`, `definePlugin` a `Plugin` and `defineConfig` a `Config`.
- `create*` builds an object or a function with behaviour, often with state of its own, as `createHost`, `createOrchestrator` and `createAccountMatcher` do.
- A function named for a value type, in lower camel case, builds that value from its arguments, as `balanceQuery()` builds a `BalanceQuery`, `postingQuery({ accounts })` a `PostingQuery` and `periodQuery({ accounts, interval })` a `PeriodQuery`.
- `build*` assembles a value from parts that were read, as `buildConfig` assembles a `Config` from a config file's lines and the plugins it imports.
- `parse*` turns text into a value, or `undefined` when the text cannot be read, as `parseAmount` does; `parse` itself turns a journal's source into its tables and diagnostics.
- `read*` returns a value with its diagnostics or issues, and never throws for bad input, as `readJournalOptions` returns diagnostics and `readConfigFile` returns issues. Its result's type is named `*Read`, as `JournalOptionsRead` and `ConfigRead` are.
- `load*` reads files, and `import*` loads code, as `loadConfig` and `importInstalledPackage` do. Only `@ledgerlib/fs-node` has either: the core, the plugins, the orchestrator and the store are not tied to a filesystem.
- `split*` separates a request's words into its parts, and throws `ReportArgsError` for words it refuses, as `splitFilterArgs` and `splitPayeePatterns` do.
- `*Of` derives a fact from a value it is given and changes nothing, as `columnsOf`, `amountGapOf` and `tagsOfComment` do; `*OfRow` reads it from a row of the tables it is given, as `amountOfRow` does. It differs from a function named for a value type, which builds that value: so the formatter's readers are `amountGapOf` and `lineIndentOf`.
- `format*` lays out a value or a journal as ledger writes it, by its commodity style or formatter style, as `formatAmount` and `formatJournal` do.
- `is*` answers yes or no about a value, as `isJournalName` does.
- `check*` throws when it refuses a value, as `checkWellFormedText` does.
- `*Message` gives the one wording of a message that several places print, as `movedVersionMessage` does.
- A verb that names its object does that one thing to it: `assignUuids` adds a uuid to each transaction without one, `summariseBalances` totals each account, `joinPatternWords` joins patterns back into a request's words, `packDate` and `unpackDate` pack a date into a column's number and back, and `locate` finds an offset's line and column.
- A plain verb names arithmetic on values, as `addAmounts`, `compareAmounts` and `negateAmount` do.
- Inside the packages only: `render*` turns a report into text, and `find*` looks for something that may be absent and gives `undefined` when it is.

`Config` names what the host runs and `Settings` a surface's own values, in code as in this glossary. The orchestrator's `TransactionFields` and `PostingFields` keep their names: they are the typed fields a write tool takes.
