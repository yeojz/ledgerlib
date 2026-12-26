import { describe, expect, it } from "vitest";
import { type Command, type Response } from "@ledgerlib/orchestrator";
import { requestIssue } from "@ledgerlib/orchestrator/internal";
import type { CliIo } from "./cli-io.js";
import { renderResponseAsJson, renderResponseAsText } from "./render-response.js";

function recordingIo() {
  let stdout = "";
  let stderr = "";
  // The renderers write and do nothing else, so the rest of the io is never reached.
  const io = {
    writeStdout: (text: string) => {
      stdout += text;
    },
    writeStderr: (text: string) => {
      stderr += text;
    },
  } as unknown as CliIo;
  return { io, stdout: () => stdout, stderr: () => stderr };
}

function tooLong(command: Command): Response {
  return {
    ok: false,
    command,
    diagnostics: [
      requestIssue({
        code: "request/answer-too-long",
        subject: command,
        message: "The orchestrator's message.",
      }),
    ],
    journals: [{ name: "main", address: "main.journal" }],
  };
}

describe("a report too long to build", () => {
  it("says so on one line, with the options that narrow balance and register, and exits 1", () => {
    for (const command of ["balance", "register"] as const) {
      const { io, stdout, stderr } = recordingIo();
      expect(renderResponseAsText(tooLong(command), io)).toBe(1);
      expect(stdout()).toBe("");
      expect(stderr()).toBe(
        `The ${command} report is too long to print: its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way. Print fewer rows with account patterns, a payee written @PATTERN, or a period with -b, -e or -p.\n`,
      );
    }
  });

  it("names only the patterns for a report that takes no period", () => {
    for (const command of ["lots", "instruments"] as const) {
      const { io, stderr } = recordingIo();
      expect(renderResponseAsText(tooLong(command), io)).toBe(1);
      expect(stderr()).toBe(
        `The ${command} report is too long to print: its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way. Print fewer rows with account patterns.\n`,
      );
    }
  });

  it("says the budget's own message, which names the limit it met, then the options that narrow it", () => {
    const { io, stdout, stderr } = recordingIo();
    expect(renderResponseAsText(tooLong("budget"), io)).toBe(1);
    expect(stdout()).toBe("");
    expect(stderr()).toBe(
      "The orchestrator's message. With this tool, print fewer rows with account patterns, a period with -b, -e or -p, or a longer interval with -W, -M, --quarterly or -Y.\n",
    );
  });

  it("says so without advice for a command that takes no pattern", () => {
    const { io, stderr } = recordingIo();
    expect(renderResponseAsText(tooLong("transactions"), io)).toBe(1);
    expect(stderr()).toBe(
      "The transactions answer is too long to print: its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way.\n",
    );
  });

  it("exits 1 with --json too, printing the response", () => {
    const { io, stdout, stderr } = recordingIo();
    const response = tooLong("register");
    expect(renderResponseAsJson(response, io)).toBe(1);
    expect(JSON.parse(stdout())).toEqual(response);
    expect(stderr()).toBe("");
  });
});
