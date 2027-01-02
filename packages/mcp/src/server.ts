import { McpServer, type CallToolResult, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type Orchestrator,
  type Command,
  type AppendTransactionRequest,
  type BudgetRequest,
  type BudgetUnbudgeted,
  type DeclareAccountRequest,
  type DeclareCommodityRequest,
  type Response,
  type JournalInput,
  type JournalSetRequest,
  type TransactionsRequest,
  type PostingFields,
  type RequestIssueKind,
  type ListingCommand,
  type ReadCommand,
  type ReportFilterRequest,
  type ReplaceTransactionRequest,
  type TransactionFields,
  type ValuationRequest,
} from "@ledgerlib/orchestrator";
import {
  isStringTooLongError,
  journalsOfRequest,
  requestIssue,
  requestIssuesOf,
  writeCommandOf,
} from "@ledgerlib/orchestrator/internal";
import { tooLongError, tooLongToolResult } from "./answer-too-long.js";
import type { StoreWording } from "./store-wording.js";

export type { StoreWording };

/** The words for a store the host did not describe. */
const neutralWording: StoreWording = {
  address: "An address as the journal_addresses tool lists it.",
  listing: "The addresses of the journals the journal store holds.",
  creates: "A write to an address that holds no journal creates one there.",
};

function journalsHelpOf(wording: StoreWording): string {
  return `Give at least one journal, each with a name and either its address in the journal store or its text as source. ${wording.address}`;
}

const nameSchema = z
  .string()
  .describe("A short name for the journal, shown beside its diagnostics.");

function isNonEmpty(items: readonly JournalInput[]): items is [JournalInput, ...JournalInput[]] {
  return items.length > 0;
}

/** The journal set every tool takes, described in the store's words. */
function journalsSchemaOf(wording: StoreWording) {
  const journalsHelp = journalsHelpOf(wording);
  const journalSchema = z.union(
    [
      z.strictObject({
        name: nameSchema,
        address: z
          .string()
          .describe(`The journal's address in the journal store. ${wording.address}`),
      }),
      z.strictObject({
        name: nameSchema,
        source: z
          .string()
          .describe("The journal's text, given inline instead of read from the journal store."),
      }),
    ],
    { error: journalsHelp },
  );
  // The minimum is for the schema an agent reads; the check is what gives the type the orchestrator asks for.
  return z
    .array(journalSchema, { error: journalsHelp })
    .min(1, { error: journalsHelp, abort: true })
    .refine(isNonEmpty, journalsHelp)
    .describe(
      "The journals to read, each by its address or as inline source. The first is the focus journal.",
    );
}

const marketSchema = z.boolean().describe("Value holdings at their market price.");
const exchangeSchema = z
  .string()
  .describe("The commodity to value everything in, such as a currency symbol.");
const basisSchema = z.boolean().describe("Show holdings at their cost basis.");
const nowSchema = z
  .string()
  .describe(
    "The moment to value at, written YYYY-MM-DD or YYYY/MM/DD, optionally then a space and HH:MM:SS.",
  );
const patternsSchema = z
  .array(z.string())
  .describe(
    "Case-insensitive regular expressions; only accounts whose name matches one are shown. A | splits a pattern into two, each read on its own.",
  );

const dateForms = "written YYYY-MM-DD, YYYY-MM or YYYY, each meaning its first day";

const filterInput = {
  begin: z.string().optional().describe(`Read postings on or after this date, ${dateForms}.`),
  end: z.string().optional().describe(`Read postings before this date, ${dateForms}.`),
  period: z
    .string()
    .optional()
    .describe(
      "A period such as 2024-03, from 2024-01-01 to 2024-07-01, or monthly in 2024. Dates are written in full; relative dates such as last month are refused. begin and end replace its dates.",
    ),
  depth: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Show accounts to this many levels, folding deeper accounts into them."),
  payees: z
    .array(z.string())
    .optional()
    .describe(
      "Case-insensitive regular expressions matched against each transaction's payee; every posting of a matching transaction is read. When patterns are given too, a posting is read when its account matches any of the patterns and its payee any of the payees. A | in a payee pattern is refused; give each alternative as its own entry.",
    ),
  patterns: patternsSchema.optional(),
};

const intervalSchema = z
  .enum(["daily", "weekly", "monthly", "quarterly", "yearly"])
  .describe(
    "Add up each account's postings by day, week (from Sunday), month, quarter or year, one row per period and account. begin and end must then fall on the first day of one.",
  );

