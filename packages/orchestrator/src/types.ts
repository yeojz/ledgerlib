import type {
  Config,
  DecimalMark,
  ReportPage,
  ReportRow,
  RuleSetting,
  Severity,
} from "@ledgerlib/core";
import type { AmountFields, CostFields, TagFields } from "@ledgerlib/plugins";
import type { IncludeLimitsGiven } from "./include/include-rules.js";
import type { RequestIssue } from "./issues.js";
import type { JournalSource, JournalStore } from "@ledgerlib/store";

export type { AmountFields, CostFields, TagFields } from "@ledgerlib/plugins";

/** A journal of a request, named for the set: read from the store by address, or given inline as source. */
export type JournalInput =
  | { readonly name: string; readonly address: string }
  | { readonly name: string; readonly source: string };

/** The first journal is the focus journal. The orchestrator rejects an empty list, which plain data can still carry. */
export type JournalSetRequest = {
  readonly journals: readonly [JournalInput, ...JournalInput[]];
  /**
   * The decimal mark of the journals that declare none, in place of the config's
   * `#ledgerlib config decimal-mark`, as the command-line tool's `--decimal-comma` gives it.
   */
  readonly decimalMark?: DecimalMark;
};

/** `now` is written as the command-line tool's `--now` takes it; without it the orchestrator's clock supplies the moment when one is needed. */
export type ValuationRequest = {
  readonly market?: boolean;
  readonly exchange?: string;
  readonly basis?: boolean;
  readonly now?: string;
};

export type ReportInterval = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

/**
 * Dates are written YYYY-MM-DD, YYYY-MM or YYYY, each meaning its first day; `end` is excluded and `begin` and `end` replace the bounds of `period`.
 * `period` is a period expression such as "monthly from 2024-01-01 to 2024-07-01"; an interval may be given there or in `interval`, not both.
 * `sort` is ledger's comma list of sort keys, such as "payee, -amount". `payees` are patterns matched like account patterns against each transaction's payee; given with `patterns`, a posting is read when its account matches any of `patterns` and its payee any of `payees`.
 */
export type ReportFilterRequest = {
  readonly begin?: string;
  readonly end?: string;
  readonly period?: string;
  readonly interval?: ReportInterval;
  readonly depth?: number;
  readonly sort?: string;
  readonly payees?: readonly string[];
  readonly patterns?: readonly string[];
};

/** `flat` lists each account with postings of its own by its full name, as ledger's `--flat` does, rather than as an indented tree. */
export type BalanceRequest = JournalSetRequest &
  ValuationRequest &
  ReportFilterRequest & {
    readonly flat?: boolean;
  };

/** `offset` and `limit` ask for a page, as for the transactions listing; each page's running total is the one the whole register shows on that row. */
export type RegisterRequest = JournalSetRequest &
  ValuationRequest &
  ReportFilterRequest &
  ReportPage;

/** Which accounts the budget report shows: only budgeted ones (`hide`, ledger's default), unbudgeted ones beside them (`add`, ledger's `--add-budget`), or unbudgeted ones alone (`only`, ledger's `--unbudgeted`). */
export type BudgetUnbudgeted = "hide" | "add" | "only";

/**
 * With a period the budget report covers exactly it; without one, the focus journal's first to last transaction, each periodic transaction aligned to its own interval, extended to `now` only when it is given, which is written as the command-line tool's `--now` takes it. The orchestrator's clock is never read for it.
 * An interval gives a block of rows per interval. `flat` lists accounts by their full names and is refused beside `depth`. `unbudgeted` is `hide` when absent. The report values nothing, sorts nothing and reads no payee pattern.
 */
export type BudgetRequest = JournalSetRequest &
  Omit<ReportFilterRequest, "sort" | "payees"> & {
    readonly now?: string;
    readonly flat?: boolean;
    readonly unbudgeted?: BudgetUnbudgeted;
  };

/** `offset` and `limit` ask for a page, as for the transactions listing; the realised gain is the last row, and a page's text is the part of the whole text its rows were rendered into. */
export type LotsRequest = JournalSetRequest &
  ReportPage & {
    readonly patterns?: readonly string[];
  };

