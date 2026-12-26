import { describe, expect, it } from "vitest";
import { useCaseSourceReload } from "./source-reload.ts";

describe("useCaseSourceReload", () => {
  it("reloads the browser when a use case's source changes, and leaves every other file to Vite", () => {
    const sent: object[] = [];
    const server = { ws: { send: (message: object) => sent.push(message) } };
    const { handleHotUpdate } = useCaseSourceReload("/repo/docs/site/use-cases");
    expect(
      handleHotUpdate({ file: "/repo/docs/site/use-cases/everyday-ledger.md", server }),
    ).toEqual([]);
    expect(sent).toEqual([{ type: "full-reload" }]);
    for (const file of [
      "/repo/docs/site/use-cases/index.md",
      "/repo/docs/site/use-cases/[slug].md",
      "/repo/docs/site/use-cases/everyday-ledger/accounts.journal",
      "/repo/docs/site/use-cases/everyday-ledger/runs.snapshot.json",
      "/repo/docs/site/use-cases/more/a.md",
      "/repo/docs/site/commands/balance.md",
    ]) {
      expect(handleHotUpdate({ file, server })).toBeUndefined();
    }
    expect(sent).toHaveLength(1);
  });

  it("is a plugin of the dev server only", () => {
    expect(useCaseSourceReload("/repo").apply).toBe("serve");
  });
});