const budgetInput = {
  begin: filterInput.begin,
  end: filterInput.end,
  period: filterInput.period,
  depth: filterInput.depth,
  patterns: filterInput.patterns,
  interval: intervalSchema
    .optional()
    .describe(
      "Give a block of rows for each day, week (from Sunday), month, quarter or year of the report. begin and end must then fall on the first day of one.",
    ),
  now: z
    .string()
    .optional()
    .describe(
      "Without a period, run the report on to this date when it is after the focus journal's last transaction, written YYYY-MM-DD or YYYY/MM/DD, optionally then a space and HH:MM:SS. Without it the report ends at the last transaction; today's date is never read.",
    ),
  flat: z
    .boolean()
    .optional()
    .describe(
      "List each account with amounts of its own by its full name, its columns rolled up from its sub-accounts, instead of an indented tree. It does not take depth.",
    ),
  unbudgeted: z
    .enum(["hide", "add", "only"])
    .optional()
    .describe(
      'Which accounts to show: "hide", the default, shows only the accounts a budget names, as ledger does; "add" also shows the accounts no budget names, against a budget of 0, as ledger\'s --add-budget does; "only" shows those alone, as ledger\'s --unbudgeted does.',
    ),
};

type BudgetArguments = {
  readonly begin?: string | undefined;
  readonly end?: string | undefined;
  readonly period?: string | undefined;
  readonly depth?: number | undefined;
  readonly patterns?: readonly string[] | undefined;
  readonly interval?: ReportFilterRequest["interval"] | undefined;
  readonly now?: string | undefined;
  readonly flat?: boolean | undefined;
  readonly unbudgeted?: BudgetUnbudgeted | undefined;
};

function budgetFields(args: BudgetArguments): Omit<BudgetRequest, "journals"> {
  return {
    ...(args.begin === undefined ? {} : { begin: args.begin }),
    ...(args.end === undefined ? {} : { end: args.end }),
    ...(args.period === undefined ? {} : { period: args.period }),
    ...(args.interval === undefined ? {} : { interval: args.interval }),
    ...(args.depth === undefined ? {} : { depth: args.depth }),
    ...(args.flat === undefined ? {} : { flat: args.flat }),
    ...(args.now === undefined ? {} : { now: args.now }),
    ...(args.patterns === undefined ? {} : { patterns: args.patterns }),
    ...(args.unbudgeted === undefined ? {} : { unbudgeted: args.unbudgeted }),
  };
}

type FilterArguments = {
  readonly begin?: string | undefined;
  readonly end?: string | undefined;
  readonly period?: string | undefined;
  readonly interval?: ReportFilterRequest["interval"] | undefined;
  readonly depth?: number | undefined;
  readonly sort?: string | undefined;
  readonly payees?: readonly string[] | undefined;
  readonly patterns?: readonly string[] | undefined;
};

function filterFields(args: FilterArguments): ReportFilterRequest {
  return {
    ...(args.begin === undefined ? {} : { begin: args.begin }),
    ...(args.end === undefined ? {} : { end: args.end }),
    ...(args.period === undefined ? {} : { period: args.period }),
    ...(args.interval === undefined ? {} : { interval: args.interval }),
    ...(args.depth === undefined ? {} : { depth: args.depth }),
    ...(args.sort === undefined ? {} : { sort: args.sort }),
    ...(args.payees === undefined ? {} : { payees: args.payees }),
    ...(args.patterns === undefined ? {} : { patterns: args.patterns }),
  };
}

type PostingArguments = {
  readonly account: string;
  readonly amount?: PostingFields["amount"] | undefined;
  readonly cost?: PostingFields["cost"] | undefined;
  readonly note?: string | undefined;
  readonly tags?: PostingFields["tags"] | undefined;
};

const amountSchema = z.strictObject({
  quantity: z.string().describe('A plain decimal such as "-50.00", with no commodity or symbol.'),
  commodity: z.string().describe('The commodity of the quantity, such as "USD".'),
});

// A union's own message says only that the input is invalid, so this one says what a cost looks like.
const costSchema = z.union(
  [
    z.strictObject({ unit: amountSchema.describe("The price of one unit, written @.") }),
    z.strictObject({ total: amountSchema.describe("The price of the whole amount, written @@.") }),
  ],
  {
    error:
      'Give the cost as one of unit or total, with its quantity and commodity as text, such as { "total": { "quantity": "18.90", "commodity": "SGD" } }.',
  },
);

const tagsSchema = z.array(
  z.strictObject({
    key: z
      .string()
      .describe(
        'One word, such as "item", with no colon at either end. Not uuid or payee, which ledger acts on.',
      ),
    value: z.string().describe("The text after the key, on one line."),
  }),
);

const postingSchema = z.strictObject({
  account: z.string().describe("The account the posting changes, such as Assets:Bank:Checking."),
  amount: amountSchema
    .optional()
    .describe("Leave out on at most one posting to let it take the balancing amount."),
  cost: costSchema
    .optional()
    .describe(
      "What was paid for the amount, in another commodity: unit for the price of one, or total for the whole amount, never negative. Only beside an amount.",
    ),
  note: z.string().optional().describe("A note for this posting."),
  tags: tagsSchema
    .optional()
    .describe("Tags for this posting, written in the order given. A key may repeat."),
});

function hasTwoPostings(
  postings: readonly PostingArguments[],
): postings is [PostingArguments, PostingArguments, ...PostingArguments[]] {
  return postings.length >= 2;
}

