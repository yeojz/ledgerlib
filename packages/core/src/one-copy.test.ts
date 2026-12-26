import { describe, expect, it } from "vitest";
import {
  brand,
  copiesLoadedMessage,
  loadedCopies,
  refuseOtherCopy,
  registerCopy,
  thisCopy,
  type CopyRecord,
} from "./one-copy.js";

const key = Symbol.for("ledgerlib.core");
const advice =
  "A program and its plugins must share one copy, so install @ledgerlib/core once, with every ledgerlib package at one version.";

function copy(version: string): CopyRecord {
  return Object.freeze({ version, brand: Symbol(`copy ${version}`) });
}

function madeBy(made: CopyRecord): object {
  return Object.defineProperty({ kind: "service", name: "example/thing" }, made.brand, {
    value: true,
  });
}

function thrownBy(act: () => void): unknown {
  try {
    act();
  } catch (error) {
    return error;
  }
  throw new Error("nothing was thrown");
}

describe("registerCopy", () => {
  it("lists the first copy on the global, out of sight and fixed in place", () => {
    const scope = {};
    const first = copy("0.1.0");
    const copies = registerCopy(scope, first);
    expect(copies).toEqual([first]);
    expect(Reflect.get(scope, key)).toBe(copies);
    expect(Object.getOwnPropertyDescriptor(scope, key)).toMatchObject({
      enumerable: false,
      writable: false,
      configurable: false,
    });
  });

  it("adds each later copy to the same list, of the same version or another, and throws nothing", () => {
    const scope = {};
    const first = copy("0.1.0");
    const copies = registerCopy(scope, first);
    const second = copy("0.1.0");
    const third = copy("0.2.0");
    expect(registerCopy(scope, second)).toBe(copies);
    expect(registerCopy(scope, third)).toBe(copies);
    expect(copies).toEqual([first, second, third]);
  });

  it("keeps a list of the global's own, not one it inherits", () => {
    const inherited = {};
    const first = copy("0.1.0");
    registerCopy(inherited, first);
    const scope: object = Object.create(inherited);
    const second = copy("0.2.0");
    expect(registerCopy(scope, second)).toEqual([second]);
    expect(Reflect.get(inherited, key)).toEqual([first]);
  });

  it.each([
    ["a global that takes no new properties", Object.preventExtensions({})],
    ["a global whose key holds something else", { [key]: "not a list" }],
  ])("keeps a list of its own on %s", (_label, scope) => {
    const first = copy("0.1.0");
    expect(registerCopy(scope, first)).toEqual([first]);
    expect(registerCopy(scope, copy("0.2.0"))).toHaveLength(1);
  });
});

describe("refuseOtherCopy", () => {
  const own = copy("0.1.0");
  const other = copy("0.2.0");
  const twin = copy("0.1.0");
  const copies = [own, other, twin];

  it("lets through what this copy made, what no copy made and plain values", () => {
    for (const value of [madeBy(own), { kind: "service", name: "x" }, 3, "text", null, undefined]) {
      expect(() => refuseOtherCopy(value, "the service key", copies, own)).not.toThrow();
    }
  });

  it("refuses what a copy of another version made, naming both versions", () => {
    const error = thrownBy(() => refuseOtherCopy(madeBy(other), "the service key", copies, own));
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "CoreCopiesError",
      code: "core/second-copy",
      message: `Two copies of @ledgerlib/core are loaded, 0.1.0 and 0.2.0, and the service key made by 0.2.0 reached 0.1.0. ${advice}`,
    });
  });

  it("refuses what a copy of the same version made, since its keys and classes are its own", () => {
    expect(
      thrownBy(() => refuseOtherCopy(madeBy(twin), 'the plugin "probe"', copies, own)),
    ).toMatchObject({
      code: "core/second-copy",
      message: `Two copies of @ledgerlib/core 0.1.0 are loaded, and the plugin "probe" made by one reached the other. ${advice}`,
    });
  });

  it("finds the brand on a prototype, as tables and views carry it", () => {
    const prototype = Object.defineProperty({}, other.brand, { value: true });
    expect(
      thrownBy(() => refuseOtherCopy(Object.create(prototype), "a view", copies, own)),
    ).toMatchObject({ code: "core/second-copy" });
  });

  it.each([
    ["is longer than 64 characters", `0.1.0-${"a".repeat(59)}`],
    ["is not a version", "0.1.0\nsecret /srv/x"],
    ["is empty", ""],
    ["holds a space", "0.1.0 beta"],
    ["holds markup", "<b>0.1.0</b>"],
  ])("names a version that %s as an unknown version", (_label, version) => {
    const odd = copy(version);
    expect(
      thrownBy(() => refuseOtherCopy(madeBy(odd), "the service key", [own, odd], own)),
    ).toMatchObject({
      message: `Two copies of @ledgerlib/core are loaded, 0.1.0 and an unknown version, and the service key made by an unknown version reached 0.1.0. ${advice}`,
    });
  });

  it("names a version of 64 characters and a build identity in full", () => {
    const long = copy(`0.1.0-${"a".repeat(58)}`);
    const built = copy("0.1.0-rc.1+abc123");
    expect(thrownBy(() => refuseOtherCopy(madeBy(long), "a view", [own, long], own))).toMatchObject(
      { message: expect.stringContaining(`and ${long.version}, and a view`) },
    );
    expect(
      thrownBy(() => refuseOtherCopy(madeBy(built), "a view", [own, built], own)),
    ).toMatchObject({ message: expect.stringContaining("0.1.0 and 0.1.0-rc.1+abc123,") });
  });
});

describe("copiesLoadedMessage", () => {
  it("says nothing while one copy is loaded", () => {
    expect(copiesLoadedMessage([copy("0.1.0")])).toBeUndefined();
  });

  it("names every loaded version in load order, and says what must not cross", () => {
    expect(copiesLoadedMessage([copy("0.1.0"), copy("0.2.0")])).toBe(
      `More than one copy of @ledgerlib/core is loaded: 0.1.0 and 0.2.0. A plugin, key, table or view made by one copy must not reach another: where it does, the run fails with core/second-copy. ${advice}`,
    );
    expect(copiesLoadedMessage([copy("0.1.0"), copy("0.1.0"), copy("0.2.0")])).toContain(
      "is loaded: 0.1.0, 0.1.0 and 0.2.0.",
    );
  });
});

describe("this copy", () => {
  it("is listed on this realm's global as it loads, as run from the sources", () => {
    expect(thisCopy.version).toBe("source");
    expect(Object.isFrozen(thisCopy)).toBe(true);
    expect(Reflect.get(globalThis, key)).toBe(loadedCopies);
    expect(loadedCopies).toContain(thisCopy);
  });

  it("brands what it makes, out of sight, so refuseOtherCopy lets it through", () => {
    const made = brand({ kind: "service", name: "example/thing" });
    expect(Object.keys(made)).toEqual(["kind", "name"]);
    expect(Object.getOwnPropertyDescriptor(made, thisCopy.brand)).toMatchObject({
      value: true,
      enumerable: false,
      writable: false,
    });
    expect(() => refuseOtherCopy(made, "the service key")).not.toThrow();
    expect(Symbol.keyFor(thisCopy.brand)).toBeUndefined();
  });
});
