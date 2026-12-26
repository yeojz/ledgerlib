import type { Planned } from "./plans.js";

/** Checks that a change is the one edit its plan says, one insertion or one replaced span, so no byte outside it moves before the write. */
export function checkEdit({ before, planned }: { before: string; planned: Planned }): void {
  if (planned.kind !== "change" || planned.edit === undefined) {
    return;
  }
  const { start, end, inserted } = planned.edit;
  if (planned.text !== `${before.slice(0, start)}${inserted}${before.slice(end)}`) {
    throw new Error("A write's new text is not its part's text with the one edit it planned");
  }
}