const postingsHelp = "Give at least two postings.";

const transactionSchema = z
  .strictObject({
    date: z.string().describe("The transaction date, written YYYY-MM-DD."),
    payee: z.string().describe("Who was paid or who paid."),
    status: z
      .enum(["cleared", "pending"])
      .optional()
      .describe("Leave out for an unmarked transaction."),
    code: z.string().optional().describe("A code such as a cheque number."),
    note: z.string().optional().describe("A note for the whole transaction."),
    tags: tagsSchema
      .optional()
      .describe("Tags for the whole transaction, written in the order given. A key may repeat."),
    postings: z
      .array(postingSchema, { error: postingsHelp })
      .min(2, { error: postingsHelp, abort: true })
      .refine(hasTwoPostings, postingsHelp),
  })
  .describe("The transaction to write, as fields. The server writes it as ledger text.");

function requestIssueSchemaOf<Kind extends RequestIssueKind>(kind: Kind) {
  return z.strictObject({
    on: z.literal("request"),
    kind: z.literal(kind),
    code: z.templateLiteral([kind, "/", z.string()]),
    subject: z.string(),
    message: z.string(),
  });
}

// A code is its kind, a slash and what happened. Codes may be added, so the schema takes any code of a known kind rather than a list, and a client keeps a default for one it does not know.
const requestIssueSchema = z
  .discriminatedUnion("kind", [
    requestIssueSchemaOf("config"),
    requestIssueSchemaOf("journal"),
    requestIssueSchemaOf("request"),
    requestIssueSchemaOf("store"),
    requestIssueSchemaOf("server"),
  ])
  .describe(
    "Something that stopped the request: its kind says who acts, and its code what happened.",
  );

const lineIssueSchema = z.strictObject({
  on: z.literal("line"),
  journal: z.string(),
  address: z.string().exactOptional(),
  includedFrom: z
    .array(z.strictObject({ address: z.string(), line: z.number(), column: z.number() }))
    .exactOptional(),
  line: z.number(),
  column: z.number(),
  severity: z.enum(["error", "warning"]),
  code: z.string(),
  message: z.string(),
});

// `satisfies` fails to compile while a read command is missing, so the response's enum cannot fall behind the orchestrator. The write commands come from the orchestrator's own table.
const readCommandNames = {
  validate: "validate",
  balance: "balance",
  register: "register",
  budget: "budget",
  lots: "lots",
  instruments: "instruments",
  transactions: "transactions",
  print: "print",
} as const satisfies { readonly [Name in ReadCommand]: Name };

const listingCommandNames = {
  rules: "rules",
  plugins: "plugins",
  journal_addresses: "journal_addresses",
} as const satisfies { readonly [Name in ListingCommand]: Name };

const responseSchema = z.object({
  ok: z.boolean(),
  command: z.enum({ ...readCommandNames, ...listingCommandNames, ...writeCommandOf }),
  output: z.string().exactOptional(),
  rows: z.array(z.object({ kind: z.string() }).catchall(z.json())).exactOptional(),
  rowCount: z.number().exactOptional(),
  // Each entry is a line issue or a request issue, as its `on` says.
  diagnostics: z.array(z.discriminatedUnion("on", [lineIssueSchema, requestIssueSchema])),
  journals: z.array(
    z.strictObject({
      name: z.string(),
      address: z.string().exactOptional(),
      version: z.string().exactOptional(),
      parts: z.array(z.strictObject({ address: z.string(), version: z.string() })).exactOptional(),
    }),
  ),
  written: z
    .strictObject({ address: z.string(), version: z.string(), changed: z.boolean() })
    .exactOptional(),
}) satisfies z.ZodType<Response>;

const valuationInput = {
  market: marketSchema.optional(),
  exchange: exchangeSchema.optional(),
  basis: basisSchema.optional(),
  now: nowSchema.optional(),
};

type TransactionArguments = {
  readonly date: string;
  readonly payee: string;
  readonly status?: "cleared" | "pending" | undefined;
  readonly code?: string | undefined;
  readonly note?: string | undefined;
  readonly tags?: TransactionFields["tags"] | undefined;
  readonly postings: readonly [PostingArguments, PostingArguments, ...PostingArguments[]];
};

type ValuationArguments = {
  readonly market?: boolean | undefined;
  readonly exchange?: string | undefined;
  readonly basis?: boolean | undefined;
  readonly now?: string | undefined;
};

type PatternArguments = { readonly patterns?: readonly string[] | undefined };

type JournalArguments = { readonly journals: JournalSetRequest["journals"] };

function valuationFields(args: ValuationArguments): ValuationRequest {
  return {
    ...(args.market === undefined ? {} : { market: args.market }),
    ...(args.exchange === undefined ? {} : { exchange: args.exchange }),
    ...(args.basis === undefined ? {} : { basis: args.basis }),
    ...(args.now === undefined ? {} : { now: args.now }),
  };
}

