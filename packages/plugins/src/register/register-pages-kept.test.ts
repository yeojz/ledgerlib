import { describe, expect, it } from "vitest";
import { createRegisterPages, indexesKept, registerIndexKey } from "./register-pages.js";
import type { RegisterIndex } from "./register-pages.js";

const emptyIndex = (): RegisterIndex<never> => ({
  source: { positions: 0, rowsAt: () => [] },
  rowCount: 0,
  checkpoints: [],
});

describe("a register index's name", () => {
  it("differs whenever any word of the request but the moment, or the decimals cap, does, spelling included", () => {
    const keys = [
      registerIndexKey([], 5),
      registerIndexKey([], 6),
      registerIndexKey(["-V", "--now", "2024-06-01"], 5),
      registerIndexKey(["-X", "USD", "--now", "2024-06-01"], 5),
      registerIndexKey(["--", "--now", "2024-06-01"], 5),
      registerIndexKey(["--period", "2024-02"], 5),
      registerIndexKey(["--begin", "2024-02-01", "--end", "2024-03-01"], 5),
      registerIndexKey(["--", "Food"], 5),
      registerIndexKey(["--", "Food", "Transport"], 5),
      registerIndexKey(["--sort", "date"], 5),
      registerIndexKey(["--sort", "-date"], 5),
      registerIndexKey(["--monthly"], 5),
      registerIndexKey(["--depth", "1"], 5),
      registerIndexKey(["-B"], 5),
      registerIndexKey(["--", "@Cafe"], 5),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is the same for the same words and cap", () => {
    expect(registerIndexKey(["--", "Food"], 5)).toBe(registerIndexKey(["--", "Food"], 5));
  });

  // register-pages-moment.test.ts pins why: a register's answer is the same at every moment.
  it("leaves out the moment given with --now, wherever it stands among the flags", () => {
    const valued = registerIndexKey(["-V", "--monthly", "--", "Assets"], 5);
    expect(registerIndexKey(["-V", "--now", "2024-06-01", "--monthly", "--", "Assets"], 5)).toBe(
      valued,
    );
    expect(
      registerIndexKey(["-V", "--monthly", "--now", "2024-06-01 00:00:01", "--", "Assets"], 5),
    ).toBe(valued);
    expect(registerIndexKey(["--now", "2030-01-01", "-V", "--monthly", "--", "Assets"], 5)).toBe(
      valued,
    );
  });
});

describe("the indexes a journal keeps", () => {
  it("builds an index once and answers it again from what it keeps", () => {
    const pages = createRegisterPages();
    let built = 0;
    const build = () => {
      built += 1;
      return emptyIndex();
    };
    const first = pages.indexFor("a", build);
    expect(pages.indexFor("a", build)).toBe(first);
    expect(built).toBe(1);
  });

  it(`keeps the ${String(indexesKept)} used last, a hit counting as a use`, () => {
    const pages = createRegisterPages();
    const builds: string[] = [];
    const ask = (key: string) =>
      pages.indexFor(key, () => {
        builds.push(key);
        return emptyIndex();
      });
    for (const key of ["a", "b", "c", "d"]) {
      ask(key);
    }
    ask("a");
    ask("e");
    expect(builds).toEqual(["a", "b", "c", "d", "e"]);
    ask("a");
    ask("c");
    ask("d");
    ask("e");
    expect(builds).toEqual(["a", "b", "c", "d", "e"]);
    ask("b");
    expect(builds).toEqual(["a", "b", "c", "d", "e", "b"]);
  });
});
