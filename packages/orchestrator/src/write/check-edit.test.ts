import { describe, expect, it } from "vitest";
import { checkEdit } from "./check-edit.js";
import type { Planned } from "./plans.js";

function change(text: string, edit: { start: number; end: number; inserted: string }): Planned {
  return {
    kind: "change",
    reading: 0,
    text,
    edit,
    output: "",
    landing: { kind: "transactions", uuids: [] },
  };
}

describe("checkEdit", () => {
  const before = "account A\naccount C\n";

  it("passes a change that is the one insertion or replaced span it plans", () => {
    expect(() =>
      checkEdit({
        before,
        planned: change("account A\naccount B\naccount C\n", {
          start: 10,
          end: 10,
          inserted: "account B\n",
        }),
      }),
    ).not.toThrow();
    expect(() =>
      checkEdit({
        before,
        planned: change("account A\naccount D\n", { start: 10, end: 20, inserted: "account D\n" }),
      }),
    ).not.toThrow();
  });

  it("throws when a byte outside the planned edit moved", () => {
    expect(() =>
      checkEdit({
        before,
        planned: change("account Z\naccount B\naccount C\n", {
          start: 10,
          end: 10,
          inserted: "account B\n",
        }),
      }),
    ).toThrow("A write's new text is not its part's text with the one edit it planned");
  });

  it("passes a change with no edit stated, and an unchanged plan", () => {
    const unstated: Planned = {
      kind: "change",
      reading: 0,
      text: "anything",
      output: "",
      landing: { kind: "transactions", uuids: [] },
    };
    expect(() => checkEdit({ before, planned: unstated })).not.toThrow();
    expect(() => checkEdit({ before, planned: { kind: "unchanged" } })).not.toThrow();
  });
});