function patternFields(args: PatternArguments): { readonly patterns?: readonly string[] } {
  return args.patterns === undefined ? {} : { patterns: args.patterns };
}

function journalFields(args: JournalArguments): JournalSetRequest {
  return { journals: args.journals };
}

/** The fields of a page, for a tool whose report gives its rows a page at a time. */
const pageInput = {
  offset: z
    .number()
    .int()
    .optional()
    .describe(
      "Skip this many rows first, counted from the end when negative, so -50 with a limit of 50 gives the last 50 rows. An offset at or past the end gives no rows.",
    ),
  limit: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "Give at most this many rows, up to 10,000; 0 gives the row count alone. Without offset and limit the answer holds every row.",
    ),
};

function pageFields(args: {
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
}): Pick<TransactionsRequest, "offset" | "limit"> {
  return {
    ...(args.offset === undefined ? {} : { offset: args.offset }),
    ...(args.limit === undefined ? {} : { limit: args.limit }),
  };
}

/** What a tool's description says of its pages. */
const pageWording =
  "Ask for a page of the rows with offset and limit: the answer then holds that page's rows and text, and rowCount, how many rows the whole report has. A journal changed between pages shows as a new version under journals.";

function versionFields(args: { readonly expectedVersion?: string | undefined }): {
  readonly expectedVersion?: string;
} {
  return args.expectedVersion === undefined ? {} : { expectedVersion: args.expectedVersion };
}

function partFields(args: { readonly part?: string | undefined }): { readonly part?: string } {
  return args.part === undefined ? {} : { part: args.part };
}

function postingFields(posting: PostingArguments): PostingFields {
  return {
    account: posting.account,
    ...(posting.amount === undefined
      ? {}
      : { amount: { quantity: posting.amount.quantity, commodity: posting.amount.commodity } }),
    ...(posting.cost === undefined ? {} : { cost: posting.cost }),
    ...(posting.note === undefined ? {} : { note: posting.note }),
    ...(posting.tags === undefined ? {} : { tags: posting.tags }),
  };
}

function transactionFields(args: TransactionArguments): TransactionFields {
  const [first, second, ...rest] = args.postings;
  return {
    date: args.date,
    payee: args.payee,
    ...(args.status === undefined ? {} : { status: args.status }),
    ...(args.code === undefined ? {} : { code: args.code }),
    ...(args.note === undefined ? {} : { note: args.note }),
    ...(args.tags === undefined ? {} : { tags: args.tags }),
    postings: [postingFields(first), postingFields(second), ...rest.map(postingFields)],
  };
}

type Report = (line: string) => void;

/** The tool's answer, or request/answer-too-long in its place when it is too long to turn into text. */
function toToolResult(answer: Response, isError: boolean, report: Report): CallToolResult {
  try {
    return {
      content: [{ type: "text", text: JSON.stringify(answer, null, 2) }],
      structuredContent: { ...answer },
      isError,
    };
  } catch (error) {
    if (!isStringTooLongError(error)) {
      throw error;
    }
    const { result, line } = tooLongToolResult(
      answer.command,
      answer.journals,
      answer.rowCount !== undefined,
    );
    report(line);
    return result;
  }
}

/** The answer when the server itself fails, so that every answer is a response. */
function failedResponse(command: Command, failure: unknown, request: unknown): Response {
  const cause = failure instanceof Error ? failure.message : String(failure);
  return {
    ok: false,
    command,
    diagnostics: [
      requestIssue({
        code: "server/failed",
        subject: command,
        message: `The server failed while answering ${command}: ${cause}`,
      }),
    ],
    journals: journalsOfRequest(request),
  };
}

async function settled(
  command: Command,
  request: unknown,
  answer: () => Promise<Response>,
): Promise<Response> {
  try {
    return await answer();
  } catch (failure) {
    return failedResponse(command, failure, request);
  }
}

/** A read fails only on a request issue: an error line issue is a finding in a report that was produced, and a report refused for one carries journal/has-errors. */
async function answeringReported(
  command: Command,
  request: unknown,
  answer: () => Promise<Response>,
  report: Report,
): Promise<CallToolResult> {
  const response = await settled(command, request, answer);
  return toToolResult(response, requestIssuesOf(response.diagnostics).length > 0, report);
}

/** A write that was refused did not happen, so an agent that only looks at isError must see it. */
async function answeringWriteReported(
  command: Command,
  request: unknown,
  answer: () => Promise<Response>,
  report: Report,
): Promise<CallToolResult> {
  const response = await settled(command, request, answer);
  return toToolResult(response, !response.ok, report);
}

/** A resource's answer, or a JSON-RPC error in its place when it is too long to turn into text. */
async function resourceTextReported(
  uri: URL,
  command: Command,
  listing: () => Promise<Response>,
  report: Report,
) {
  const response = await settled(command, undefined, listing);
  let text: string;
  try {
    text = JSON.stringify(response, null, 2);
  } catch (failure) {
    if (!isStringTooLongError(failure)) {
      throw failure;
    }
    const { error, line } = tooLongError(command);
    report(line);
    throw error;
  }
  return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
}

