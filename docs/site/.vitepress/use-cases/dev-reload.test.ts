import { describe, expect, it } from "vitest";
import { useCaseReload } from "./dev-reload.ts";

describe("useCaseReload", () => {
  it("marks a use case's page changed when its journal or snapshot changes, and nothing otherwise", () => {
    const page = { id: "everyday-ledger.md" };
    const invalidated: object[] = [];
    const asked: string[] = [];
    const server = {
      moduleGraph: {
        getModulesByFile: (file: string) => {
          asked.push(file);
          return file === "/repo/docs/site/use-cases/everyday-ledger.md"
            ? new Set([page])
            : undefined;
        },
        invalidateModule: (module: object) => {
          invalidated.push(module);
        },
      },
    };
    const { handleHotUpdate } = useCaseReload();
    expect(
      handleHotUpdate({
        file: "/repo/docs/site/use-cases/everyday-ledger/runs.snapshot.json",
        server,
      }),
    ).toEqual([page]);
    expect(
      handleHotUpdate({
        file: "/repo/docs/site/use-cases/everyday-ledger/accounts.journal",
        server,
      }),
    ).toEqual([page]);
    expect(invalidated).toEqual([page, page]);
    for (const file of [
      "/repo/docs/site/use-cases/everyday-ledger.md",
      "/repo/docs/site/commands/balance.md",
      "/repo/docs/site/.vitepress/trace/home.journal",
    ]) {
      expect(handleHotUpdate({ file, server })).toBeUndefined();
    }
    expect(asked).toEqual([
      "/repo/docs/site/use-cases/everyday-ledger.md",
      "/repo/docs/site/use-cases/everyday-ledger.md",
    ]);
  });
});
