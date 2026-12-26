import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// The built core reports the version its manifest holds, which a release rewrites before it
// builds, so the version a plugin's range is checked against is the published one. This test reads
// the built dist folder, so it needs `pnpm build` first, as `pnpm check` runs it.
const entry = pathToFileURL(resolve(import.meta.dirname, "../dist/index.js")).href;
const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"),
) as { version: string };

describe("coreVersion in the built core", () => {
  it("is the version in the core's manifest", () => {
    const printed = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `const { coreVersion } = await import(${JSON.stringify(entry)}); process.stdout.write(coreVersion);`,
      ],
      { encoding: "utf8" },
    );
    expect(printed).toBe(manifest.version);
  });
});
