/*
 * No output may depend on the host's locale data, which an engine without Intl, such as QuickJS
 * embedded in another program, lacks: the lint config refuses Intl and the locale-dependent
 * methods in every package's sources, outside tests. This lints a fixture package with the
 * repository's own config, in a folder of its own, so the fixture never reaches `pnpm lint`.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-locale-lint-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const banned = [
  ["Intl", 'export const numbers = new Intl.NumberFormat("en");'],
  ["Intl through globalThis", "export const intl = globalThis.Intl;"],
  ["toLocaleString", 'export const grouped = (10_000).toLocaleString("en");'],
  ["toLocaleDateString", 'export const day = new Date(0).toLocaleDateString("en");'],
  ["toLocaleTimeString", 'export const time = new Date(0).toLocaleTimeString("en");'],
  ["localeCompare", 'export const order = "a".localeCompare("b");'],
  ["toLocaleUpperCase", 'export const upper = "i".toLocaleUpperCase("tr");'],
  ["toLocaleLowerCase", 'export const lower = "I".toLocaleLowerCase("tr");'],
] as const;

/** The lint findings for one source file laid out at `path` in a copy of the repository's lint config. */
function findingsAt(path: string, text: string): string {
  const folder = mkdtempSync(join(scratch, "case-"));
  copyFileSync(join(root, ".oxlintrc.json"), join(folder, ".oxlintrc.json"));
  const file = join(folder, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${text}\n`);
  // The default format, named so a runner never picks another: on GitHub Actions oxlint writes
  // annotations, which drop the message a restricted property's rule gives.
  const run = spawnSync(
    join(root, "node_modules/.bin/oxlint"),
    ["--format", "default", "-c", join(folder, ".oxlintrc.json"), file],
    { encoding: "utf8" },
  );
  return `${run.stdout}${run.stderr}`;
}

describe("the lint config's ban on the host's locale", () => {
  it.each(banned)("refuses %s in a package's sources", (_name, text) => {
    const found = findingsAt("packages/demo/src/locale.ts", text);
    expect(found).toMatch(/no-restricted-(?:globals|properties)/u);
    expect(found).toContain("host's locale");
  });

  it.each(banned)("refuses %s in a folder within a package's sources", (_name, text) => {
    const found = findingsAt("packages/demo/src/nested/locale.ts", text);
    expect(found).toMatch(/no-restricted-(?:globals|properties)/u);
    expect(found).toContain("host's locale");
  });

  it.each(banned)("allows %s in a package's tests", (_name, text) => {
    expect(findingsAt("packages/demo/src/locale.test.ts", text)).not.toMatch(
      /no-restricted-(?:globals|properties)/u,
    );
  });

  it("allows the words in a comment, and digits grouped by hand", () => {
    const found = findingsAt(
      "packages/demo/src/grouped.ts",
      '// Intl and toLocaleString are not used here.\nexport const grouped = String(10_000).replace(/\\B(?=(?:\\d{3})+$)/gu, ",");',
    );
    expect(found).not.toMatch(/no-restricted-(?:globals|properties)/u);
  });
});
