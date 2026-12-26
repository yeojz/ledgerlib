import { runInNewContext } from "node:vm";
import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { reportTooLongMessage } from "./answer-too-long.js";
import { isStringTooLongError } from "./internal.js";
import { createMemoryStore } from "@ledgerlib/store";
import { requestIssuesOf } from "./diagnostics.js";

/*
 * A report whose text is longer than the longest string JavaScript allows cannot be built, however
 * much memory there is: the orchestrator answers request/answer-too-long, and every
 * other fault server/failed.
 */

const address = "main.journal";
const journal = "account Assets:Bank:Checking\n";

const tooLongMessage =
  "The answer is too long to build: its text would be longer than the longest piece of text JavaScript allows, however much memory there is. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period.";

function validateThrowing(failure: unknown) {
  const throwing = definePlugin({
    name: "throwing",
    validate() {
      throw failure;
    },
  });
  return createOrchestrator({
    store: createMemoryStore({ [address]: journal }),
    config: {
      source: { kind: "built-in" },
      config: { plugins: [...builtinConfig.config.plugins, throwing] },
    },
    now: () => new Date(2025, 0, 2),
  }).validate({ journals: [{ name: "main", address }] });
}

describe("a report too long to build", () => {
  it("advises the options of the report asked for", () => {
    expect(reportTooLongMessage("balance")).toBe(tooLongMessage);
    expect(reportTooLongMessage("budget")).toBe(
      "The answer is too long to build: its text would be longer than the longest piece of text JavaScript allows, however much memory there is. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, a shorter period or a longer interval.",
    );
  });

  it("answers request/answer-too-long, with the request's journals", async () => {
    const response = await validateThrowing(new RangeError("Invalid string length"));
    expect(response).toEqual({
      ok: false,
      command: "validate",
      diagnostics: [
        {
          on: "request",
          kind: "request",
          code: "request/answer-too-long",
          subject: "validate",
          message: tooLongMessage,
        },
      ],
      journals: [{ name: "main", address }],
    });
  });

  it("answers the same for a RangeError from another context", async () => {
    const failure: unknown = runInNewContext('new RangeError("Invalid string length")');
    expect(failure instanceof RangeError).toBe(false);
    const response = await validateThrowing(failure);
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
      "request/answer-too-long",
    ]);
  });

  it("answers server/failed for any other error worded the same, or any other RangeError", async () => {
    for (const failure of [
      new Error("Invalid string length"),
      new TypeError("Invalid string length"),
      new RangeError("Maximum call stack size exceeded"),
      "Invalid string length",
    ]) {
      const response = await validateThrowing(failure);
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "server/failed",
      ]);
    }
  });
});

describe("isStringTooLongError", () => {
  it("is true only of a RangeError saying a string would be too long, from any context", () => {
    expect(isStringTooLongError(new RangeError("Invalid string length"))).toBe(true);
    expect(isStringTooLongError(runInNewContext('new RangeError("Invalid string length")'))).toBe(
      true,
    );
    expect(isStringTooLongError(new RangeError("Invalid array length"))).toBe(false);
    expect(isStringTooLongError(new Error("Invalid string length"))).toBe(false);
    expect(isStringTooLongError(new TypeError("Invalid string length"))).toBe(false);
    expect(isStringTooLongError({ name: "RangeError", message: "Invalid string length" })).toBe(
      false,
    );
    expect(isStringTooLongError("Invalid string length")).toBe(false);
    expect(isStringTooLongError(null)).toBe(false);
    expect(isStringTooLongError(undefined)).toBe(false);
  });
});

describe("the advice for a report that pages", () => {
  it("asks the transactions listing for a page, since it takes no patterns", () => {
    expect(reportTooLongMessage("transactions")).toContain(
      "Ask for a page of its rows, with offset and limit.",
    );
    expect(reportTooLongMessage("transactions")).not.toContain("payees");
  });

  it("asks print for fewer rows or a page of them", () => {
    expect(reportTooLongMessage("print")).toContain(
      "Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.",
    );
  });
});

describe("the advice for a request that already asks for a page", () => {
  it("asks for a smaller limit, whatever the command", () => {
    for (const command of ["transactions", "print"] as const) {
      const message = reportTooLongMessage(command, true);
      expect(message).toContain(
        "Ask for a smaller limit, and for the rows after it with a later offset.",
      );
      expect(message).not.toContain("or for a page of them");
      expect(message).not.toContain("payees");
    }
  });

  it("answers a paged request whose page is too long to build with that advice", async () => {
    const throwing = definePlugin({
      name: "throwing-print",
      reports: {
        print: () => {
          throw new RangeError("Invalid string length");
        },
      },
    });
    const response = await createOrchestrator({
      store: createMemoryStore({ [address]: journal }),
      config: {
        source: { kind: "built-in" },
        config: {
          plugins: [
            ...builtinConfig.config.plugins.filter(({ name }) => name !== "print"),
            throwing,
          ],
        },
      },
      now: () => new Date(2025, 0, 2),
    }).print({ journals: [{ name: "main", address }], limit: 10 });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      expect.objectContaining({
        code: "request/answer-too-long",
        message: reportTooLongMessage("print", true),
      }),
    ]);
  });
});

describe("the advice for the register, which pages", () => {
  it("adds a page to the ways of narrowing it", () => {
    expect(reportTooLongMessage("register")).toContain(
      "Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.",
    );
    expect(reportTooLongMessage("balance")).not.toContain("offset");
  });
});

describe("the advice for the lots report, which pages", () => {
  it("narrows by account patterns, the only filter it takes, or by a page", () => {
    expect(reportTooLongMessage("lots")).toContain(
      "Ask for fewer rows, with account patterns, or for a page of them, with offset and limit.",
    );
    expect(reportTooLongMessage("lots")).not.toContain("payees");
  });
});
