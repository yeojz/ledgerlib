import { describe, expect, it } from "vitest";
import {
  answerTooLongMessage,
  answerTooLongMessageFor,
  budgetAnswerTooLongMessage,
  tooLongToolResult,
} from "./answer-too-long.js";
import { expectOkAsDiagnosticsSay } from "../../orchestrator/test-support/response-ok.js";
import type { Response } from "@ledgerlib/orchestrator";

const messageOf = (command: Parameters<typeof tooLongToolResult>[0]): unknown =>
  (tooLongToolResult(command, []).result.structuredContent as { readonly diagnostics?: unknown })
    .diagnostics;

/** A message up to its advice. */
const opening = (message: string): string => message.slice(0, message.indexOf(" Ask for"));

describe("an answer too long to send", () => {
  it("advises the options of the tool asked for", () => {
    expect(messageOf("balance")).toEqual([
      expect.objectContaining({ code: "request/answer-too-long", message: answerTooLongMessage }),
    ]);
    expect(messageOf("budget")).toEqual([
      expect.objectContaining({
        code: "request/answer-too-long",
        message:
          "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, a shorter period or a longer interval.",
      }),
    ]);
  });

  it("gives the budget its own message, which keeps the opening and replaces the advice", () => {
    expect(answerTooLongMessageFor("budget")).toBe(budgetAnswerTooLongMessage);
    expect(budgetAnswerTooLongMessage).not.toBe(answerTooLongMessage);
    expect(budgetAnswerTooLongMessage).not.toContain("payees");
    expect(opening(budgetAnswerTooLongMessage)).toBe(opening(answerTooLongMessage));
    expect(answerTooLongMessageFor("balance")).toBe(answerTooLongMessage);
    expect(answerTooLongMessageFor("register")).toContain(
      "or for a page of them, with offset and limit",
    );
    expect(answerTooLongMessageFor("lots")).toContain(
      "Ask for fewer rows, with account patterns, or for a page of them, with offset and limit.",
    );
    expect(answerTooLongMessageFor("lots")).not.toContain("payees");
  });
});

describe("the advice for a report that pages", () => {
  it("asks the transactions listing for a page, since it takes no patterns", () => {
    const message = answerTooLongMessageFor("transactions");
    expect(message).toContain("with offset and limit");
    expect(message).not.toContain("payees");
  });

  it("asks print for fewer rows or a page of them", () => {
    const message = answerTooLongMessageFor("print");
    expect(message).toContain("account patterns, payees or a period");
    expect(message).toContain("with offset and limit");
  });
});

describe("the advice for an answer that is already a page", () => {
  it("asks for a smaller limit", () => {
    for (const command of ["transactions", "print"] as const) {
      const message = answerTooLongMessageFor(command, true);
      expect(message).toContain(
        "Ask for a smaller limit, and for the rows after it with a later offset.",
      );
      expect(message).not.toContain("or for a page of them");
      expect(opening(message)).toBe(opening(answerTooLongMessage));
    }
  });

  it("is what a page too long to send is answered with", () => {
    const { result } = tooLongToolResult("print", [], true);
    expectOkAsDiagnosticsSay(result.structuredContent as Response);
    expect((result.structuredContent as { readonly diagnostics?: unknown }).diagnostics).toEqual([
      expect.objectContaining({ message: answerTooLongMessageFor("print", true) }),
    ]);
  });
});
