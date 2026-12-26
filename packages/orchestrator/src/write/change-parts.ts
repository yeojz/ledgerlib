import { readIncludeLines, type IncludeLine, type Part } from "@ledgerlib/core";
import type { Expansion, IncludeFinding, ReadingRead } from "../include/read-parts.js";
import type { ReadJournal } from "../read-journals.js";

/** One write's change: the new text of every reading `isChanged` picks, all readings of the one address a write changes. */
export type PartChange = {
  readonly isChanged: (reading: number, address: string | undefined) => boolean;
  /** The address the change is keyed on in the run result cache. */
  readonly address: string;
  readonly text: string;
};

/**
 * Where each include line of `before` sits in `after`, by its offset in each. A write never adds or
 * removes an include line or changes its path, so the lines pair up in order; anything else is a
 * mistake of the write, not of the journal.
 */
function movedIncludeLines({
  before,
  after,
}: {
  before: string;
  after: string;
}): ReadonlyMap<number, IncludeLine> {
  const old = readIncludeLines(before);
  const now = readIncludeLines(after);
  if (
    old.length !== now.length ||
    old.some(
      (line, index) =>
        line.path !== now[index]?.path || line.inCommentBlock !== now[index]?.inCommentBlock,
    )
  ) {
    throw new Error("A write changed the include lines of the part it writes");
  }
  return new Map(old.map((line, index) => [line.span.start, now[index] as IncludeLine]));
}

type Rebuilt = { readonly readings: ReadingRead[]; next: number };

function rebuild({
  part,
  readings,
  change,
  built,
  moved,
}: {
  part: Part;
  readings: readonly ReadingRead[];
  change: PartChange;
  built: Rebuilt;
  moved: Map<number, ReadonlyMap<number, IncludeLine>>;
}): Part {
  const index = built.next;
  built.next += 1;
  const reading = readings[index];
  if (reading === undefined) {
    throw new Error("A journal's tree has more parts than readings");
  }
  const changed = change.isChanged(index, reading.address);
  const text = changed ? change.text : part.text;
  built.readings.push(
    changed
      ? {
          address: reading.address,
          text,
          identity: { kind: "changed", address: change.address, text },
        }
      : reading,
  );
  const lines = changed ? movedIncludeLines({ before: part.text, after: text }) : undefined;
  if (lines !== undefined) {
    moved.set(index, lines);
  }
  if (part.includes === undefined) {
    return { address: part.address, text };
  }
  const includes = new Map<number, Part[]>();
  for (const [offset, children] of part.includes) {
    const at = lines === undefined ? offset : lines.get(offset)?.span.start;
    if (at === undefined) {
      throw new Error("A followed include line of a changed part is not an include line");
    }
    includes.set(
      at,
      children.map((child) => rebuild({ part: child, readings, change, built, moved })),
    );
  }
  return { address: part.address, text, includes };
}

function movedFinding(
  finding: IncludeFinding,
  moved: ReadonlyMap<number, ReadonlyMap<number, IncludeLine>>,
): IncludeFinding {
  const line = moved.get(finding.reading)?.get(finding.start);
  if (line === undefined) {
    return finding;
  }
  const shift = line.span.start - finding.start;
  return { ...finding, start: finding.start + shift, end: finding.end + shift };
}

/** The journal's parts with the change made to every reading it picks, read again without asking the store. */
export function changedExpansion(expansion: Expansion, change: PartChange): Expansion {
  const built: Rebuilt = { readings: [], next: 0 };
  const moved = new Map<number, ReadonlyMap<number, IncludeLine>>();
  const tree = rebuild({
    part: expansion.tree,
    readings: expansion.readings,
    change,
    built,
    moved,
  });
  if (built.next !== expansion.readings.length) {
    throw new Error("A journal's tree has fewer parts than readings");
  }
  return {
    ...expansion,
    tree,
    readings: built.readings,
    findings: expansion.findings.map((finding) => movedFinding(finding, moved)),
  };
}

/** A journal of the request with the change made wherever it reads the changed address, its top part's text and identity included. */
export function changedJournal(journal: ReadJournal, change: PartChange): ReadJournal {
  const expansion = changedExpansion(journal.expansion, change);
  const [top] = expansion.readings;
  if (top === undefined || top === journal.expansion.readings[0]) {
    return { ...journal, expansion };
  }
  return { ...journal, text: top.text, identity: top.identity, expansion };
}
