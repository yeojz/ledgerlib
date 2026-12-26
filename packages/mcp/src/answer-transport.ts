import {
  isJSONRPCResultResponse,
  serializeMessage,
  type JSONRPCMessage,
  type Transport,
  type TransportSendOptions,
} from "@modelcontextprotocol/server";
import { type Command, type ResponseJournal } from "@ledgerlib/orchestrator";
import { isStringTooLongError } from "@ledgerlib/orchestrator/internal";
import { tooLongError, tooLongToolResult } from "./answer-too-long.js";

type ToolAnswer = {
  readonly command: Command;
  readonly journals: readonly ResponseJournal[];
  /** Whether the answer was a page, which a smaller limit makes shorter. */
  readonly paged: boolean;
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}

/** The command and journals of the response a tool result carries as structured content, read without serialising the rest of it. */
function toolAnswerOf(result: unknown): ToolAnswer | undefined {
  const response = isRecord(result) ? result["structuredContent"] : undefined;
  if (!isRecord(response) || typeof response["command"] !== "string") {
    return undefined;
  }
  const journals = Array.isArray(response["journals"]) ? response["journals"] : [];
  return {
    command: response["command"] as Command,
    journals: journals as ResponseJournal[],
    paged: response["rowCount"] !== undefined,
  };
}

// Whether the message itself is too long to be written as JSON; asked only after a send failed,
// so an answer that is sent costs nothing more.
function tooLongToSerialise(message: JSONRPCMessage): boolean {
  try {
    serializeMessage(message);
    return false;
  } catch (error) {
    return isStringTooLongError(error);
  }
}

function replacementFor(
  id: string | number,
  result: unknown,
): { readonly message: JSONRPCMessage; readonly line: string } {
  const tool = toolAnswerOf(result);
  if (tool === undefined) {
    const { error, line } = tooLongError(`request ${String(id)}`);
    return {
      message: { jsonrpc: "2.0", id, error: { code: error.code, message: error.message } },
      line,
    };
  }
  const { result: replacement, line } = tooLongToolResult(tool.command, tool.journals, tool.paged);
  return { message: { jsonrpc: "2.0", id, result: replacement }, line };
}

/**
 * Makes the transport answer a request whose answer cannot be turned into a message, which the
 * protocol library would otherwise drop with nothing sent and nothing logged: a tool gets
 * `request/answer-too-long` in the response its result carries as structured content, and
 * anything else a JSON-RPC error, at once, with one line in the log. A failure to write, such as a
 * closed pipe, is left to the transport.
 */
export function guardAnswers<T extends Transport>(transport: T, report: (line: string) => void): T {
  const send = transport.send.bind(transport);
  transport.send = async (message: JSONRPCMessage, options?: TransportSendOptions) => {
    try {
      await send(message, options);
    } catch (error) {
      if (!isJSONRPCResultResponse(message) || !tooLongToSerialise(message)) {
        throw error;
      }
      const { message: replacement, line } = replacementFor(message.id, message.result);
      report(line);
      await send(replacement, options);
    }
  };
  return transport;
}
