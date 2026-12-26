import type * as columns from "./columns.js";
import type { Columns } from "./columns-type.js";
import { describe, expect, it } from "vitest";

/** Whether two types are the same, compared as the compiler compares them. */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe("Columns", () => {
  it("names exactly what @ledgerlib/core/columns exports at run time", () => {
    const same: Same<Columns, Readonly<typeof columns>> = true;
    expect(same).toBe(true);
  });
});