export type InstrumentsRequest = JournalSetRequest &
  Omit<ValuationRequest, "basis"> & {
    readonly patterns?: readonly string[];
  };

/**
 * The transactions listing, whole, or a page of it with `offset` and `limit` as `ReportPage` gives their rules. The orchestrator refuses a
 * limit above 10,000 rows with `request/answer-too-long`, before it reads any journal.
 */
export type TransactionsRequest = JournalSetRequest & ReportPage;

/**
 * The print report reads dates as a span only, with no interval, and patterns, which select whole transactions; `raw` prints each transaction as written even when the journal declares a formatter style.
 * It takes no valuation, depth, sort or `flat`, and refuses them when a caller sends them. `offset` and `limit` ask for a page, as for
 * the transactions listing.
 */
export type PrintRequest = JournalSetRequest &
  Pick<ReportFilterRequest, "begin" | "end" | "period" | "payees" | "patterns"> &
  ReportPage & {
    readonly raw?: boolean;
  };

/**
 * One posting may leave `amount` out, as ledger lets one posting take the balancing amount. A written amount is in the journal's style for its commodity, and so is a cost's.
 * `cost` is what the posting paid for its amount, per unit or in total: not negative, in another commodity, and only beside an amount. `tags` are written below the posting, one to a line, in the order given.
 */
export type PostingFields = {
  readonly account: string;
  readonly amount?: AmountFields;
  readonly cost?: CostFields;
  readonly note?: string;
  readonly tags?: readonly TagFields[];
};

/**
 * A transaction as typed fields, which the orchestrator writes as ledger syntax with a `; UUID:` line of its own. `date` is written YYYY-MM-DD.
 * `tags` are written below the uuid line, one to a line, in the order given, and a key may repeat. A key holds no whitespace, neither starts nor ends with a colon, and is not `uuid` or `payee` in any casing, which have fields of their own.
 */
export type TransactionFields = {
  readonly date: string;
  readonly payee: string;
  readonly status?: "cleared" | "pending";
  readonly code?: string;
  readonly note?: string;
  readonly tags?: readonly TagFields[];
  readonly postings: readonly [PostingFields, PostingFields, ...PostingFields[]];
};

/**
 * Every write changes the focus journal, which must be given by address.
 * With `expectedVersion`, the write is refused as `journal/moved` unless the focus journal is still at that version, so a caller never overwrites a change it has not read; a write that is already in the journal answers as done first.
 */
export type WriteRequest = Omit<JournalSetRequest, "decimalMark"> & {
  readonly expectedVersion?: string;
};

/**
 * With `uuid`, the transaction is written under that uuid, and sending it again answers that it is already there, in whichever part of the journal it is; without one, the orchestrator makes a uuid. A uuid is one line of text with no space at either end, compared exactly.
 * Without `part`, the transaction is added to the end of the focus journal's own text, its top part, whatever its include lines read. With `part`, it is added to the end of that part of the focus journal, named by any address the store reads as it: a part the journal reads, or one that does not exist yet and that exactly one include line of the journal would read. `expectedVersion` is then that part's version.
 */
export type AppendTransactionRequest = WriteRequest & {
  readonly uuid?: string;
  readonly part?: string;
  readonly transaction: TransactionFields;
};

/** Replaces the one transaction whose uuid is `uuid`, keeping that uuid, in the part that holds it; `expectedVersion` is that part's version. */
export type ReplaceTransactionRequest = WriteRequest & {
  readonly uuid: string;
  readonly transaction: TransactionFields;
};

/**
 * A declaration goes after the last declaration of its kind above the name's first use, or else above the first transaction or that use, or else at the end of the top part, in whichever part of the journal that falls, because ledger --pedantic refuses a declaration read after a use.
 * With `part`, as for an append, the same rule applies within that part, refused as `request/part-after-use` when the journal uses the name before it.
 */
export type DeclareRequest = WriteRequest & {
  readonly part?: string;
};

export type DeclareAccountRequest = DeclareRequest & {
  readonly account: string;
};

export type DeclareCommodityRequest = DeclareRequest & {
  readonly commodity: string;
};

