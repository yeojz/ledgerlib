import { expect, it, vi } from "vitest";

// A dev server's reload, or a test that resets its modules, evaluates the core again in the same
// realm: a second copy, of the same version, on the same global.
const journal = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";

it("loads again after its modules are reset, runs warned, and refuses what the first load made", async () => {
  const first = await import("./index.js");
  vi.resetModules();
  const second = await import("./index.js");
  expect(second.createHost).not.toBe(first.createHost);

  const own = await second
    .createHost({ plugins: [] })
    .run({ focus: "main", journals: new Map([["main", second.parse(journal).tables]]) });
  expect(own.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
    {
      code: "core/copies-loaded",
      message: `More than one copy of @ledgerlib/core is loaded: source and source. A plugin, key, table or view made by one copy must not reach another: where it does, the run fails with core/second-copy. ${advice}`,
    },
  ]);

  await expect(
    second
      .createHost({ plugins: [] })
      .run({ focus: "main", journals: new Map([["main", first.parse(journal).tables]]) }),
  ).rejects.toMatchObject({
    code: "core/second-copy",
    message: `Two copies of @ledgerlib/core source are loaded, and the tables of journal "main" made by one reached the other. ${advice}`,
  });
});
