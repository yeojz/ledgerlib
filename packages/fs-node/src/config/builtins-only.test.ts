import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The module as a build that writes `value` for the constant reads it. */
async function builtWith(value: unknown): Promise<boolean> {
  vi.stubGlobal("LEDGERLIB_BUILD_BUILTINS_ONLY", value);
  vi.resetModules();
  return (await import("./builtins-only.js")).builtinsOnly;
}

describe("builtinsOnly", () => {
  it("is off when the build sets no constant, as in the published packages", async () => {
    vi.resetModules();
    expect((await import("./builtins-only.js")).builtinsOnly).toBe(false);
  });

  it.each([true, "true"])("is on when the build sets it to %j", async (value) => {
    expect(await builtWith(value)).toBe(true);
  });

  it.each([false, "false", ""])("is off when the build sets it to %j", async (value) => {
    expect(await builtWith(value)).toBe(false);
  });
});