const startHere = "Start with validate and balance.";

// No tool reaches beyond the journal store and the config, so none is open-world.
const readAnnotations = { readOnlyHint: true, openWorldHint: false } as const;

// Only replace_transaction discards text, which may hold more than its fields can say; every write but append_transaction without a uuid is safe to repeat.
const writeAnnotations = { readOnlyHint: false, openWorldHint: false } as const;

const writeHelp =
  "The first journal is the focus journal, the one written, and it must be given by address. " +
  "A warning does not refuse the write, but any error line issue in the changed journal refuses it: nothing is written, and the call fails (isError is true) with ok false, the request issue journal/has-errors and the line issues that say why in the structured answer. " +
  "Every request issue has a code a program reads, such as journal/missing, and fails the call. " +
  "The answer's journals list each journal with the version read, and written names the address the write changed, with its version after the call and whether it changed; changed is false when what was asked is already there. " +
  "Give expectedVersion, a version from an earlier answer, to refuse the write as journal/moved if the journal changed since; without it, the server reads the journal afresh and tries once more when another write lands first. " +
  "In a journal whose include lines read parts, a write changes one part, and written names it as the answer's parts do: expectedVersion is that part's version, so send part with expectedVersion to write a part other than the top part. " +
  "A write stopped by the server's timeout or by a cancellation answers server/write-outcome-unknown and may already have been saved: check the journal before sending it again.";

const uuidHelp = "The server assigns the uuid.";

const expectedVersionSchema = z
  .string()
  .optional()
  .describe(
    "The version, from an earlier answer, of the address the write changes: the focus journal's, or in a journal with parts the version its parts list for the part written. The write is refused as journal/moved if that address has changed since.",
  );

/** The part a write names, as the answer's parts list it. */
function partSchema(what: string) {
  return z
    .string()
    .optional()
    .describe(
      `The part of the focus journal to ${what}, as the answer's parts list it: the journal's own address, one its include lines read, or one that does not exist yet and exactly one of its include lines would read, which the write creates. Any other address is refused as request/not-a-part.`,
    );
}

const declareHelp =
  "Declare an account or commodity before a transaction uses it, so a journal read with ledger's --pedantic still passes. The declaration goes after the last declaration of its kind above the name's first use, or else above the first transaction or that use, or else at the end of the top part, in whichever part of the journal that falls; with part, the same rule within that part, refused as request/part-after-use when the journal uses the name before that part. A name already declared on a line of its own writes nothing and answers changed false; one declared with more, such as a comment or a sub-directive, is refused as journal/declared-differently.";

/**
 * `orchestratorFor` gives the orchestrator one request calls, bound to that request's cancellation signal.
 * `wording` is the attached store's own description of its addresses, given by the host.
 */
