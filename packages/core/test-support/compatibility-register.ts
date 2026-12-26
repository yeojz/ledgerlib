/** One entry of the compatibility register and what proves it. */
export type RegisterEntry = {
  /** The `{#id}` of the entry's heading on `docs/site/reference/compatibility.md`. */
  readonly anchor: string;
  /** Fixtures, relative to the repository root, that show the difference, or the refusal ledger shares. */
  readonly fixtures: readonly string[];
  /** The whole Behaviour cell of each PROVENANCE.md row behind the entry, so any edit to it is caught. */
  readonly provenanceBehaviours: readonly string[];
};

/** The section listing the mistakes ledger refuses too, which is not a difference entry. */
export const sharedRefusalsAnchor = "refused-by-both";

/** Sections a page may link instead of an entry, for what ledger lacks or ledgerlib lacks outright. */
export const sectionAnchors: readonly string[] = ["what-the-extensions-add", "not-implemented"];

/**
 * The site path a page under `docs/site` is linked by, such as `/features/periods`, from its
 * file path relative to that folder in the platform's own separators.
 */
export function sitePath(file: string): string {
  return `/${file.split("\\").join("/").replace(/\.md$/, "")}`;
}

const invalid = "packages/core/fixtures/invalid/";
const pluginFixtures = "packages/plugins/conformance/fixtures/";

