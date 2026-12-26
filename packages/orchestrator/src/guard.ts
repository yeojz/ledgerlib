import { isStringTooLongError, reportTooLongMessage } from "./answer-too-long.js";
import { journalsOfRequest } from "./check-request-shape.js";
import { configRequestIssues } from "./configured-host.js";
import { copiesRefusalOf } from "./core-copies.js";
import { asksForPage } from "./page-request.js";
import { requestIssue, type RequestIssue } from "./issues.js";
import { stopped } from "./stopped.js";
import type { Command, ConfigSource, Response, LineIssue, ReadOrchestrator } from "./types.js";

/** The command each read and listing method answers as. */
export const readCommandOf = {
  validate: "validate",
  balance: "balance",
  register: "register",
  budget: "budget",
  lots: "lots",
  instruments: "instruments",
  transactions: "transactions",
  print: "print",
  rules: "rules",
  plugins: "plugins",
  journalAddresses: "journal_addresses",
} as const satisfies Readonly<Record<keyof ReadOrchestrator, Command>>;

/**
 * The answer when something the orchestrator calls throws, so that every answer is a response:
 * `request/answer-too-long` when the answer's text would be longer than the longest string, as for
 * a report of very many rows, `config/invalid` about `configSource` when the core refused what
 * another copy of it made, in the core's words, and `server/failed` for any other fault, such as a
 * plugin's.
 */
export function failedResponse({
  command,
  error,
  request,
  configSource,
}: {
  command: Command;
  error: unknown;
  request?: unknown;
  configSource?: ConfigSource;
}): Response {
  const refusal = copiesRefusalOf(error);
  if (refusal !== undefined && configSource !== undefined) {
    return stopped({
      command,
      requestIssues: configRequestIssues(configSource, [refusal]),
      journals: journalsOfRequest(request),
    });
  }
  if (isStringTooLongError(error)) {
    return stopped({
      command,
      requestIssues: [
        requestIssue({
          code: "request/answer-too-long",
          subject: command,
          message: reportTooLongMessage(command, asksForPage(request)),
        }),
      ],
      journals: journalsOfRequest(request),
    });
  }
  // An error from another context is not an instance of this one's Error, so its name and message are read as fields.
  const cause =
    typeof error === "object" && error !== null && "name" in error && "message" in error
      ? `${String(error.name)}: ${String(error.message)}`
      : String(error);
  return stopped({
    command,
    requestIssues: [
      requestIssue({
        code: "server/failed",
        subject: command,
        message: `The ${command} request failed (${cause}). This is a fault in ledgerlib or a plugin it runs, not in the request.`,
      }),
    ],
    journals: journalsOfRequest(request),
  });
}

type ResponseMethods = Readonly<Record<string, (request: never) => Promise<Response>>>;

/** Answers a method that throws or rejects as `failedResponse` does, so a caller with no worker in between still gets a response. */
export function guardEveryMethod<Methods extends ResponseMethods>(
  methods: Methods,
  commandOf: Readonly<Record<keyof Methods, Command>>,
  configSource?: ConfigSource,
): Methods {
  return Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [
      name,
      async (request: never): Promise<Response> => {
        try {
          return await method(request);
        } catch (error) {
          return failedResponse({
            command: commandOf[name as keyof Methods],
            error,
            request,
            ...(configSource === undefined ? {} : { configSource }),
          });
        }
      },
    ]),
  ) as Methods;
}

/** `journal/has-errors` about the first journal with an error line issue, or undefined when none has one. */
export function hasErrorsIssue({
  command,
  lineIssues,
  refused,
}: {
  command: Command;
  lineIssues: readonly LineIssue[];
  refused: string;
}): RequestIssue | undefined {
  const first = lineIssues.find(({ severity }) => severity === "error");
  if (first === undefined) {
    return undefined;
  }
  const subject = first.address ?? first.journal;
  return requestIssue({
    code: "journal/has-errors",
    subject,
    message: `${subject} has an error, so ${command} ${refused}. Fix the errors the diagnostics list, then try again.`,
  });
}