/**
 * Gives uuids in one part: the one part with transactions that have none, or with `part` that part, as for an append.
 * With no `part`, when several parts have such transactions, it is refused as `request/part-required`, naming each.
 */
export type AssignUuidsRequest = WriteRequest & {
  readonly part?: string;
};

export type ReadCommand =
  | "validate"
  | "balance"
  | "register"
  | "budget"
  | "lots"
  | "instruments"
  | "transactions"
  | "print";

export type WriteCommand =
  | "append_transaction"
  | "replace_transaction"
  | "declare_account"
  | "declare_commodity"
  | "assign_uuids";

/** The listings, which answer with rows and no text. */
export type ListingCommand = "rules" | "plugins" | "journal_addresses";

export type Command = ReadCommand | WriteCommand | ListingCommand;

/** One include line of an include chain: the part holding it, by address, and where it sits there. */
export type IncludedFromLink = {
  readonly address: string;
  readonly line: number;
  readonly column: number;
};

/**
 * Something wrong at a line of a journal, after which the answer still comes back, located in its part: `address` is the part's, absent for a journal given inline, and `line` and `column` are in that part.
 * `includedFrom` is the include chain that reached a part other than the top part, nearest first, and is absent in the top part.
 */
export type LineIssue = {
  readonly on: "line";
  readonly journal: string;
  readonly address?: string;
  readonly includedFrom?: readonly IncludedFromLink[];
  readonly line: number;
  readonly column: number;
  readonly severity: Severity;
  readonly code: string;
  readonly message: string;
};

/** One entry of an answer's `diagnostics`: a line issue, or a request issue that stopped the request, told apart by `on`. */
export type Diagnostic = LineIssue | RequestIssue;

/** A part a journal read beside its top part, at the version read. */
export type ResponsePart = {
  readonly address: string;
  readonly version: string;
};

/**
 * A journal of the request as the orchestrator read it, in set order. `address` is absent for a journal given inline; `version` is present only when the journal was read from the store, and is its top part's.
 * `parts` lists the other parts its include lines read, each once, and is absent when it read none. Their order is not a contract.
 */
export type ResponseJournal = {
  readonly name: string;
  readonly address?: string;
  readonly version?: string;
  readonly parts?: readonly ResponsePart[];
};

/**
 * What a write did: the address of the one part it changed, its version after the call, and whether the call changed it. That is the focus journal's address as the request gave it for its top part, and the address the journal store gave for any other part, as `parts` lists it.
 * A write already in the journal, such as a repeated declaration or an append sent again with its uuid, has `changed` false and names the part that holds it, at its version as read.
 */
export type ResponseWrite = {
  readonly address: string;
  readonly version: string;
  readonly changed: boolean;
};

/**
 * The one answer shape of every command and listing, shared by the command-line tool's `--json` and the MCP server.
 * `diagnostics` lists the line issues, journals in set order and each in the order of its source, then the request issues. `ok` is false exactly when it holds a request issue or an error line issue; an error line issue in any journal of the set is also the request issue `journal/has-errors`, except for `validate`, whose line issues are its answer. `output` is present only when `ok`: a read command's report text, or the text a write added to the journal, absent when it added nothing.
 * `rows` is present beside a report's text: the report rows it was rendered from, each with a `kind`, such as the balance report's `account` and `grand-total` rows, the register's `posting` or `period` rows, or `transaction` rows. A listing has rows and no text: `rule` rows, a `config` row then `plugin` rows, or `journal-address` rows. `append_transaction` and `replace_transaction` answer the transaction as one `transaction` row.
 * A request for a page of a report answers with that page's rows and text, and `rowCount`, how many rows the whole report has.
 * `journals` lists the request's journals as read, focus first, and is empty when nothing was read. `written` is present on a write that succeeded.
 * A refused write carries the line issues of the journal as it would have been written.
 */
export type Response = {
  readonly ok: boolean;
  readonly command: Command;
  readonly output?: string;
  readonly rows?: readonly ReportRow[];
  /** How many rows the whole report has, present when the request asked for a page, whose rows and text `rows` and `output` then hold. */
  readonly rowCount?: number;
  readonly diagnostics: readonly Diagnostic[];
  readonly journals: readonly ResponseJournal[];
  readonly written?: ResponseWrite;
};

