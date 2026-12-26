import { defineConfig } from "vitest/config";

export default defineConfig({
  ssr: {
    resolve: {
      // Vitest merges this with its own server conditions, so the defaults stay.
      conditions: ["@ledgerlib/source"],
    },
  },
  test: {
    include: [
      "packages/*/src/**/*.test.{ts,tsx}",
      "scripts/**/*.test.ts",
      "docs/site/.vitepress/**/*.test.ts",
    ],
    // The import check's planted packages hold a test file on purpose, to show the check skips it.
    exclude: ["**/node_modules/**", "scripts/fixtures/**"],
    passWithNoTests: true,
    // Property tests over generated journals run two pipelines per draw. The slowest take about
    // 4 s here and 9 s under load, and CI runners are several times slower, so vitest's default
    // 5 s fails them with no assertion broken. Tests that assert their own time bound keep it.
    testTimeout: 30_000,
  },
});
