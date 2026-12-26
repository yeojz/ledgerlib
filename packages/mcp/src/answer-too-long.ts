import {
  ProtocolError,
  ProtocolErrorCode,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import { type Command, type Response, type ResponseJournal } from "@ledgerlib/orchestrator";
import { requestIssue } from "@ledgerlib/orchestrator/internal";

/** Why an answer too long to send failed, before the advice on what to ask for instead. */
const answerTooLongReason =
  "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way.";

/** What an answer too long to send says, to a person and to the assistant reading it. */
export const answerTooLongMessage = `${answerTooLongReason} Ask for fewer rows, with account patterns, payees or a period.`;

/** What an answer too long to send says for the budget, which reads no payees and narrows by its interval too. */
export const budgetAnswerTooLongMessage = `${answerTooLongReason} Ask for fewer rows, with account patterns, a shorter period or a longer interval.`;

/** What an answer too long to send says for the transactions listing, which takes no patterns and gives its rows a page at a time. */
const transactionsAnswerTooLongMessage = `${answerTooLongReason} Ask for a page of its rows, with offset and limit.`;

/** What an answer too long to send says for print and the register, which also give their rows a page at a time. */
const printAnswerTooLongMessage = `${answerTooLongReason} Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.`;

/** What an answer too long to send says for the lots report, which reads account patterns only and gives its rows a page at a time. */
const lotsAnswerTooLongMessage = `${answerTooLongReason} Ask for fewer rows, with account patterns, or for a page of them, with offset and limit.`;

/** What an answer too long to send says for a page, which a smaller limit makes shorter. */
const pageAnswerTooLongMessage = `${answerTooLongReason} Ask for a smaller limit, and for the rows after it with a later offset.`;

/**
 * What an answer too long to send says for a command, with advice that fits it and whether the answer is already a page,
 * as the orchestrator advises for a report too long to build.
 */
export function answerTooLongMessageFor(command: Command, paged = false): string {
  if (paged) {
    return pageAnswerTooLongMessage;
  }
  switch (command) {
    case "budget":
      return budgetAnswerTooLongMessage;
    case "transactions":
      return transactionsAnswerTooLongMessage;
    case "print":
    case "register":
      return printAnswerTooLongMessage;
    case "lots":
      return lotsAnswerTooLongMessage;
    default:
      return answerTooLongMessage;
  }
}

/** A tool's answer in place of one too long to send, keeping its command and journals; `paged` when the answer was a page. */
export function tooLongToolResult(
  command: Command,
  journals: readonly ResponseJournal[],
  paged = false,
): { readonly result: CallToolResult; readonly line: string } {
  const response: Response = {
    ok: false,
    command,
    diagnostics: [
      requestIssue({
        code: "request/answer-too-long",
        subject: command,
        message: answerTooLongMessageFor(command, paged),
      }),
    ],
    journals,
  };
  return {
    result: {
      content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
      structuredContent: { ...response },
      isError: true,
    },
    line: `ledgerlib-mcp: the answer to ${command} was too long to send, so the server answered request/answer-too-long instead.`,
  };
}

/** The JSON-RPC error, internal error -32603, in place of an answer that is text rather than a tool result, such as a resource's. */
export function tooLongError(answering: string): {
  readonly error: ProtocolError;
  readonly line: string;
} {
  return {
    error: new ProtocolError(ProtocolErrorCode.InternalError, answerTooLongMessage),
    line: `ledgerlib-mcp: the answer to ${answering} was too long to send, so the server answered with an error instead.`,
  };
}
