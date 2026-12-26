import { expect } from "vitest";
import type { Response } from "../src/types.js";

/**
 * Checks what the one diagnostics list keeps from the two lists before it: `ok` is false exactly
 * when the answer holds a request issue or an error line issue, and the line issues come before the
 * request issues. Every surface's tests run it over each response that surface builds itself.
 */
export function expectOkAsDiagnosticsSay(response: Response): void {
  const stops = response.diagnostics.some(
    (diagnostic) => diagnostic.on === "request" || diagnostic.severity === "error",
  );
  expect({ command: response.command, ok: response.ok }).toEqual({
    command: response.command,
    ok: !stops,
  });
  const firstRequest = response.diagnostics.findIndex(({ on }) => on === "request");
  const lineAfter = response.diagnostics.findIndex(
    ({ on }, index) => on === "line" && firstRequest !== -1 && index > firstRequest,
  );
  expect(lineAfter).toBe(-1);
}
