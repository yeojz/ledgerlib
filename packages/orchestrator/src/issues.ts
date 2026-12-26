/** Who acts on an issue. The list is closed: a program that branches on the kind knows every one. */
export type RequestIssueKind = "config" | "journal" | "request" | "store" | "server";

/** An issue's code: its kind, a slash, then what happened. Codes may be added under a kind, so a program keeps a default branch for one it does not know. */
export type RequestIssueCode<Kind extends RequestIssueKind = RequestIssueKind> =
  `${Kind}/${string}`;

/**
 * Something that stopped a request, with a code a program reads and a message a person reads.
 * Its `subject` is what it is about: the config file or "the built-in config", a journal's address or "the journal store", or the command.
 * The code starts with the kind, which the type checks.
 */
export type RequestIssue = {
  readonly [Kind in RequestIssueKind]: {
    readonly on: "request";
    readonly kind: Kind;
    readonly code: RequestIssueCode<Kind>;
    readonly subject: string;
    readonly message: string;
  };
}[RequestIssueKind];

/** How an HTTP surface would answer a code: `status`, or `ifMatchStatus` when the request carried an If-Match header; null when no answer reaches the caller. Provisional until one is built. */
export type RequestIssueStatus = {
  readonly status: number | null;
  readonly ifMatchStatus?: number;
};

/**
 * Every code the orchestrator, the command-line tool and the MCP server raise, with its provisional HTTP status.
 * The `RequestIssue` type, the MCP output schema and the status table are all read from this one map.
 */
export const requestIssueCodes = {
  "config/invalid": { status: 500 },
  "config/guarded-rule": { status: 500 },
  "config/missing-plugin": { status: 500 },
  "journal/missing": { status: 404 },
  "journal/address-refused": { status: 400 },
  "journal/unreadable": { status: 500 },
  "journal/moved": { status: 409, ifMatchStatus: 412 },
  "journal/unwritable": { status: 409 },
  "journal/has-errors": { status: 422 },
  "journal/entry-not-read": { status: 422 },
  "journal/shared-uuid": { status: 409 },
  "journal/declared-differently": { status: 409 },
  "store/failed": { status: 500 },
  "store/write-outcome-unknown": { status: 500 },
  "request/invalid": { status: 400 },
  "request/unknown-uuid": { status: 404 },
  "request/uuid-taken": { status: 409 },
  "request/not-a-part": { status: 422 },
  "request/part-required": { status: 422 },
  "request/part-after-use": { status: 422 },
  "request/answer-too-long": { status: 422 },
  "server/timeout": { status: 504 },
  "server/cancelled": { status: null },
  "server/lost": { status: 503 },
  "server/write-outcome-unknown": { status: 500 },
  "server/failed": { status: 500 },
} as const satisfies Readonly<Record<RequestIssueCode, RequestIssueStatus>>;

/** A code the orchestrator itself raises. */
export type KnownRequestIssueCode = keyof typeof requestIssueCodes;

type KindOf<Code extends RequestIssueCode> =
  Code extends `${infer Kind extends RequestIssueKind}/${string}` ? Kind : never;

/** The kind a code starts with. */
export function requestIssueKindOf<Code extends RequestIssueCode>(code: Code): KindOf<Code> {
  return code.slice(0, code.indexOf("/")) as KindOf<Code>;
}

/** Builds an issue of one of the orchestrator's own codes, its kind read from the code. */
export function requestIssue({
  code,
  subject,
  message,
}: {
  code: KnownRequestIssueCode;
  subject: string;
  message: string;
}): RequestIssue {
  return { on: "request", kind: requestIssueKindOf(code), code, subject, message } as RequestIssue;
}
