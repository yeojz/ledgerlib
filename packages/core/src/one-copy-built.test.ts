import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

// The built core loads beside another copy of itself on one global and runs, warned, but refuses
// what the other copy made where it reaches it, whether the copies load through Node.js's own
// loader or in a vm context with only the language's globals, as an embedded host has. These tests
// read the built dist folder, so they need `pnpm build` first, as `pnpm check` runs it.
const run = promisify(execFile);
const built = resolve(import.meta.dirname, "../dist");
const loader = resolve(import.meta.dirname, "../test-support/load-copies.ts");
const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
) as { version: string };
const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A copy of the built core, built as `version`: the one version literal in it rewritten. */
function copyOfCore(version: string): string {
  const root = mkdtempSync(join(tmpdir(), "ledgerlib-core-copy-"));
  roots.push(root);
  cpSync(built, root, { recursive: true });
  const literal = JSON.stringify(manifest.version);
  const holding = readdirSync(root).filter(
    (name) => name.endsWith(".js") && readFileSync(join(root, name), "utf8").includes(literal),
  );
  const file = join(root, holding[0] ?? "");
  const text = readFileSync(file, "utf8");
  if (holding.length !== 1 || text.split(literal).length !== 2) {
    throw new Error(`The built core holds its version ${literal} other than once in one file`);
  }
  writeFileSync(file, text.replace(literal, JSON.stringify(version)));
  return root;
}

type Load = { readonly folder: string; readonly realm: "node" | number };

async function outcomesOf(loads: readonly Load[], scenario = "none"): Promise<unknown> {
  const { stdout } = await run(process.execPath, [
    "--experimental-vm-modules",
    "--disable-warning=ExperimentalWarning",
    loader,
    JSON.stringify({ loads, scenario }),
  ]);
  return JSON.parse(stdout);
}

function crossing(what: string, own = "0.1.0", theirs = "0.2.0") {
  return {
    name: "CoreCopiesError",
    code: "core/second-copy",
    message:
      own === theirs
        ? `Two copies of @ledgerlib/core ${own} are loaded, and ${what} made by one reached the other. ${advice}`
        : `Two copies of @ledgerlib/core are loaded, ${own} and ${theirs}, and ${what} made by ${theirs} reached ${own}. ${advice}`,
  };
}

const twoLoaded = ["loaded", "loaded"];

describe("the built core", () => {
  const first = copyOfCore("0.1.0");
  const second = copyOfCore("0.2.0");
  const twin = copyOfCore("0.1.0");

  it("loads beside another copy of itself and runs, warned, while nothing crosses", async () => {
    expect(
      await outcomesOf(
        [
          { folder: first, realm: "node" },
          { folder: second, realm: "node" },
        ],
        "warning",
      ),
    ).toEqual({
      loads: twoLoaded,
      scenario: [
        `warning: More than one copy of @ledgerlib/core is loaded: 0.1.0 and 0.2.0. A plugin, key, table or view made by one copy must not reach another: where it does, the run fails with core/second-copy. ${advice}`,
      ],
    });
  });

  it("runs unwarned while it is the one copy loaded", async () => {
    expect(await outcomesOf([{ folder: first, realm: "node" }], "warning")).toEqual({
      loads: ["loaded"],
      scenario: [],
    });
  });

  it.each([
    ["plugin", 'the plugin "probe"'],
    ["tables", 'the tables of journal "books"'],
    ["columns", "the tables"],
    ["service", 'the service key "probe/thing"'],
    ["column", 'the column key "probe/seen"'],
    ["view", "a view"],
  ])(
    "refuses, where the other copy's %s reaches it through Node.js's loader, naming both versions",
    async (scenario, what) => {
      expect(
        await outcomesOf(
          [
            { folder: first, realm: "node" },
            { folder: second, realm: "node" },
          ],
          scenario,
        ),
      ).toEqual({ loads: twoLoaded, scenario: crossing(what) });
    },
  );

  it("refuses what a copy of the same version made", async () => {
    expect(
      await outcomesOf(
        [
          { folder: first, realm: "node" },
          { folder: twin, realm: "node" },
        ],
        "plugin",
      ),
    ).toEqual({ loads: twoLoaded, scenario: crossing('the plugin "probe"', "0.1.0", "0.1.0") });
  });

  it("warns and refuses the same way in a context with only the language's globals", async () => {
    const loads = [
      { folder: first, realm: 1 },
      { folder: second, realm: 1 },
    ];
    expect(await outcomesOf(loads, "tables")).toEqual({
      loads: twoLoaded,
      scenario: crossing('the tables of journal "books"'),
    });
    expect(await outcomesOf(loads, "warning")).toMatchObject({
      loads: twoLoaded,
      scenario: [expect.stringContaining("is loaded: 0.1.0 and 0.2.0.")],
    });
  });

  it("holds one copy in each realm with a global of its own, unwarned", async () => {
    expect(
      await outcomesOf(
        [
          { folder: first, realm: 1 },
          { folder: second, realm: 2 },
        ],
        "warning",
      ),
    ).toEqual({ loads: twoLoaded, scenario: [] });
  });
});
