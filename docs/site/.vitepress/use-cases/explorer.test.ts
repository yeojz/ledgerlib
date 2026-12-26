import { describe, expect, it } from "vitest";
import {
  activeRow,
  announcement,
  litLinesOf,
  litOf,
  movedQuestion,
  outputSegments,
  rowMove,
  rowStop,
  toggledPin,
} from "./explorer.ts";

describe("litLinesOf", () => {
  it("gives each line of the question's journal that a range of its lines read covers", () => {
    const lit = litLinesOf({
      file: "a.journal",
      lines: [
        { file: "a.journal", from: 2, to: 4 },
        { file: "b.journal", from: 1, to: 1 },
        { file: "a.journal", from: 9, to: 9 },
      ],
    });
    expect([...lit]).toEqual([2, 3, 4, 9]);
  });

  it("lights nothing for a run that read no lines", () => {
    expect(litLinesOf({ file: "a.journal", lines: [] }).size).toBe(0);
  });
});

describe("movedQuestion", () => {
  it("moves to the next or previous question with the arrow keys, wrapping at the ends", () => {
    expect(movedQuestion(0, "ArrowDown", 3)).toBe(1);
    expect(movedQuestion(0, "ArrowRight", 3)).toBe(1);
    expect(movedQuestion(2, "ArrowDown", 3)).toBe(0);
    expect(movedQuestion(1, "ArrowUp", 3)).toBe(0);
    expect(movedQuestion(0, "ArrowLeft", 3)).toBe(2);
  });

  it("moves to the first or last question with Home and End, and nowhere for another key", () => {
    expect(movedQuestion(1, "Home", 3)).toBe(0);
    expect(movedQuestion(1, "End", 3)).toBe(2);
    expect(movedQuestion(1, "Enter", 3)).toBeUndefined();
  });
});

describe("announcement", () => {
  it("names the question and the spans of its journal the panel lights", () => {
    const question = {
      heading: "The card",
      file: "a.journal",
      lines: [
        { file: "a.journal", from: 2, to: 4 },
        { file: "b.journal", from: 1, to: 1 },
        { file: "a.journal", from: 9, to: 9 },
      ],
    };
    expect(announcement(question)).toBe("The card. Lights lines 2 to 4 and line 9 of a.journal.");
    expect(
      announcement({
        ...question,
        lines: [...question.lines, { file: "a.journal", from: 12, to: 13 }],
      }),
    ).toBe("The card. Lights lines 2 to 4, line 9 and lines 12 to 13 of a.journal.");
  });

  it("counts the spans it lights when there are more than three", () => {
    const lines = [9, 1, 5, 13].map((from) => ({ file: "a.journal", from, to: from + 2 }));
    expect(announcement({ heading: "Glance", file: "a.journal", lines })).toBe(
      "Glance. Lights 4 entries from line 1 to line 15 of a.journal.",
    );
    expect(announcement({ heading: "Glance", file: "a.journal", lines: lines.slice(0, 3) })).toBe(
      "Glance. Lights lines 9 to 11, lines 1 to 3 and lines 5 to 7 of a.journal.",
    );
  });

  it("says so when the question lights no line", () => {
    expect(announcement({ heading: "A typo", file: "a.journal", lines: [] })).toBe(
      "A typo. Lights no line of a.journal.",
    );
  });
});

describe("outputSegments", () => {
  it("joins each row's output lines into one segment, and leaves decoration as its own", () => {
    const rows = [
      { output: { from: 1, to: 2 }, lines: [], fallback: null },
      { output: { from: 3, to: 3 }, lines: [], fallback: null },
    ];
    expect(outputSegments(["a", "b", "c", "----", "0"], rows)).toEqual([
      { text: "a\nb", row: 0 },
      { text: "c", row: 1 },
      { text: "----\n0", row: null },
    ]);
  });

  it("gives output with no rows as one segment", () => {
    expect(outputSegments(["The message."], [])).toEqual([{ text: "The message.", row: null }]);
  });

  it("keeps a blank line between printed transactions as decoration", () => {
    const rows = [
      { output: { from: 1, to: 2 }, lines: [], fallback: null },
      { output: { from: 4, to: 4 }, lines: [], fallback: null },
    ];
    const first = [{ output: { from: 1, to: 1 }, lines: [], fallback: null }];
    expect(outputSegments(["a", "", "----", "0"], first)).toEqual([
      { text: "a", row: 0 },
      { text: "", row: null },
      { text: "----\n0", row: null },
    ]);
    expect(outputSegments(["a", "b", "", "c"], rows)).toEqual([
      { text: "a\nb", row: 0 },
      { text: "", row: null },
      { text: "c", row: 1 },
    ]);
  });
});

describe("the output's rows", () => {
  const none = { hovered: null, focused: null, pinned: null };

  it("shows the hovered row, else the focused one, else the pinned one", () => {
    expect(activeRow(none)).toBeNull();
    expect(activeRow({ ...none, pinned: 2 })).toBe(2);
    expect(activeRow({ ...none, focused: 1, pinned: 2 })).toBe(1);
    expect(activeRow({ hovered: 0, focused: 1, pinned: 2 })).toBe(0);
  });

  it("gives the output's one tab stop to the pinned row, or the first", () => {
    expect([0, 1, 2].map((row) => rowStop(row, null))).toEqual([0, -1, -1]);
    expect([0, 1, 2].map((row) => rowStop(row, 2))).toEqual([-1, -1, 0]);
  });

  it("moves between rows with the arrow keys, Home and End, and nowhere for another key", () => {
    expect(
      ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight", "Home", "End", "Enter"].map(rowMove),
    ).toEqual(["previous", "previous", "next", "next", "first", "last", undefined]);
  });

  it("pins a row, unpins it when chosen again, and lets go of it when a pointer unpins it", () => {
    expect(toggledPin({ ...none, focused: 1 }, 1, "key")).toEqual({
      ...none,
      focused: 1,
      pinned: 1,
    });
    expect(toggledPin({ ...none, pinned: 1 }, 2, "key")).toEqual({ ...none, pinned: 2 });
    expect(toggledPin({ ...none, focused: 1, pinned: 1 }, 1, "key")).toEqual({
      ...none,
      focused: 1,
    });
    expect(toggledPin({ hovered: 1, focused: 1, pinned: 1 }, 1, "pointer")).toEqual(none);
    expect(toggledPin({ hovered: 1, focused: 1, pinned: null }, 1, "pointer")).toEqual({
      hovered: 1,
      focused: 1,
      pinned: 1,
    });
  });

  it("lights the active row's lines, or the whole run's when no row is active", () => {
    const question = {
      file: "a.journal",
      lines: [{ file: "a.journal", from: 1, to: 2 }],
      rows: [{ lines: [{ file: "a.journal", from: 2, to: 2 }] }],
    };
    expect([...litOf(question, 0)]).toEqual([2]);
    expect([...litOf(question, null)]).toEqual([1, 2]);
    expect([...litOf(question, 5)]).toEqual([1, 2]);
  });
});
