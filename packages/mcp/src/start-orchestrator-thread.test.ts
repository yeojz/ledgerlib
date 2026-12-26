import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { startOrchestratorThread } from "./start-orchestrator-thread.js";

describe("startOrchestratorThread", () => {
  it("passes what the worker writes to standard output on to the given stream", async () => {
    const folder = mkdtempSync(join(tmpdir(), "ledgerlib-mcp-"));
    const script = join(folder, "noisy-worker.mjs");
    writeFileSync(script, 'console.log("plugin says hello");\n');
    const errors = new PassThrough();
    let text = "";
    errors.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    const parentWrite = vi.spyOn(process.stdout, "write");
    const worker = startOrchestratorThread(
      pathToFileURL(script),
      { folder, configPath: null, extensions: [".journal"] },
      errors,
    );
    await Promise.all([once(worker, "exit"), once(worker.stdout, "close")]);
    expect(text).toBe("plugin says hello\n");
    const parentSaw = parentWrite.mock.calls.some((call) =>
      String(call[0]).includes("plugin says hello"),
    );
    parentWrite.mockRestore();
    expect(parentSaw).toBe(false);
  });
});