export function createMcpServer(
  orchestratorFor: (signal: AbortSignal) => Orchestrator,
  version: string,
  wording: StoreWording = neutralWording,
  report: (line: string) => void = () => undefined,
): McpServer {
  const orchestratorOf = (context: ServerContext): Orchestrator =>
    orchestratorFor(context.mcpReq.signal);
  const answering = (command: Command, request: unknown, answer: () => Promise<Response>) =>
    answeringReported(command, request, answer, report);
  const answeringWrite = (command: Command, request: unknown, answer: () => Promise<Response>) =>
    answeringWriteReported(command, request, answer, report);
  const toResourceText = (uri: URL, command: Command, listing: () => Promise<Response>) =>
    resourceTextReported(uri, command, listing, report);
  const journalsInput = { journals: journalsSchemaOf(wording) };
  const createsHelp = wording.creates;
  const server = new McpServer({ name: "ledgerlib", version });

  server.registerTool(
    "validate",
    {
      description: `Check a set of journals and report every diagnostic found in them. ${startHere} Error line issues are findings in the answer, not a failed call.`,
      inputSchema: z.strictObject(journalsInput),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("validate", args, () => orchestratorOf(context).validate(journalFields(args))),
  );

  server.registerTool(
    "balance",
    {
      description: `Show the balance of every account in a set of journals, optionally valued at market prices, for a period, the accounts or payees that match, and to a depth or as a flat list. The answer's rows give each account shown, as kind "account" with its full name, depth and amounts, then the total as kind "grand-total"; with flat every account row's depth is 0. A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator). ${startHere}`,
      inputSchema: z.strictObject({
        ...journalsInput,
        ...valuationInput,
        ...filterInput,
        sort: z
          .string()
          .optional()
          .describe(
            "Order sibling accounts by total or account, as a comma list with - before a key for descending, such as -total. With flat it orders the whole list, account by the full name.",
          ),
        flat: z
          .boolean()
          .optional()
          .describe(
            "List each account with postings of its own by its full name, its total rolled up from its sub-accounts, instead of an indented tree. A parent with no postings of its own is left out. It does not take depth.",
          ),
      }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("balance", args, () =>
        orchestratorOf(context).balance({
          ...journalFields(args),
          ...valuationFields(args),
          ...filterFields(args),
          ...(args.flat === undefined ? {} : { flat: args.flat }),
        }),
      ),
  );

  server.registerTool(
    "budget",
    {
      description:
        "Compare each budgeted account's actual amount with its budget, from the periodic transactions (the lines that open with ~), for a period and the accounts that match, with a block of rows per interval when one is given. With a period the report covers exactly it; without one it covers the focus journal's first to last transaction, each budget aligned to its own interval, and runs on to now when that is given and later, never today's date. The answer's rows give each account shown in each block as kind \"budget-account\" with its full name, depth, begin, end (the day after its last day), actual, budget, difference (the actual less the budget) and percent, then the block's total as kind \"budget-total\" with the same fields but account and depth. percent is the actual as a percent of the budget rounded half to even, null when there is no budget to divide by or the commodities differ. An account with neither an actual nor a budget in a block is left out of it. The report values nothing and reads no payee or sort. A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator).",
      inputSchema: z.strictObject({ ...journalsInput, ...budgetInput }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("budget", args, () =>
        orchestratorOf(context).budget({ ...journalFields(args), ...budgetFields(args) }),
      ),
  );

  server.registerTool(
    "register",
    {
      description: `List the postings of the accounts and payees that match, in journal order with a running total, or with an interval each account's sum per period. Use it to see how a balance came about, or spending by month, after validate and balance. The answer's rows give each posting as kind "posting" with its date, payee, uuid, account, amounts and running total, or each period as kind "period" with its begin, its end (the day after its last day), account, amounts and running total. A posting's uuid is null when its transaction has none or the uuid plugin is not loaded. A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator). ${pageWording}`,
      inputSchema: z.strictObject({
        ...journalsInput,
        ...valuationInput,
        ...filterInput,
        interval: intervalSchema.optional(),
        ...pageInput,
        sort: z
          .string()
          .optional()
          .describe(
            "Order the rows by date, amount, payee or account (amount or account with an interval), as a comma list with - before a key for descending, such as payee, -amount.",
          ),
      }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("register", args, () =>
        orchestratorOf(context).register({
          ...journalFields(args),
          ...valuationFields(args),
          ...filterFields(args),
          ...pageFields(args),
        }),
      ),
  );

  server.registerTool(
    "lots",
    {
      description:
        'List the open lots held in the accounts that match the patterns, every disposal of their lots, and the realised gain. Use it after validate and balance when holdings or gains need explaining. The answer\'s rows give each open lot as kind "lot" with its account, commodity, open quantity, lot price (null without one), cost basis of the open units (null when unknown), date and note; each disposal as kind "disposal" with its date, account, quantity, proceeds, basis and gain (each null when unknown) and the lot it closed; then, last, the realised gain as kind "realised-gain" with the known gains per commodity and disposalsLeftOut, how many disposals have an unknown gain. Each lot and disposal row, and the lot a disposal closed, name their transaction by uuid alone, null when the transaction has none or the uuid plugin is not loaded; the transactions tool gives where a transaction with a uuid is. A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator). A disposal\'s rounded gains need not add up to the rounded total in the text. The realised gain is the last row of the whole report, so only the last page holds it. ' +
        pageWording,
      inputSchema: z.strictObject({
        ...journalsInput,
        patterns: patternsSchema.optional(),
        ...pageInput,
      }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("lots", args, () =>
        orchestratorOf(context).lots({
          ...journalFields(args),
          ...patternFields(args),
          ...pageFields(args),
        }),
      ),
  );

  server.registerTool(
    "instruments",
    {
      description:
        'Report each placement of the deposits, bills and bonds in the accounts that match the patterns, as of now or the date given: its maturity, principal, accrued interest, value, maturity value and what it has earned, valued at market prices with market or exchange. Use it after validate and balance to see what fixed-term holdings are worth. The answer\'s rows start with kind "as-of" and the date reported at, then give each placement as kind "placement" with its account, instrument (deposit, bill or bond), maturity, date, closedOn (null while open), open quantity, principal, accrued, value, maturityValue and earned, and the uuid of the transaction that opened it, its only pointer to the journal, null when it has none or the uuid plugin is not loaded; the transactions tool gives where a transaction with a uuid is. A row amount is exact: a value whose decimals never end is rounded to the decimals cap, with its exact value beside it as fraction (numerator and denominator).',
      inputSchema: z.strictObject({
        ...journalsInput,
        market: marketSchema.optional(),
        exchange: exchangeSchema.optional(),
        now: nowSchema.optional(),
        patterns: patternsSchema.optional(),
      }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("instruments", args, () =>
        orchestratorOf(context).instruments({
          ...journalFields(args),
          ...valuationFields(args),
          ...patternFields(args),
        }),
      ),
  );

  server.registerTool(
    "transactions",
    {
      description: `List the focus journal's transactions as rows of kind "transaction", each with its uuid (null when it has none), its line, its part's address and include chain in a journal with parts, and the fields a write takes: date, status, code, payee, note, tags and postings, each amount and cost exactly as written. lostOnReplace lists what a transaction holds that the fields cannot, such as a lot annotation or a tag with no value, which replace_transaction would discard even when it is given every field. beyondFields lists that and any cost or tag, which replace_transaction discards when it is not given them. The output lists the transactions as text, one line each, with beyondFields after also. Use it to find the uuid replace_transaction takes, and to find where a transaction is from the uuid a lots, instruments or register row names; run assign_uuids first if transactions have no uuid. ${pageWording}`,
      inputSchema: z.strictObject({ ...journalsInput, ...pageInput }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("transactions", args, () =>
        orchestratorOf(context).transactions({ ...journalFields(args), ...pageFields(args) }),
      ),
  );

  server.registerTool(
    "print",
    {
      description: `Print the focus journal's transactions that the patterns, payees and dates select as ledger input, in journal order with the transactions of its parts at their include lines, one blank line apart: laid out in the formatter style the journal declares, or as written, and always as written with raw. An account pattern or a payee pattern selects whole transactions, so every posting of a selected transaction is printed, under its account as written. It prints no directive, comment, price or include line, so ledger may read a selection differently from the journal, for example when a balance assertion counts on a transaction the dates leave out. The answer's rows give each printed transaction as kind "printed-transaction", with its uuid (null when it has none) and the fields the transactions tool lists, but not its line or address: the transactions tool gives where a transaction with a uuid is. ${pageWording}`,
      inputSchema: z.strictObject({
        ...journalsInput,
        begin: z
          .string()
          .optional()
          .describe(`Print transactions dated on or after this date, ${dateForms}.`),
        end: z
          .string()
          .optional()
          .describe(`Print transactions dated before this date, ${dateForms}.`),
        period: z
          .string()
          .optional()
          .describe(
            "A span of dates such as 2024-03 or from 2024-01-01 to 2024-07-01, with no interval. Dates are written in full; relative dates such as last month are refused. begin and end replace its dates.",
          ),
        payees: z
          .array(z.string())
          .optional()
          .describe(
            "Case-insensitive regular expressions matched against each transaction's payee. When patterns are given too, a transaction is printed when its payee matches any of the payees and one of its accounts any of the patterns. A | in a payee pattern is refused; give each alternative as its own entry.",
          ),
        patterns: z
          .array(z.string())
          .optional()
          .describe(
            "Case-insensitive regular expressions; a transaction is printed when one of its accounts, as written, matches one. A | splits a pattern into two, each read on its own.",
          ),
        raw: z
          .boolean()
          .optional()
          .describe(
            "Print each transaction as written, even when the journal declares a formatter style.",
          ),
        ...pageInput,
      }),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (args, context) =>
      answering("print", args, () =>
        orchestratorOf(context).print({
          ...journalFields(args),
          ...filterFields(args),
          ...(args.raw === undefined ? {} : { raw: args.raw }),
          ...pageFields(args),
        }),
      ),
  );

  server.registerTool(
    "journal_addresses",
    {
      description: `List the journals the journal store holds, as rows of kind "journal-address", each with the address the other tools take. ${wording.listing} Use it first to find what there is to read.`,
      inputSchema: z.strictObject({}),
      outputSchema: responseSchema,
      annotations: readAnnotations,
    },
    async (_arguments, context) =>
      answering("journal_addresses", {}, () => orchestratorOf(context).journalAddresses()),
  );

  server.registerTool(
    "append_transaction",
    {
      description: `Add a transaction to the end of the focus journal, or with part to the end of that part of it. On a journal with parts, a transaction goes to the end of its top part, the journal's own address, unless part names another part; name the part to keep the top part short. ${writeHelp} Give uuid to make the call safe to repeat: the transaction is written under it, and sending the same transaction with the same uuid again writes nothing and answers changed false, in whichever part it is, though a part that is not a part of the journal is refused first; without one, the server assigns one. ${createsHelp} The answer's output is the text added, and its row is the transaction with its uuid.`,
      inputSchema: z.strictObject({
        ...journalsInput,
        uuid: z
          .string()
          .optional()
          .describe(
            "A uuid of your own for the transaction: one line of text with no space at either end, compared exactly.",
          ),
        part: partSchema("add the transaction to"),
        expectedVersion: expectedVersionSchema,
        transaction: transactionSchema,
      }),
      outputSchema: responseSchema,
      annotations: { ...writeAnnotations, destructiveHint: false, idempotentHint: false },
    },
    async (args, context) =>
      answeringWrite("append_transaction", args, () => {
        const request: AppendTransactionRequest = {
          ...journalFields(args),
          ...(args.uuid === undefined ? {} : { uuid: args.uuid }),
          ...partFields(args),
          ...versionFields(args),
          transaction: transactionFields(args.transaction),
        };
        return orchestratorOf(context).appendTransaction(request);
      }),
  );

  server.registerTool(
    "replace_transaction",
    {
      description: `Replace the one transaction of the focus journal that has the given uuid, keeping that uuid; in a journal with parts it writes the part that holds it. The fields it already has, already laid out as this server writes them, write nothing. Send every field the transaction should keep, as the transactions tool gives them. A cost or tag left out is removed. ${writeHelp} Find the uuid with the transactions tool, whose rows list in lostOnReplace what a replace discards even when it is given every field; run assign_uuids first if the transaction has none.`,
      inputSchema: z.strictObject({
        ...journalsInput,
        uuid: z.string().describe("The uuid of the transaction to replace."),
        expectedVersion: expectedVersionSchema,
        transaction: transactionSchema,
      }),
      outputSchema: responseSchema,
      annotations: { ...writeAnnotations, destructiveHint: true, idempotentHint: true },
    },
    async (args, context) =>
      answeringWrite("replace_transaction", args, () => {
        const request: ReplaceTransactionRequest = {
          ...journalFields(args),
          ...versionFields(args),
          uuid: args.uuid,
          transaction: transactionFields(args.transaction),
        };
        return orchestratorOf(context).replaceTransaction(request);
      }),
  );

  server.registerTool(
    "declare_account",
    {
      description: `Add an account declaration to the focus journal. ${writeHelp} ${createsHelp} ${declareHelp}`,
      inputSchema: z.strictObject({
        ...journalsInput,
        account: z.string().describe("The account to declare, such as Assets:Bank:Checking."),
        part: partSchema("declare the account in"),
        expectedVersion: expectedVersionSchema,
      }),
      outputSchema: responseSchema,
      annotations: { ...writeAnnotations, destructiveHint: false, idempotentHint: true },
    },
    async (args, context) =>
      answeringWrite("declare_account", args, () => {
        const request: DeclareAccountRequest = {
          ...journalFields(args),
          ...partFields(args),
          ...versionFields(args),
          account: args.account,
        };
        return orchestratorOf(context).declareAccount(request);
      }),
  );

  server.registerTool(
    "declare_commodity",
    {
      description: `Add a commodity declaration to the focus journal. ${writeHelp} ${createsHelp} ${declareHelp}`,
      inputSchema: z.strictObject({
        ...journalsInput,
        commodity: z.string().describe('The commodity to declare, such as "USD".'),
        part: partSchema("declare the commodity in"),
        expectedVersion: expectedVersionSchema,
      }),
      outputSchema: responseSchema,
      annotations: { ...writeAnnotations, destructiveHint: false, idempotentHint: true },
    },
    async (args, context) =>
      answeringWrite("declare_commodity", args, () => {
        const request: DeclareCommodityRequest = {
          ...journalFields(args),
          ...partFields(args),
          ...versionFields(args),
          commodity: args.commodity,
        };
        return orchestratorOf(context).declareCommodity(request);
      }),
  );

  server.registerTool(
    "assign_uuids",
    {
      description: `Give every transaction of the focus journal that has no uuid one, so replace_transaction can find it later. ${writeHelp} ${uuidHelp} On a journal with parts it writes the one part with transactions that have no uuid, or with part that part; when several parts have them it is refused as request/part-required, naming each, so send one call per part with part.`,
      inputSchema: z.strictObject({
        ...journalsInput,
        part: partSchema("give uuids in"),
        expectedVersion: expectedVersionSchema,
      }),
      outputSchema: responseSchema,
      annotations: { ...writeAnnotations, destructiveHint: false, idempotentHint: true },
    },
    async (args, context) =>
      answeringWrite("assign_uuids", args, () =>
        orchestratorOf(context).assignUuids({
          ...journalFields(args),
          ...partFields(args),
          ...versionFields(args),
        }),
      ),
  );

  server.registerResource(
    "journal-addresses",
    "ledgerlib://journal-addresses",
    {
      description: `The journals the journal store holds, as journal_addresses lists them. ${wording.listing}`,
      mimeType: "application/json",
    },
    async (uri, context) =>
      toResourceText(uri, "journal_addresses", () => orchestratorOf(context).journalAddresses()),
  );

  server.registerResource(
    "rules",
    "ledgerlib://rules",
    {
      description:
        'Every validation rule in use, with its plugin and severity, as rows of kind "rule".',
      mimeType: "application/json",
    },
    async (uri, context) => toResourceText(uri, "rules", () => orchestratorOf(context).rules()),
  );

  server.registerResource(
    "plugins",
    "ledgerlib://plugins",
    {
      description:
        'The config in use, as a row of kind "config", then every plugin in use and the reports it provides, as rows of kind "plugin".',
      mimeType: "application/json",
    },
    async (uri, context) => toResourceText(uri, "plugins", () => orchestratorOf(context).plugins()),
  );

  return server;
}
