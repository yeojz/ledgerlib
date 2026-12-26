import { posix } from "node:path";

/** The ids written as `{#id}` at the end of the page's headings. */
export function headingAnchors(markdown: string): readonly string[] {
  return [...markdown.matchAll(/^#{2,6} .*\{#([a-z0-9-]+)\}[ \t]*$/gm)].map(
    (match) => match[1] ?? "",
  );
}

export type LevelThreeSection = {
  /** The heading as written after its `### `. */
  readonly heading: string;
  /** The lines after the heading, up to the next heading of level three or above. */
  readonly body: string;
};

export function levelThreeSections(markdown: string): readonly LevelThreeSection[] {
  const sections: { heading: string; lines: string[] }[] = [];
  for (const line of markdown.split("\n")) {
    if (line.startsWith("### ")) {
      sections.push({ heading: line.slice(4), lines: [] });
    } else if (/^#{1,2} /.test(line)) {
      sections.push({ heading: "", lines: [] });
    } else {
      sections.at(-1)?.lines.push(line);
    }
  }
  return sections
    .filter((section) => section.heading !== "")
    .map((section) => ({ heading: section.heading, body: section.lines.join("\n") }));
}

/** The cells of one table row, split at every pipe a backslash does not escape, trimmed. */
export function tableCells(row: string): readonly string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/**
 * The lines under the level-two heading `title`, up to the next level-two heading, or
 * undefined when the page has no such heading. A heading that differs from `## title`
 * only in level, case or spacing throws, so a misspelt heading is not read as a missing one.
 */
export function sectionLines(markdown: string, title: string): readonly string[] | undefined {
  const lines = markdown.split("\n");
  const nearMiss = lines.find(
    (line) =>
      /^#{1,6}\s/.test(line) &&
      line
        .replace(/^#+\s*/, "")
        .trim()
        .toLowerCase() === title.toLowerCase() &&
      line !== `## ${title}`,
  );
  if (nearMiss !== undefined) {
    throw new Error(`Heading ${JSON.stringify(nearMiss)} should be written "## ${title}"`);
  }
  const start = lines.indexOf(`## ${title}`);
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? lines.length : end);
}

/** The body rows of every table among `lines`, without header or separator rows. */
export function tableBodyRows(lines: readonly string[]): readonly string[] {
  const rows: string[] = [];
  let tableLine = 0;
  for (const line of lines) {
    tableLine = line.startsWith("|") ? tableLine + 1 : 0;
    if (tableLine > 2) {
      rows.push(line);
    }
  }
  return rows;
}

// A link to another page's section, written by the page's relative path, such as
// `](../reference/compatibility.md#exit-status)`.
const sectionLink = /\]\(([a-z0-9./-]+\.md)#([a-z0-9-]+)\)/g;

/**
 * The site path, such as `/features/periods`, of a relative link made from the page `fromPage`, or
 * undefined when the link climbs above the site root, where no page is.
 */
function resolvedPage(fromPage: string, target: string): string | undefined {
  const path = posix.normalize(posix.join(posix.dirname(fromPage.slice(1)), target));
  return path.startsWith("../") ? undefined : `/${path.replace(/\.md$/, "")}`;
}

/**
 * The anchors of every link the text, on the page `fromPage`, makes to `pagePath`, both site paths
 * such as `/reference/compatibility`.
 */
export function linkedAnchors(text: string, fromPage: string, pagePath: string): readonly string[] {
  return [...text.matchAll(sectionLink)]
    .filter((match) => resolvedPage(fromPage, match[1] ?? "") === pagePath)
    .map((match) => match[2] ?? "");
}

/**
 * The site paths, such as `/features/periods`, of every link the text, on the page `fromPage`,
 * makes to a page's section.
 */
export function linkedPages(text: string, fromPage: string): readonly string[] {
  return [...text.matchAll(sectionLink)].flatMap(
    (match) => resolvedPage(fromPage, match[1] ?? "") ?? [],
  );
}

export type ProvenanceRow = { readonly behaviour: string; readonly notes: string };

/** The Behaviour and Notes cells of every row of PROVENANCE.md's tables. */
export function provenanceRows(markdown: string): readonly ProvenanceRow[] {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("| ") && !/^\|[\s-|]+$/.test(line))
    .map((line) => tableCells(line))
    .filter((cells) => cells[0] !== "Behaviour")
    .map((cells) => ({ behaviour: cells[0] ?? "", notes: cells[2] ?? "" }));
}
