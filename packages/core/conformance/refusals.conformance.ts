import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser/parser.js";
import { expectRowsTile } from "../test-support/tiling.js";

const invalidDirectory = join(import.meta.dirname, "../fixtures/invalid");
const invalidFixtures = readdirSync(invalidDirectory)
  .filter((name) => name.endsWith(".journal"))
  .toSorted();

describe("invalid fixtures", () => {
  it("are found", () => {
    expect(invalidFixtures.length).toBeGreaterThan(0);
  });

  it.each(invalidFixtures)(
    "%s is refused with a diagnostic, and its rows tile its source",
    (name) => {
      const source = readFileSync(join(invalidDirectory, name), "utf8");
      const { tables, diagnostics } = parse(source);
      expect(diagnostics.length).toBeGreaterThan(0);
      expectRowsTile(tables, source);
    },
  );
});
