import { describe, expect, it } from "vitest";
import { checkLineLengths } from "./check-line-lengths.js";

/** An insertion at the end of a part's text, as an append makes one. */
function appended(before: string, inserted: string): Parameters<typeof checkLineLengths>[0] {
  return {
    before,
    text: `${before}${inserted}`,
    edit: { start: before.length, end: before.length, inserted },
  };
}

describe("checkLineLengths", () => {
  it.each([
    ["with a line feed", "\n", 4095],
    ["with a carriage return, which counts", "\r\n", 4094],
  ])("takes a line of 4,096 bytes %s and refuses one more", (_name, ending, longest) => {
    expect(checkLineLengths(appended("", `${"a".repeat(longest)}${ending}`)).ok).toBe(true);
    const refused = checkLineLengths(appended("", `${"a".repeat(longest + 1)}${ending}`));
    expect(refused).toMatchObject({
      ok: false,
      failure: expect.stringContaining("would be 4097 bytes long"),
    });
  });

  it.each([
    ["é", 2],
    ["茶", 3],
    ["🫖", 4],
  ])("counts %s as its %i bytes", (character, bytes) => {
    const most = Math.floor(4095 / bytes);
    expect(checkLineLengths(appended("", `${character.repeat(most)}\n`)).ok).toBe(true);
    expect(checkLineLengths(appended("", `${character.repeat(most + 1)}\n`)).ok).toBe(false);
  });

  it("names the line by how it starts, without its indent", () => {
    const refused = checkLineLengths(appended("", `short\n    ; item: ${"é".repeat(3000)}\n`));
    expect(refused).toEqual({
      ok: false,
      failure: `The line that starts "; item: ${"é".repeat(32)}" would be 6013 bytes long with its line ending, and ledger refuses a journal with a line longer than 4096. Shorten what the line holds.`,
    });
  });

  it("asks for a shorter request when the write's own first line is too long", () => {
    expect(checkLineLengths(appended("", `${"a".repeat(4096)}\n`))).toMatchObject({
      failure: expect.stringContaining("Shorten what the line holds."),
    });
  });

  it("counts what the text already holds on the edit's first and last line", () => {
    const inserted = "b".repeat(1000);
    const edit = { start: 2000, end: 2000, inserted };
    const lengthsWith = (after: string) => {
      const held = "a".repeat(2000);
      return checkLineLengths({
        before: `${held}${after}\nend\n`,
        text: `${held}${inserted}${after}\nend\n`,
        edit,
      });
    };
    expect(lengthsWith("c".repeat(1096)).ok).toBe(false);
    expect(lengthsWith("c".repeat(1095)).ok).toBe(true);
  });

  it("refuses a carriage return that makes the line above too long", () => {
    expect(checkLineLengths(appended("a".repeat(4095), "\r\nnew\r\n"))).toMatchObject({
      ok: false,
      failure: expect.stringContaining("The journal already holds that line, with no line ending."),
    });
    expect(checkLineLengths(appended("a".repeat(4095), "\nnew\n")).ok).toBe(true);
  });

  it("leaves a line that was already too long, above or below the edit, to the journal", () => {
    const long = "a".repeat(5000);
    expect(checkLineLengths(appended(long, "\n\nnew\n")).ok).toBe(true);
    expect(
      checkLineLengths({
        before: `${long}\n`,
        text: `new\n${long}\n`,
        edit: { start: 0, end: 0, inserted: "new\n" },
      }).ok,
    ).toBe(true);
  });

  it("measures every line the text did not hold when the change is not one edit", () => {
    const long = "a".repeat(5000);
    const before = `first\n${long}\nlast\n`;
    const changed = (line: string) =>
      checkLineLengths({ before, text: `first\n${line}\n${long}\nlast\n`, edit: undefined });
    expect(changed("b".repeat(4095)).ok).toBe(true);
    expect(changed("b".repeat(4096)).ok).toBe(false);
  });
});