/** Kept here rather than on the page, so the page stays in plain words for its readers. */
export const registerEntries: readonly RegisterEntry[] = [
  {
    anchor: "every-mistake-in-an-entry",
    fixtures: [`${invalid}recovery-two-errors-in-one-entry.journal`],
    provenanceBehaviours: [
      "Recovery at entry boundaries: an entry that cannot be read is reported and set aside, and reading resumes at the next blank line or line that is not indented; every bad entry of a journal is reported in one run, at the line of the entry or of the posting that failed, and every other entry reads as it would in the same journal without the bad ones",
    ],
  },
  {
    anchor: "exit-status",
    fixtures: [
      `${invalid}recovery-adjacent-entries.journal`,
      `${invalid}recovery-several-entries.journal`,
    ],
    provenanceBehaviours: [
      "Recovery at entry boundaries: an entry that cannot be read is reported and set aside, and reading resumes at the next blank line or line that is not indented; every bad entry of a journal is reported in one run, at the line of the entry or of the posting that failed, and every other entry reads as it would in the same journal without the bad ones",
    ],
  },
  {
    anchor: "unknown-word-with-indented-lines",
    fixtures: [],
    provenanceBehaviours: [
      "A line starting with a word ledger does not know, followed by indented lines: ledger ignores the word's line and reports the first indented line",
    ],
  },
  {
    anchor: "line-that-begins-nothing",
    fixtures: [`${invalid}garbage-line.journal`],
    provenanceBehaviours: [
      "A line starting with a character that begins no entry, such as `?`, `)`, `&` or `>`: ledger skips it without a message",
    ],
  },
  {
    anchor: "lines-after-an-unbalanced-transaction",
    fixtures: [],
    provenanceBehaviours: [
      "Indented lines after a blank line that follows a transaction ledger cannot balance are skipped by ledger without a message",
    ],
  },
  {
    anchor: "dates",
    fixtures: [],
    provenanceBehaviours: [
      "Dates in `YYYY-MM-DD` or `YYYY/MM/DD`, a real calendar date including leap years, year 1400 to 9999",
    ],
  },
  {
    anchor: "virtual-postings",
    fixtures: ["docs/site/use-cases/shared-expenses/virtual.journal"],
    provenanceBehaviours: [
      "A posting account opening with `(`, `[`, `*` or `!` is a virtual posting or posting state, which ledgerlib does not support",
    ],
  },
  {
    anchor: "balance-assertions",
    fixtures: [
      `${invalid}posting-with-assertion.journal`,
      "docs/site/use-cases/everyday-ledger/assert.journal",
    ],
    provenanceBehaviours: [
      "A balance assertion or a balance assignment, an `=` and an amount after a posting's amount or in its place, is refused",
    ],
  },
  {
    anchor: "automated-transactions",
    fixtures: [],
    provenanceBehaviours: [
      "A line that opens with `=` is an automated transaction, which is refused as `syntax/unexpected-text` with its indented lines",
    ],
  },
  {
    anchor: "other-metadata-forms",
    fixtures: [],
    provenanceBehaviours: [
      "The `tags` plugin reads every tag a transaction or posting comment writes: a comment starting `Key: value` is a value tag whose value runs to the end of the comment; `Key:: value` is a typed tag, read when its value is one quoted string and otherwise an expression kept as written; a bare `Key:` or `Key::` is a tag with no value; otherwise the comment's first whitespace-separated word that opens and closes with a colon is a group giving tags with no value, empty parts skipped, and later groups are plain text; keys compare in any casing",
      "A `Key::` typed tag whose value is one string in double or single quotes, followed by nothing but whitespace, has the text inside the quotes as its value: `\\\"` and `\\'` stand for the quote, `\\\\` for a backslash, `\\b \\f \\n \\r \\t \\v` for those control characters, and a backslash before any other character for that character; inner whitespace is kept",
    ],
  },
  {
    anchor: "unknown-directives",
    fixtures: [],
    provenanceBehaviours: [
      "An unknown unindented keyword line is a directive the core does not interpret",
    ],
  },
  {
    anchor: "unclosed-comment-block",
    fixtures: [],
    provenanceBehaviours: [
      "Block comment: `comment` or `test` [argument] ... `end comment` or `end test`; a closer is an unindented line starting with either closer word, contents ignored; a closer with no open block is a syntax error",
      "A `comment` block left open at the end of a part ends with the part, so the entries after the include line are read",
    ],
  },
  {
    anchor: "indented-ledgerlib-line",
    fixtures: [],
    provenanceBehaviours: [
      'An indented `#ledgerlib` line under a transaction is a posting to an account of that name, silent when every other posting has an amount, and an indented one at the top of a file or after a top-level comment line is "Unexpected whitespace at beginning of line"',
    ],
  },
  {
    anchor: "byte-order-mark",
    fixtures: [
      "packages/core/fixtures/accepted/42-byte-order-mark-comment.journal",
      "packages/core/fixtures/invalid/byte-order-mark-one-word.journal",
    ],
    provenanceBehaviours: [
      "A byte order mark at the start of a file is not stripped: ledger reads the first line as a directive named by its first word, the mark included, which it ignores when an argument follows and refuses as requiring an argument when none does, so a marked `account` line or transaction header is lost without a message and a marked one-word comment line is refused",
    ],
  },
  {
    anchor: "print-layout",
    fixtures: [],
    provenanceBehaviours: [
      "The print report prints the focus journal's transactions in spliced file order, one blank line apart, with no directive, periodic transaction, comment, `P` line, include line or frontmatter; an account pattern or a payee pattern selects whole transactions and every posting of a selected transaction is printed; `and` and brackets join them; `-b`, `-e` and `-p` select by transaction date, the end excluded; a transaction with no amount other than zero, or with no postings, is left out; `--raw` prints each transaction as written",
    ],
  },
  {
    anchor: "print-interval",
    fixtures: [],
    provenanceBehaviours: [
      "The print report refuses an interval, given as a flag or in a period expression, and `-S`, `--depth`, `--flat`, `-V`, `-X`, `-B` and `--now`",
    ],
  },
  {
    anchor: "posting-date-and-payee",
    fixtures: [],
    provenanceBehaviours: [
      "The print report prints the focus journal's transactions in spliced file order, one blank line apart, with no directive, periodic transaction, comment, `P` line, include line or frontmatter; an account pattern or a payee pattern selects whole transactions and every posting of a selected transaction is printed; `and` and brackets join them; `-b`, `-e` and `-p` select by transaction date, the end excluded; a transaction with no amount other than zero, or with no postings, is left out; `--raw` prints each transaction as written",
      "`--begin DATE` (`-b`) and `--end DATE` (`-e`) on `balance` and `register` keep postings dated on or after the begin date and before the end date; a date written as a year, a year and month, or in full means its first day; each replaces the matching bound of `--period` whatever their order; the register's running total starts again at the begin date",
      "An argument written `@PATTERN` matches the payee of each transaction, case-insensitively by the account pattern rules, with a space, tab, LF or CR skipped before the `@` and after it, so ` @Grocer` and `@ Grocer` read as `@Grocer`, and selects every posting of a matching transaction; several payee patterns are or-ed; account patterns and payee patterns joined by one `and`, in either order, select postings matching both, with several patterns on one side written as a pattern group; the balance report takes account and payee patterns as the register does; the orchestrator's `patterns` and `payees` fields, and the MCP tools', are written as those words, so a posting is read when its account matches any of `patterns` and its payee any of `payees`",
    ],
  },
  {
    anchor: "printed-layout",
    fixtures: [
      `${pluginFixtures}format/payee-spaces.journal`,
      `${pluginFixtures}format/one-space-amount.journal`,
      `${pluginFixtures}format/cost-and-lot.journal`,
      `${pluginFixtures}format/notes-and-blanks.journal`,
    ],
    provenanceBehaviours: [
      "Formatting changes only blanks ledger does not read: the indent of posting and note lines, the gap before a posting amount, which never drops below two spaces because one space joins the amount to the account's name, single spaces between a header's date, status, code and payee, blanks at the ends of those lines, and runs of blank lines between entries; ledger reads the formatted journal as the original",
    ],
  },
  {
    anchor: "declaration-lines",
    fixtures: [
      `${pluginFixtures}accounts/account-alias.journal`,
      `${pluginFixtures}accounts/account-payee.journal`,
      `${pluginFixtures}commodities/commodity-alias.journal`,
    ],
    provenanceBehaviours: [
      "`alias` and `payee` lines under an `account` directive, and `alias` under a `commodity` directive, are refused",
    ],
  },
  {
    anchor: "european-numbers",
    fixtures: [
      `${invalid}undeclared-decimal-comma.journal`,
      `${invalid}undeclared-decimal-comma-grouped.journal`,
    ],
    provenanceBehaviours: [
      "Numbers: groups of exactly three digits, each after a comma, following a one-to-three digit lead, and an optional `.` fraction with at least one digit",
    ],
  },
  {
    anchor: "decimal-comma-line",
    fixtures: [
      `${invalid}decimal-comma-after-amount.journal`,
      `${pluginFixtures}commodities/decimal-comma-after-format.journal`,
      `${invalid}decimal-comma-and-full-stop-tag.journal`,
      `${invalid}decimal-comma-irregular-group.journal`,
      `${invalid}full-stop-tag-comma.journal`,
      "packages/orchestrator/conformance/fixtures/include/decimal-comma-in-part/main.journal",
      "packages/orchestrator/conformance/fixtures/include/decimal-comma-after-include/main.journal",
    ],
    provenanceBehaviours: [
      "A line holding only `--decimal-comma`, blanks after it allowed, in a journal's frontmatter, before the root file's first entry other than a comment or comment block and so before any amount and any include line, reads every amount of the journal and its parts with `,` before the decimals and `.` between groups of exactly three digits after a one-to-three digit lead; a `.` before decimals, a `,` between groups and groups of other widths are refused",
    ],
  },
  {
    anchor: "decimal-comma-default",
    fixtures: [],
    provenanceBehaviours: [
      "A journal that declares no number format is read with the config file's `#ledgerlib config decimal-mark`, or with a decimal comma under the command-line tool's `--decimal-comma`, and each one read with a decimal comma this way is warned to add the line",
    ],
  },
  {
    anchor: "decimal-comma-rows",
    fixtures: [],
    provenanceBehaviours: [
      "Report rows, `--json` and the MCP server give quantities as plain decimals with a full stop and no groups, whatever a journal's number format; report text writes amounts in the journal's marks",
    ],
  },
  {
    anchor: "quoted-commodities",
    fixtures: [],
    provenanceBehaviours: [
      'An unquoted commodity contains no whitespace, digits, control characters or `. , ; : ? ! - + * / ^ & \\| = < > [ ] ( ) { } @ ~ "`',
    ],
  },
  {
    anchor: "rounding-ties",
    fixtures: [],
    provenanceBehaviours: ["Rounding to display precision is to the nearest, ties away from zero"],
  },
  {
    anchor: "text-after-a-format",
    fixtures: [],
    provenanceBehaviours: [
      "A format written in another commodity or in none, and a format that is not an amount, are errors",
    ],
  },
  {
    anchor: "periodic-period-forms",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic transaction's period is an interval of `daily`, `weekly`, `monthly`, `quarterly` or `yearly`, optionally with `from`, `since`, `to`, `until` or `in` and a date written as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, read in any case",
    ],
  },
  {
    anchor: "periodic-without-interval",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic transaction's period must name an interval: `~` alone, a date alone such as `~ 2024-02`, or bounds alone such as `~ from 2024-02 to 2024-04` are refused",
    ],
  },
  {
    anchor: "periodic-annotated-posting",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic posting carries only its amount: a cost or a lot annotation on it is refused",
    ],
  },
  {
    anchor: "periodic-empty-posting",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic transaction whose only posting leaves out its amount is refused; a posting filled with zero, or a lone posting of zero, is read",
    ],
  },
  {
    anchor: "periodic-unfillable-posting",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic transaction must balance: its amounts add up to zero, or one posting leaves out its amount and takes up the difference, and a second posting without an amount is refused, whether or not a budget report reads it",
    ],
  },
  {
    anchor: "periodic-two-commodities",
    fixtures: [],
    provenanceBehaviours: [
      "A periodic transaction must balance: its amounts add up to zero, or one posting leaves out its amount and takes up the difference, and a second posting without an amount is refused, whether or not a budget report reads it",
    ],
  },
  {
    anchor: "budget-period",
    fixtures: ["packages/plugins/conformance/fixtures/budget/unplanned.journal"],
    provenanceBehaviours: [
      "The budget report's period: with a period it covers exactly that period; without one, each periodic transaction is aligned to its own interval over the focus journal's first to last transaction, extended to `--now` only when it is given, and the report covers their union; with nothing budgeted, `--add-budget` and `--unbudgeted` cover the first transaction to the day after the last, extended to the day after `--now` when it is later, and a bound asked for replaces its side",
      "`ledgerlib budget` reads `-p` and `--period`, `-b` and `--begin`, `-e` and `--end`, `--now`, `-D` and `--daily`, `-W` and `--weekly`, `-M` and `--monthly`, `--quarterly`, `-Y` and `--yearly`, `--depth` and `--flat` as ledger's `budget` command reads them",
    ],
  },
  {
    anchor: "budget-folding",
    fixtures: [
      "packages/plugins/conformance/fixtures/budget/nested.journal",
      "packages/plugins/conformance/fixtures/budget/nested-dining-first.journal",
      "packages/plugins/conformance/fixtures/budget/spans.journal",
      "packages/plugins/conformance/fixtures/budget/dining.journal",
      "packages/plugins/conformance/fixtures/budget/dining-first.journal",
      "packages/plugins/conformance/fixtures/budget/deeper-first.journal",
      "packages/plugins/conformance/fixtures/budget/straddle.journal",
      "packages/plugins/conformance/fixtures/budget/mid-month.journal",
      "packages/plugins/conformance/fixtures/budget/inactive.journal",
      "packages/plugins/conformance/fixtures/budget/nested-fruit.journal",
      "packages/plugins/conformance/fixtures/budget/parent-first.journal",
    ],
    provenanceBehaviours: [
      "An account is budgeted when a periodic transaction names it, in any period and whatever the account patterns select; a posting counts against the nearest of its account and its ancestors that a periodic transaction names, whatever that transaction's span, which sets only the budget each block shows, and shows only when the account patterns select a periodic posting of that account; the postings with no named account at or above them are hidden, added with an empty budget under `--add-budget`, or shown alone under `--unbudgeted`",
    ],
  },
  {
    anchor: "budget-intervals",
    fixtures: [],
    provenanceBehaviours: [
      "The budget report gives a block of rows per interval under `--daily`, `--weekly`, `--monthly`, `--quarterly` or `--yearly`, each the report ledger prints for that interval alone",
      "`ledgerlib budget --add-budget` shows the accounts no budget names beside the budgeted ones, against a budget of 0, and `--unbudgeted` shows them alone; with no periodic transaction both show every account against a budget of 0",
      "`ledgerlib budget` refuses `-V`, `-X`, `-B`, `-S` and a payee pattern; the `balance` and `register` commands take no budget flag, and ledgerlib has no forecasting and no budget format",
    ],
  },
  {
    anchor: "budget-percent",
    fixtures: [],
    provenanceBehaviours: [
      "The budget report's columns: for each budgeted account, the actual amount, the budget, the difference, the actual less the budget, and the actual as a percent of the budget; a parent's columns sum its children's, and a total follows",
    ],
  },
  {
    anchor: "budget-flags",
    fixtures: [],
    provenanceBehaviours: [
      "The budget report folds accounts below `--depth` into their ancestor and lists accounts with amounts of their own by their full names under `--flat`",
      "The budget report gives a block of rows per interval under `--daily`, `--weekly`, `--monthly`, `--quarterly` or `--yearly`, each the report ledger prints for that interval alone",
    ],
  },
  {
    anchor: "unfillable-posting",
    fixtures: [],
    provenanceBehaviours: [
      "A posting without an amount cannot be filled when the other amounts sum to zero in every commodity, two or more commodities are written and one written amount is itself zero",
    ],
  },
  {
    anchor: "inferred-cost",
    fixtures: ["docs/site/use-cases/travel-currencies/card.journal"],
    provenanceBehaviours: [
      "A posting balances at its weight: its lot price times its quantity when the lot price is in the cost's commodity or there is no cost, otherwise its cost (`@` times the quantity, `@@` signed as the quantity), otherwise its amount; an elided posting is filled with the negated weights",
    ],
  },
  {
    anchor: "exact-comparison",
    fixtures: [],
    provenanceBehaviours: [
      "A transaction's amounts must sum to zero in each commodity, compared exactly",
    ],
  },
  {
    anchor: "elided-amount-beside-a-lot-price",
    fixtures: ["docs/site/use-cases/investments/elided.journal"],
    provenanceBehaviours: [
      "A transaction that leaves a posting's amount out while another posting has a lot price and no cost is refused",
    ],
  },
  {
    anchor: "virtual-costs",
    fixtures: [`${invalid}lot-virtual-cost.journal`, `${invalid}posting-with-price.journal`],
    provenanceBehaviours: [
      "`{{PRICE}}` total lot prices, virtual costs `(@)` and `(@@)`, lot value expressions `((...))`, annotations after the cost, a negative lot price and a lot price in the amount's own commodity are refused as unsupported",
    ],
  },
  {
    anchor: "price-without-a-commodity",
    fixtures: [`${invalid}cost-without-commodity.journal`],
    provenanceBehaviours: [
      "Posting cost `@ PRICE` per unit and `@@ PRICE` in total, after the amount, with or without blanks around the marker",
    ],
  },
  {
    anchor: "total-lot-prices-and-value-expressions",
    fixtures: [`${invalid}lot-total-price.journal`, `${invalid}lot-value-expression.journal`],
    provenanceBehaviours: [
      "`{{PRICE}}` total lot prices, virtual costs `(@)` and `(@@)`, lot value expressions `((...))`, annotations after the cost, a negative lot price and a lot price in the amount's own commodity are refused as unsupported",
    ],
  },
  {
    anchor: "lot-details-after-the-cost",
    fixtures: [`${invalid}lot-annotation-after-cost.journal`],
    provenanceBehaviours: [
      "`{{PRICE}}` total lot prices, virtual costs `(@)` and `(@@)`, lot value expressions `((...))`, annotations after the cost, a negative lot price and a lot price in the amount's own commodity are refused as unsupported",
    ],
  },
  {
    anchor: "negative-or-self-priced-lots",
    fixtures: [
      `${invalid}lot-negative-price.journal`,
      `${invalid}lot-price-in-own-commodity.journal`,
    ],
    provenanceBehaviours: [
      "`{{PRICE}}` total lot prices, virtual costs `(@)` and `(@@)`, lot value expressions `((...))`, annotations after the cost, a negative lot price and a lot price in the amount's own commodity are refused as unsupported",
    ],
  },
  {
    anchor: "lot-dates",
    fixtures: [],
    provenanceBehaviours: [
      "Lot annotations `{PRICE}`, `[DATE]` and `(NOTE)` after the amount, each at most once, in any order, before the cost; blanks inside braces are allowed; a note may hold blanks and `;` but not start with `@`",
    ],
  },
  {
    anchor: "plain-lot-price-beside-a-fixated-cost",
    fixtures: [`${invalid}lot-fixated-cost-over-plain-price.journal`],
    provenanceBehaviours: ["Fixated prices `{=PRICE}`, `@ =PRICE` and `@@ =PRICE`"],
  },
  {
    anchor: "fixated-lots-merged",
    fixtures: [],
    provenanceBehaviours: [
      "A fixated price values its posting, under `-V` and `-X` alike, at the quantity times that price, in the price's commodity, and the value is not converted further; exchanging into the amount's own commodity leaves it as it is",
    ],
  },
  {
    anchor: "price-lines",
    fixtures: [`${invalid}price-trailing-text.journal`],
    provenanceBehaviours: [
      "`P DATE [HH:MM:SS] COMMODITY PRICE [; note]` price directive: both date forms, blanks or tabs between fields, any supported amount as the price including a bare number, a sign and a zero, and a `;` note after one space or none",
    ],
  },
  {
    anchor: "price-journals",
    fixtures: [],
    provenanceBehaviours: [
      "Prices are read from the journal and from a price file; a price journal of the set stands for the price file",
    ],
  },
  {
    anchor: "deep-account-chains",
    fixtures: [],
    provenanceBehaviours: [
      "Empty account segments are kept in the account tree and the balance report: `:A`, `A:` and `A::B` are accounts distinct from `A` and `A:B`, and an empty parent prints with an empty label",
    ],
  },
  {
    anchor: "undeclared-accounts",
    fixtures: [
      "docs/site/use-cases/everyday-ledger/typo.journal",
      "docs/site/use-cases/monthly-budget/undeclared.journal",
    ],
    provenanceBehaviours: [
      "The `account` directive declares an account for the postings below it; posting to an account with no declaration above it is reported only when asked for",
    ],
  },
  {
    anchor: "undeclared-tags",
    fixtures: [],
    provenanceBehaviours: [
      "A tag on a transaction or posting that no `tag` directive above it declares in the same case is reported only when asked for",
      "An `account` directive may carry indented `; key: value` metadata lines, such as `; journal: household`",
      "A `; remote: <account>` metadata line on an `account` directive, beside its `; journal:` line, leaves ledger's reading of the journal unchanged",
      "An `; aggregates: <account>` metadata line and several `; journal:` lines on one `account` directive leave ledger's reading of the journal unchanged",
    ],
  },
  {
    anchor: "check-and-assert-lines",
    fixtures: [],
    provenanceBehaviours: [
      "A `tag` directive with a name pre-declares that tag; an indented `check` line under it is accepted, not run, and warned about, and an indented `assert` line is refused",
      "An indented `check` line under an `account` directive is accepted, not run, and warned about, and an indented `assert` line is refused",
    ],
  },
  {
    anchor: "repeated-uuids",
    fixtures: [],
    provenanceBehaviours: [
      "A `; UUID: <value>` line under a transaction's date line, or a typed `; UUID:: \"<value>\"` whose value is one quoted string, is that transaction's identity: the key is read in any casing and the value is any string, compared exactly; two transactions with one value are an error here, because ledger refuses a file where they differ and counts one where their postings are equivalent",
    ],
  },
  {
    anchor: "uuid-tag-forms",
    fixtures: [],
    provenanceBehaviours: [
      "A `; UUID: <value>` line under a transaction's date line, or a typed `; UUID:: \"<value>\"` whose value is one quoted string, is that transaction's identity: the key is read in any casing and the value is any string, compared exactly; two transactions with one value are an error here, because ledger refuses a file where they differ and counts one where their postings are equivalent",
    ],
  },
  {
    anchor: "pattern-syntax",
    fixtures: [],
    provenanceBehaviours: [
      "Register arguments are account patterns: each is a regular expression searched within the full account name, case-insensitively, and several are or-ed; no pattern shows every posting; a parent account is matched by its own name, not its sub-accounts'",
    ],
  },
  {
    anchor: "slow-patterns",
    fixtures: [],
    provenanceBehaviours: [
      "A pattern whose matching grows too complex is matched to the end rather than refused",
    ],
  },
  {
    anchor: "query-language",
    fixtures: [],
    provenanceBehaviours: [
      "Words and symbols of ledger's query language (`not`, `and`, `or`, `payee`, `expr` and the like, `@ % = # / !` anywhere in an account or payee pattern but the `:@:` segment of a resolved posting in an account pattern, `&` anywhere, and `( )` anywhere but around a pattern group beside `and`) are refused rather than matched as text, and the message for a symbol inside a word offers `.` in its place, writing out the replacement only for a pattern without a `[ ]`, inside which a dot matches only a dot; a `\\|` inside a pattern is read as the row on `\\|` says",
    ],
  },
  {
    anchor: "symbols-inside-a-pattern",
    fixtures: [],
    provenanceBehaviours: [
      "Words and symbols of ledger's query language (`not`, `and`, `or`, `payee`, `expr` and the like, `@ % = # / !` anywhere in an account or payee pattern but the `:@:` segment of a resolved posting in an account pattern, `&` anywhere, and `( )` anywhere but around a pattern group beside `and`) are refused rather than matched as text, and the message for a symbol inside a word offers `.` in its place, writing out the replacement only for a pattern without a `[ ]`, inside which a dot matches only a dot; a `\\|` inside a pattern is read as the row on `\\|` says",
    ],
  },
  {
    anchor: "payee-and-account-patterns-together",
    fixtures: [],
    provenanceBehaviours: [
      "An argument written `@PATTERN` matches the payee of each transaction, case-insensitively by the account pattern rules, with a space, tab, LF or CR skipped before the `@` and after it, so ` @Grocer` and `@ Grocer` read as `@Grocer`, and selects every posting of a matching transaction; several payee patterns are or-ed; account patterns and payee patterns joined by one `and`, in either order, select postings matching both, with several patterns on one side written as a pattern group; the balance report takes account and payee patterns as the register does; the orchestrator's `patterns` and `payees` fields, and the MCP tools', are written as those words, so a posting is read when its account matches any of `patterns` and its payee any of `payees`",
    ],
  },
  {
    anchor: "brackets",
    fixtures: [],
    provenanceBehaviours: [
      "The patterns on one side of the one `and` may be a pattern group: one pair of brackets around patterns of one kind, read as any of them matching, so `( Food Transport ) and ( @Shop @Cafe )` selects postings to Food or Transport in transactions paid to Shop or Cafe; a bracket written against the group's first or last word, as in `(Food Transport)`, is read as a separate word, with a space, tab, LF or CR after an opening bracket skipped as before any word, so `( @Rail)` reads as `( @Rail )`",
    ],
  },
  {
    anchor: "vertical-bar",
    fixtures: [],
    provenanceBehaviours: [
      "A `\\|` inside an account pattern splits it into patterns each read on its own, as ledger reads it, without the space, tab, LF or CR ledger skips before each term (a vertical tab or form feed is kept, as ledger keeps it, and whitespace after a term is kept), so a side that is empty, a query word or symbol, or ends in an odd number of backslashes is refused; beside `and` such a pattern is read only inside brackets, and the orchestrator brackets a typed account side holding one; a `\\|` in a payee pattern is refused on every surface, typed `payees` included, and each payee pattern is written on its own",
    ],
  },
  {
    anchor: "blank-patterns",
    fixtures: [],
    provenanceBehaviours: [
      "A `\\|` inside an account pattern splits it into patterns each read on its own, as ledger reads it, without the space, tab, LF or CR ledger skips before each term (a vertical tab or form feed is kept, as ledger keeps it, and whitespace after a term is kept), so a side that is empty, a query word or symbol, or ends in an odd number of backslashes is refused; beside `and` such a pattern is read only inside brackets, and the orchestrator brackets a typed account side holding one; a `\\|` in a payee pattern is refused on every surface, typed `payees` included, and each payee pattern is written on its own",
    ],
  },
  {
    anchor: "depth-zero",
    fixtures: [],
    provenanceBehaviours: [
      "`--depth N` folds every account deeper than N segments into its ancestor at depth N: the balance report shows the ancestor with its whole total, keeping the one-child collapse into `Parent:Child`; the register shows each posting under the folded name and adds up one transaction's postings to each folded account on one row, a sum in several commodities listed one commodity per line and a zero sum hidden, ordered by where each folded account first appears in the journal, in a posting or an `account` declaration, a declaration counting where it stands; with an interval, folded rows of an interval follow the same order",
    ],
  },
  {
    anchor: "flat-with-depth",
    fixtures: [],
    provenanceBehaviours: [
      "`--flat` on `balance` lists each account with selected postings of its own, and a total not zero, by its full name with no indent, its total rolled up from every sub-account as in the tree; an account with no postings of its own is not listed, whatever its total, nor one whose rolled-up total is zero though accounts below it are; accounts keep the tree's order, segment by segment, and `-S` orders the whole list, `account` comparing full names as text; the separator and grand total follow the tree's rules; patterns, payee patterns, dates, `-B`, `-V` and `-X` apply as on the tree; `--flat` may be given more than once",
    ],
  },
  {
    anchor: "parent-own-line",
    fixtures: ["packages/plugins/conformance/fixtures/budget/parent-line.journal"],
    provenanceBehaviours: [
      "Balance report contents: totals roll up the tree; accounts whose total is zero with nothing shown beneath are hidden; a parent with no postings of its own and one shown child merges into it as `Parent:Child`; a shown parent whose total is zero prints `0`",
      "An account is budgeted when a periodic transaction names it, in any period and whatever the account patterns select; a posting counts against the nearest of its account and its ancestors that a periodic transaction names, whatever that transaction's span, which sets only the budget each block shows, and shows only when the account patterns select a periodic posting of that account; the postings with no named account at or above them are hidden, added with an empty budget under `--add-budget`, or shown alone under `--unbudgeted`",
    ],
  },
  {
    anchor: "flat-on-register",
    fixtures: [],
    provenanceBehaviours: [
      "`--flat` on `balance` lists each account with selected postings of its own, and a total not zero, by its full name with no indent, its total rolled up from every sub-account as in the tree; an account with no postings of its own is not listed, whatever its total, nor one whose rolled-up total is zero though accounts below it are; accounts keep the tree's order, segment by segment, and `-S` orders the whole list, `account` comparing full names as text; the separator and grand total follow the tree's rules; patterns, payee patterns, dates, `-B`, `-V` and `-X` apply as on the tree; `--flat` may be given more than once",
    ],
  },
  {
    anchor: "sort-keys",
    fixtures: [],
    provenanceBehaviours: [
      "`--sort` (`-S`) takes a comma list of keys, each with an optional leading `-` for descending order; ties keep journal order; the register sorts its rows by `date`, `amount`, `payee` or `account` before the running total is added up, and by `amount` or `account` within each interval; the balance report sorts sibling accounts at every level by `total` or `account`; amounts compare by commodity first, then quantity",
    ],
  },
  {
    anchor: "register-dates",
    fixtures: [],
    provenanceBehaviours: ["Register dates print as `YYYY-MM-DD`"],
  },
  {
    anchor: "repeated-or-backward-dates",
    fixtures: [],
    provenanceBehaviours: [
      "`--begin DATE` (`-b`) and `--end DATE` (`-e`) on `balance` and `register` keep postings dated on or after the begin date and before the end date; a date written as a year, a year and month, or in full means its first day; each replaces the matching bound of `--period` whatever their order; the register's running total starts again at the begin date",
    ],
  },
  {
    anchor: "relative-dates",
    fixtures: [],
    provenanceBehaviours: [
      "`--period` (`-p`) reads an optional interval, then `from` or `since` a date, `to` or `until` a date (excluded), both in either order, or one date alone or after `in`, which spans that year, month or day; words are read in any case",
    ],
  },
  {
    anchor: "period-date-forms",
    fixtures: [],
    provenanceBehaviours: [
      "`--begin DATE` (`-b`) and `--end DATE` (`-e`) on `balance` and `register` keep postings dated on or after the begin date and before the end date; a date written as a year, a year and month, or in full means its first day; each replaces the matching bound of `--period` whatever their order; the register's running total starts again at the begin date",
      "`--period` (`-p`) reads an optional interval, then `from` or `since` a date, `to` or `until` a date (excluded), both in either order, or one date alone or after `in`, which spans that year, month or day; words are read in any case",
    ],
  },
  {
    anchor: "odd-intervals",
    fixtures: [],
    provenanceBehaviours: [
      "`--daily` (`-D`), `--weekly` (`-W`), `--monthly` (`-M`), `--quarterly`, `--yearly` (`-Y`) and the same words in `--period` make the register add up each account's postings per interval: one row per interval and account, labelled `YYYY-MM-DD - YYYY-MM-DD` with its first and last day across the date and payee columns and blank on the interval's later rows, accounts in code-point order, a sum in several commodities listed one commodity per line with the running total on the last, an account whose sum is zero hidden, an interval with nothing shown skipped, and the running total carried across intervals; weeks start on Sunday, quarters in January, April, July and October",
    ],
  },
  {
    anchor: "interval-given-twice",
    fixtures: [],
    provenanceBehaviours: [
      "`--period` (`-p`) reads an optional interval, then `from` or `since` a date, `to` or `until` a date (excluded), both in either order, or one date alone or after `in`, which spans that year, month or day; words are read in any case",
      "`--daily` (`-D`), `--weekly` (`-W`), `--monthly` (`-M`), `--quarterly`, `--yearly` (`-Y`) and the same words in `--period` make the register add up each account's postings per interval: one row per interval and account, labelled `YYYY-MM-DD - YYYY-MM-DD` with its first and last day across the date and payee columns and blank on the interval's later rows, accounts in code-point order, a sum in several commodities listed one commodity per line with the running total on the last, an account whose sum is zero hidden, an interval with nothing shown skipped, and the running total carried across intervals; weeks start on Sunday, quarters in January, April, July and October",
    ],
  },
  {
    anchor: "loose-dates-beside-an-interval",
    fixtures: [],
    provenanceBehaviours: [
      "`--daily` (`-D`), `--weekly` (`-W`), `--monthly` (`-M`), `--quarterly`, `--yearly` (`-Y`) and the same words in `--period` make the register add up each account's postings per interval: one row per interval and account, labelled `YYYY-MM-DD - YYYY-MM-DD` with its first and last day across the date and payee columns and blank on the interval's later rows, accounts in code-point order, a sum in several commodities listed one commodity per line with the running total on the last, an account whose sum is zero hidden, an interval with nothing shown skipped, and the running total carried across intervals; weeks start on Sunday, quarters in January, April, July and October",
    ],
  },
  {
    anchor: "interval-on-balance",
    fixtures: [],
    provenanceBehaviours: [
      "`--daily` (`-D`), `--weekly` (`-W`), `--monthly` (`-M`), `--quarterly`, `--yearly` (`-Y`) and the same words in `--period` make the register add up each account's postings per interval: one row per interval and account, labelled `YYYY-MM-DD - YYYY-MM-DD` with its first and last day across the date and payee columns and blank on the interval's later rows, accounts in code-point order, a sum in several commodities listed one commodity per line with the running total on the last, an account whose sum is zero hidden, an interval with nothing shown skipped, and the running total carried across intervals; weeks start on Sunday, quarters in January, April, July and October",
    ],
  },
  {
    anchor: "revalued-and-adjustment-rows",
    fixtures: [],
    provenanceBehaviours: [
      "Under valuation each register row's amount and running total are valued at the posting's date",
      "Under `-V` or `-X` a register interval's sum and the running total after it are valued at the start of the interval's last day, whatever `--now` says; under `-B` the sums are of weights",
    ],
  },
  {
    anchor: "exchange-to-one-commodity",
    fixtures: [],
    provenanceBehaviours: [
      "Exchange valuation (`-X`, `--exchange COMMODITY`): every commodity converts to the named one through direct and inverse prices, the inverse of a zero price being zero; one with no chain, and an amount with no commodity, stays as it is; with both `-V` and `-X` the exchange wins",
    ],
  },
  {
    anchor: "value-metadata",
    fixtures: [
      `${pluginFixtures}tags/valuation-tag-on-posting.journal`,
      `${pluginFixtures}tags/valuation-tag-on-transaction.journal`,
    ],
    provenanceBehaviours: ["A `VALUE` tag with a value on a posting or a transaction is refused"],
  },
  {
    anchor: "value-lines",
    fixtures: [
      `${pluginFixtures}accounts/account-value.journal`,
      `${pluginFixtures}commodities/commodity-value.journal`,
    ],
    provenanceBehaviours: [
      "A `value` line under an `account` directive is refused",
      "A `value` line under a `commodity` directive is refused",
    ],
  },
  {
    anchor: "default-commodity",
    fixtures: [`${pluginFixtures}commodities/commodity-default.journal`],
    provenanceBehaviours: ["A `default` line under a `commodity` directive is refused"],
  },
  {
    anchor: "sorting-totals-in-several-commodities",
    fixtures: [],
    provenanceBehaviours: [
      "`--sort` (`-S`) takes a comma list of keys, each with an optional leading `-` for descending order; ties keep journal order; the register sorts its rows by `date`, `amount`, `payee` or `account` before the running total is added up, and by `amount` or `account` within each interval; the balance report sorts sibling accounts at every level by `total` or `account`; amounts compare by commodity first, then quantity",
    ],
  },
  {
    anchor: "account-cut-in-a-register-row",
    fixtures: [],
    provenanceBehaviours: [
      "An account wider than its column is abbreviated: every segment but the last may be cut from its right end, to no fewer than two columns, trailing spaces of a cut segment are removed, and when even that does not fit the account is cut to `..` and its last 20 columns",
    ],
  },
  {
    anchor: "choice-between-price-chains",
    fixtures: [],
    provenanceBehaviours: [
      "Between two commodities only the newest price counts, whichever direction it is written in; of several chains the one whose oldest price is newest wins, then the one with fewer prices",
    ],
  },
  {
    anchor: "include-outside-the-folders",
    fixtures: [],
    provenanceBehaviours: [
      "An include line with an absolute path, a path starting with `~`, or a path whose `..` leaves the store's space is refused at the line as `include/not-allowed`",
    ],
  },
  {
    anchor: "include-cycle",
    fixtures: [],
    provenanceBehaviours: [
      "Include lines that lead back to a part already being read are an error at the line that closes the loop, `include/cycle`, and the rest of the journal is read",
    ],
  },
  {
    anchor: "include-other-spellings",
    fixtures: [],
    provenanceBehaviours: [
      "`!include` and `@include` at the start of a line are refused as `core/include-other-spelling`",
    ],
  },
  {
    anchor: "include-matching-names",
    fixtures: [],
    provenanceBehaviours: [
      "The last name of an include path matches file names exactly, letter case included, and an include line ledger would read as other files is refused as `include/ambiguous`, naming both sets of files",
      "Regular expression operators in the last name of an include path, `+ ( ) { } \\| $ \\` and `^` outside a set, and sets ledger reads unlike their characters, such as `[A-z]`, `[!a]` or a `[` inside a set, are refused as `include/not-allowed`",
      "A wildcard that matches a file whose name holds a control character is refused as `include/not-allowed`, naming the file",
    ],
  },
  {
    anchor: "include-links",
    fixtures: [],
    provenanceBehaviours: [
      "A part that is a link to a file in another folder, a `..` that follows a linked folder, and a wildcard that matches the file of a part reached through a link from another folder are refused as `include/ambiguous`",
    ],
  },
  {
    anchor: "include-byte-order-mark",
    fixtures: [],
    provenanceBehaviours: [
      "A byte order mark at the start of a part is unexpected text at the part's first line",
    ],
  },
  {
    anchor: "include-repeated",
    fixtures: ["packages/orchestrator/conformance/fixtures/include/repeated/main.journal"],
    provenanceBehaviours: ["A part read twice is read twice, so its entries count twice"],
  },
  {
    anchor: "include-limits",
    fixtures: [],
    provenanceBehaviours: [
      "A journal's include lines read at most 1,000 parts, counting every read, and nest at most 32 include lines deep; the line that passes either is `include/limit`",
    ],
  },
  {
    anchor: "include-journal-given-as-text",
    fixtures: ["packages/orchestrator/conformance/fixtures/include/standard-input/main.journal"],
    provenanceBehaviours: [
      "An include line in a journal given as text, with no address, is refused as `include/not-allowed`",
    ],
  },
  {
    anchor: "write-after-later-entry-directives",
    fixtures: [],
    provenanceBehaviours: [
      "A write refuses a journal in which `alias`, `apply account`, `apply tag`, `apply fixed`, `apply rate`, `C`, `value`, `payee` with an `alias` or `uuid` line, an `account` declaration with an `alias`, `payee`, `value` or `assert` line, or a `tag` declaration with an `assert` line, is read before the entry it writes, or a `commodity` declaration with an `alias` or `value` line is read anywhere, as `journal/unwritable`, whatever the severity of the rules that report them",
    ],
  },
  {
    anchor: sharedRefusalsAnchor,
    fixtures: [
      `${invalid}bad-date.journal`,
      `${invalid}decimal-comma-comma-group.journal`,
      `${invalid}decimal-comma-full-stop-amount.journal`,
      `${pluginFixtures}commodities/decimal-comma-full-stop-format.journal`,
      `${invalid}one-bad-between-good.journal`,
      `${invalid}orphan-indented-line.journal`,
      `${invalid}price-missing-price.journal`,
      `${invalid}price-missing-commodity.journal`,
      `${invalid}price-bare-keyword.journal`,
      `${invalid}price-bad-date.journal`,
      `${invalid}price-time-without-seconds.journal`,
      `${invalid}price-hour-out-of-range.journal`,
      `${invalid}price-expression.journal`,
      `${invalid}price-indented-comment.journal`,
      `${invalid}price-word-after-p.journal`,
      `${invalid}cost-fixated-missing-price.journal`,
      `${invalid}cost-missing-price.journal`,
      `${invalid}cost-missing-total.journal`,
      `${invalid}cost-negative-total.journal`,
      `${invalid}cost-twice.journal`,
      `${invalid}lot-date-invalid.journal`,
      `${invalid}lot-note-unclosed.journal`,
      `${invalid}lot-price-empty.journal`,
      `${invalid}lot-price-fixated-empty.journal`,
      `${invalid}lot-price-twice.journal`,
      `${invalid}lot-price-unclosed.journal`,
      `${invalid}option-line.journal`,
      "packages/orchestrator/conformance/fixtures/include/missing/main.journal",
      "packages/orchestrator/conformance/fixtures/include/wildcard-nothing/main.journal",
      "packages/orchestrator/conformance/fixtures/include/folder/main.journal",
      "packages/orchestrator/conformance/fixtures/include/error-in-part/main.journal",
      "packages/orchestrator/conformance/fixtures/include/error-in-part/parts/a.journal",
      "packages/orchestrator/conformance/fixtures/include/error-in-part/parts/sub/b.journal",
      "docs/site/guide/getting-started/unbalanced.journal",
      "docs/site/use-cases/mortgage/repayment.journal",
      "docs/site/use-cases/shared-expenses/uneven.journal",
    ],
    provenanceBehaviours: [],
  },
];