/** Where a config came from. */
export type ConfigSource =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "built-in" };

export type LoadedConfig = {
  readonly source: ConfigSource;
  readonly config: Config;
  /** The decimal mark of journals that declare none, from the config's `#ledgerlib config decimal-mark`; a full stop when absent. */
  readonly decimalMark?: DecimalMark;
};

/** A rule in use, as the `rules` listing gives it. */
export type RuleRow = {
  readonly kind: "rule";
  readonly code: string;
  readonly plugin: string;
  readonly description: string;
  /** After the config's `rules`; a journal's frontmatter may still tighten it. */
  readonly severity: RuleSetting;
};

/** Where the config in use came from, first in the `plugins` listing. */
export type ConfigRow =
  | { readonly kind: "config"; readonly origin: "file"; readonly path: string }
  | { readonly kind: "config"; readonly origin: "built-in" };

/** A plugin in use and the reports it provides, as the `plugins` listing gives it. */
export type PluginRow = {
  readonly kind: "plugin";
  readonly name: string;
  readonly reports: readonly string[];
};

/** A journal the store holds, by the address the store gives it. */
export type JournalAddressRow = {
  readonly kind: "journal-address";
  readonly address: string;
};

/** Every surface calls journals through this type, or `Orchestrator` when it also writes. Requests and answers are plain data, so they cross a thread boundary unchanged. */
export type ReadOrchestrator = {
  readonly validate: (request: JournalSetRequest) => Promise<Response>;
  readonly balance: (request: BalanceRequest) => Promise<Response>;
  readonly register: (request: RegisterRequest) => Promise<Response>;
  readonly budget: (request: BudgetRequest) => Promise<Response>;
  readonly lots: (request: LotsRequest) => Promise<Response>;
  readonly instruments: (request: InstrumentsRequest) => Promise<Response>;
  /** Rule rows; none when a request issue says the config's plugins could not be loaded. */
  readonly rules: () => Promise<Response>;
  /** A config row, then plugin rows; no plugin rows when a request issue says the config's plugins could not be loaded. */
  readonly plugins: () => Promise<Response>;
  /** Journal address rows, sorted; none when a request issue says the store could not be listed. */
  readonly journalAddresses: () => Promise<Response>;
  /** Lists the focus journal's transactions as `transaction` rows, each with its uuid, so a caller can address one to replace, with the same listing as text in `output`, whole or a page at a time. */
  readonly transactions: (request: TransactionsRequest) => Promise<Response>;
  /** Prints the focus journal's transactions that the patterns and dates select as ledger input, in the style it declares or as written, with a `transaction` row for each, whole or a page at a time. */
  readonly print: (request: PrintRequest) => Promise<Response>;
};

export type Orchestrator = ReadOrchestrator & {
  readonly appendTransaction: (request: AppendTransactionRequest) => Promise<Response>;
  readonly replaceTransaction: (request: ReplaceTransactionRequest) => Promise<Response>;
  readonly declareAccount: (request: DeclareAccountRequest) => Promise<Response>;
  readonly declareCommodity: (request: DeclareCommodityRequest) => Promise<Response>;
  /** Gives every transaction of one part of the focus journal that has no uuid one. */
  readonly assignUuids: (request: AssignUuidsRequest) => Promise<Response>;
};

export type ReadOrchestratorDependencies = {
  readonly store: JournalSource;
  readonly config: LoadedConfig;
  /** Supplies the moment a valuation or the instruments report needs when the request gives no `now`. */
  readonly now: () => Date;
  /** How far a journal's include lines may reach, each limit `defaultIncludeLimits` gives unless set here; no surface offers a setting. */
  readonly includeLimits?: IncludeLimitsGiven;
};

export type OrchestratorDependencies = ReadOrchestratorDependencies & {
  readonly store: JournalStore;
  /** Supplies the uuid a written transaction gets, a random uuidv4 outside tests. */
  readonly newUuid: () => string;
};

export type WriteMethod = Exclude<keyof Orchestrator, keyof ReadOrchestrator>;
