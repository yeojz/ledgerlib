import { PassThrough, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { Response } from "@ledgerlib/orchestrator";
import { describe, expect, it } from "vitest";
import { guardAnswers } from "./answer-transport.js";
import { serverTransport } from "./run-server.js";
import { requestIssuesOf } from "@ledgerlib/orchestrator/internal";

// A value JSON cannot write, as a message longer than the longest string fails: the error is
// thrown while the message is turned into text, before anything reaches standard output.
const tooLong = {
  toJSON(): never {
    throw new RangeError("Invalid string length");
  },
};

const tooLongMessage =
  "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period.";

/** The register pages, so its advice adds a page to the ways of narrowing it. */
const registerTooLongMessage =
  "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for fewer rows, with account patterns, payees or a period, or for a page of them, with offset and limit.";

function setup() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let output = "";
  stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const lines: string[] = [];
  const transport = guardAnswers(new StdioServerTransport(stdin, stdout), (line) => {
    lines.push(line);
  });
  const replies = () =>
    output
      .split("\n")
      .filter((text) => text !== "")
      .map((text) => JSON.parse(text) as Record<string, unknown>);
  return { transport, stdout, lines, replies };
}

describe("an answer too long to send", () => {
  it("asks for a smaller limit when the answer it replaces is a page", async () => {
    const { transport, replies } = setup();
    await transport.start();
    await transport.send({
      jsonrpc: "2.0",
      id: 3,
      result: {
        content: [{ type: "text", text: "..." }],
        structuredContent: { ok: true, command: "print", journals: [], rows: tooLong, rowCount: 9 },
      },
    });
    const [reply] = replies();
    const result = reply?.["result"] as { readonly structuredContent: Response } | undefined;
    expect(requestIssuesOf(result?.structuredContent.diagnostics ?? [])[0]?.message).toBe(
      "The answer is too long to send: it is longer than the server can put in one message, however much memory it has. Sending the same request again fails the same way. Ask for a smaller limit, and for the rows after it with a later offset.",
    );
    await transport.close();
  });

  it("answers a tool at once with request/answer-too-long in place of its answer, and logs once", async () => {
    const { transport, lines, replies } = setup();
    await transport.start();
    const journals = [{ name: "main", address: "main.journal", version: "v1" }];
    await expect(
      transport.send({
        jsonrpc: "2.0",
        id: 2,
        result: {
          content: [{ type: "text", text: "..." }],
          structuredContent: { ok: true, command: "register", journals, rows: tooLong },
        },
      }),
    ).resolves.toBeUndefined();
    const response = {
      ok: false,
      command: "register",
      diagnostics: [
        {
          on: "request",
          kind: "request",
          code: "request/answer-too-long",
          subject: "register",
          message: registerTooLongMessage,
        },
      ],
      journals,
    };
    expect(replies()).toEqual([
      {
        jsonrpc: "2.0",
        id: 2,
        result: {
          content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
          structuredContent: response,
          isError: true,
        },
      },
    ]);
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to register was too long to send, so the server answered request/answer-too-long instead.",
    ]);
    await transport.close();
  });

  it("answers any other request with a JSON-RPC error carrying the same message", async () => {
    const { transport, lines, replies } = setup();
    await transport.start();
    await transport.send({ jsonrpc: "2.0", id: 5, result: { contents: tooLong } });
    expect(replies()).toEqual([
      { jsonrpc: "2.0", id: 5, error: { code: -32603, message: tooLongMessage } },
    ]);
    expect(lines).toEqual([
      "ledgerlib-mcp: the answer to request 5 was too long to send, so the server answered with an error instead.",
    ]);
    await transport.close();
  });

  it("leaves every answer that can be sent as it is", async () => {
    const { transport, lines, replies } = setup();
    await transport.start();
    const answer = { jsonrpc: "2.0" as const, id: 3, result: { content: [] } };
    await transport.send(answer);
    expect(replies()).toEqual([answer]);
    expect(lines).toEqual([]);
    await transport.close();
  });

  it("leaves an answer that cannot be sent for another reason, such as a BigInt, to the transport", async () => {
    const { transport, lines, replies } = setup();
    await transport.start();
    await expect(
      transport.send({ jsonrpc: "2.0", id: 7, result: { contents: [{ amount: 1n }] } }),
    ).rejects.toThrow("BigInt");
    expect(replies()).toEqual([]);
    expect(lines).toEqual([]);
    await transport.close();
  });

  it("leaves a message that answers no request to the transport", async () => {
    const { transport, lines, replies } = setup();
    await transport.start();
    await expect(
      transport.send({
        jsonrpc: "2.0",
        method: "notifications/message",
        params: { data: tooLong },
      }),
    ).rejects.toThrow("Invalid string length");
    expect(replies()).toEqual([]);
    expect(lines).toEqual([]);
    await transport.close();
  });

  it("leaves a failure to write to standard output to the transport", async () => {
    // A pipe whose reader has gone: the write is held back, then fails.
    const closedPipe = new Writable({
      highWaterMark: 1,
      write(_chunk, _encoding, done) {
        setImmediate(() => {
          done(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
        });
      },
    });
    closedPipe.on("error", () => undefined);
    const lines: string[] = [];
    const transport = guardAnswers(
      new StdioServerTransport(new PassThrough(), closedPipe),
      (line) => {
        lines.push(line);
      },
    );
    await transport.start();
    await expect(
      transport.send({ jsonrpc: "2.0", id: 4, result: { content: [] } }),
    ).rejects.toThrow("EPIPE");
    expect(lines).toEqual([]);
  });

  it("guards the transport the server runs on", async () => {
    const stdout = new PassThrough();
    let output = "";
    stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    const lines: string[] = [];
    const transport = serverTransport(new PassThrough(), stdout, (line) => {
      lines.push(line);
    });
    await transport.start();
    await transport.send({ jsonrpc: "2.0", id: 6, result: { contents: tooLong } });
    expect(JSON.parse(output)).toEqual({
      jsonrpc: "2.0",
      id: 6,
      error: { code: -32603, message: tooLongMessage },
    });
    expect(lines).toHaveLength(1);
    await transport.close();
  });
});
