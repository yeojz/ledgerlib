import type { Command } from "./types.js";

/**
 * Whether an error is JavaScript refusing a string longer than the longest it allows, as when a
 * report's text or an answer's JSON grows too long, and not any other error worded the same.
 * It reads the error's kind, name and message rather than asking `instanceof`, so that a
 * RangeError thrown in another context, such as a worker's or a plugin's, still counts.
 */
export function isStringTooLongError(error: unknown): boolean {
  return (
    Object.prototype.toString.call(error) === "[object Error]" &&
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    "message" in error &&
    error.name === "RangeError" &&
    error.message === "Invalid string length"
  );
}

/**
 * How to ask a command for fewer rows: the budget report reads no payees and narrows by its interval too, the
 * transactions listing takes no patterns, the lots report account patterns only, and the reports that page can be asked for a page. A request that already asked
 * for a page is asked for a smaller one.
 */
export function fewerRowsAdvice(command: Command, paged = false): string {
  if (paged) {
    return "Ask for a smaller limit, and for the rows after it with a later offset.";
  }
  switch (command) {
    case "budget":
      return "Ask for fewer rows, with account patterns, a shorter period or a longer interval.";
    case "transactions":
      return "Ask for a page of its rows, with offset and limit.";
    case "print":
    case "register":
      return "Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.";
    case "lots":
      return "Ask for fewer rows, with account patterns, or for a page of them, with offset and limit.";
    default:
      return "Ask for fewer rows, with account patterns, payees or a period.";
  }
}

/** What the orchestrator answers when a report is too long to build, with advice that fits the command asked and whether it asked for a page. */
export function reportTooLongMessage(command: Command, paged = false): string {
  return `The answer is too long to build: its text would be longer than the longest piece of text JavaScript allows, however much memory there is. Sending the same request again fails the same way. ${fewerRowsAdvice(command, paged)}`;
}
