import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  ssr: {
    resolve: {
      // Read the packages from source, as the unit tests do, so a stale build never decides a run.
      conditions: ["@ledgerlib/source"],
    },
  },
  test: {
    include: ["conformance/**/*.conformance.ts"],
  },
});
