import { expect, it } from "vitest";
import { version, versionText } from "./version.js";

// The bundler writes the version and the commit into the built tool; a test of the built tool
// holds them to the package's version and a commit. Run from its sources, the tool has neither to
// give, and never claims one.
it("says it runs from its sources, not a released version, when it is not built", () => {
  expect(version).toBe("source");
  expect(versionText).toBe("source\nbuild source+source\n");
});
