/*
 * Reads a use case's source, `docs/site/use-cases/<slug>.md`: frontmatter with its title, summary
 * and Covered, then its journals and questions, each a block under a `###` heading and a caption of one
 * or two sentences, then what its journal cannot answer and how ledgerlib differs from ledger. The
 * site does not publish the source as a page; the explorer shows what this reads from it.
 */
import { readUseCaseBlocks, type RunBlock } from "./blocks.ts";

export type Covered = "Fully" | "Partly";

/** A journal of the use case, shown in the explorer's journal panel with its caption. */
export type SourceJournal = {
  readonly file: string;
  readonly heading: string;
  readonly caption: string;
};

/** A question of the explorer: one run block, with the heading that names it and its caption. */
export type SourceQuestion = {
  readonly section: "Questions" | "Troubleshooting";
  readonly heading: string;
  readonly caption: string;
  readonly run: RunBlock;
};

export type UseCaseSource = {
  readonly title: string;
  readonly summary: string;
  readonly covered: Covered;
  readonly journals: readonly SourceJournal[];
  readonly questions: readonly SourceQuestion[];
  /** Each item of What this journal cannot answer, as Markdown. */
  readonly limits: readonly string[];
  /** Each row of Differences from ledger, as its cells' Markdown: case, ledger, ledgerlib. */
  readonly differences: readonly (readonly string[])[];
};

// The sections a source holds, in this order; Troubleshooting may be left out.
const sections = [
  "The journal",
  "Questions",
  "Troubleshooting",
  "What this journal cannot answer",
  "Differences from ledger",
] as const;
type Section = (typeof sections)[number];
const optional: ReadonlySet<Section> = new Set(["Troubleshooting"]);

export const captionLimit = 280;

function at(line: number): string {
  return `line ${String(line)}`;
}

// The frontmatter's keys, each a single line, read as YAML reads a plain, single-quoted or
// double-quoted scalar; anything else YAML allows is refused, so a value means what it says.
const frontmatterKeys = ["title", "summary", "covered"] as const;
type FrontmatterKey = (typeof frontmatterKeys)[number];

// The escapes of a YAML double-quoted scalar that stand for one character.
const yamlEscapes: Readonly<Record<string, string>> = {
  "0": "\0",
  a: "\u0007",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\u001b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\u0085",
  _: " ",
  L: " ",
  P: " ",
};
const hexEscapes: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 };

function doubleQuoted(body: string, line: number): string {
  let value = "";
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] ?? "";
    if (char === '"') {
      throw new Error(`${at(line)}: a double-quoted value holds a bare "; write it \\".`);
    }
    if (char !== "\\") {
      value += char;
      continue;
    }
    const escape = body[index + 1] ?? "";
    const single = yamlEscapes[escape];
    const width = hexEscapes[escape];
    if (single !== undefined) {
      value += single;
      index += 1;
    } else if (
      width !== undefined &&
      /^[0-9a-fA-F]+$/.test(body.slice(index + 2, index + 2 + width)) &&
      body.length >= index + 2 + width
    ) {
      value += String.fromCodePoint(Number.parseInt(body.slice(index + 2, index + 2 + width), 16));
      index += 1 + width;
    } else {
      throw new Error(`${at(line)}: "\\${escape}" is not an escape of a double-quoted value.`);
    }
  }
  return value;
}

function singleQuoted(body: string, line: number): string {
  if (/'/.test(body.replaceAll("''", ""))) {
    throw new Error(`${at(line)}: a single-quoted value holds a bare '; write it ''.`);
  }
  return body.replaceAll("''", "'");
}

// The plain values YAML 1.2's core schema reads as a null, a boolean, an octal or hexadecimal
// integer or a decimal number, and a value that starts a comment.
const yamlNonString =
  /^(?:~|null|Null|NULL|true|True|TRUE|false|False|FALSE|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$|^#/;

function scalar(raw: string, line: number): string {
  const text = raw.trim();
  if (text.startsWith('"') || text.startsWith("'")) {
    const quote = text[0] ?? "";
    if (text.length < 2 || !text.endsWith(quote)) {
      throw new Error(
        `${at(line)}: a value that opens with ${quote} closes with it on the same line.`,
      );
    }
    const body = text.slice(1, -1);
    return quote === '"' ? doubleQuoted(body, line) : singleQuoted(body, line);
  }
  if (
    text === "" ||
    /^[[\]{}&*!|>%@`#,?:-](?:\s|$)|^[[\]{}&*!|>%@`]/.test(text) ||
    /: |:$| #/.test(text)
  ) {
    throw new Error(
      `${at(line)}: write the value on this line, plain or quoted; YAML would read "${text}" as something else.`,
    );
  }
  if (yamlNonString.test(text)) {
    throw new Error(
      `${at(line)}: YAML reads "${text}" as a null, a boolean, a number or a comment; quote it to keep it as text.`,
    );
  }
  return text;
}

function frontmatter(lines: readonly string[]): {
  readonly title: string;
  readonly summary: string;
  readonly covered: Covered;
  readonly end: number;
} {
  const end = lines.indexOf("---", 1);
  if (lines[0] !== "---" || end === -1) {
    throw new Error("A use case's source starts with frontmatter between two --- lines.");
  }
  const fields = new Map<FrontmatterKey, string>();
  for (let index = 1; index < end; index += 1) {
    const line = lines[index] ?? "";
    const number = index + 1;
    const match = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/.exec(line);
    if (match === null) {
      throw new Error(
        `${at(number)}: frontmatter holds one key: value line each for ${frontmatterKeys.join(", ")}.`,
      );
    }
    const key = frontmatterKeys.find((known) => known === match[1]);
    if (key === undefined) {
      throw new Error(
        `${at(number)}: "${match[1] ?? ""}" is not a frontmatter key; the keys are ${frontmatterKeys.join(", ")}.`,
      );
    }
    if (fields.has(key)) {
      throw new Error(`${at(number)}: "${key}" is given twice.`);
    }
    fields.set(key, scalar(match[2] ?? "", number));
  }
  const title = fields.get("title") ?? "";
  const summary = fields.get("summary") ?? "";
  const covered = fields.get("covered");
  if (title === "") {
    throw new Error("The frontmatter needs a title.");
  }
  if (summary === "") {
    throw new Error("The frontmatter needs a summary, one line for the use case's card.");
  }
  if (covered !== "Fully" && covered !== "Partly") {
    throw new Error("The frontmatter needs covered: Fully or Partly.");
  }
  return { title, summary, covered, end };
}

function checkCaption(caption: string, line: number): void {
  const prose = caption.replace(/`[^`]*`/g, "code");
  const sentences = prose.split(/[.?!](?:\s|$)/).filter((part) => part.trim() !== "").length;
  if (sentences > 2) {
    throw new Error(
      `The caption above ${at(line)} has more than two sentences; keep it to one or two.`,
    );
  }
  if (caption.length > captionLimit) {
    throw new Error(
      `The caption above ${at(line)} is longer than ${String(captionLimit)} characters.`,
    );
  }
}

const captioned: ReadonlySet<Section> = new Set(["The journal", "Questions", "Troubleshooting"]);
const differencesHeader = ["Case", "ledger", "ledgerlib"];

function tableCells(line: string): readonly string[] {
  return line
    .replace(/^\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/**
 * The use case a source holds, refusing a source that is not in its shape, naming the line. Every
 * line is read into the use case or refused, so nothing written in a source goes unshown.
 */
export function readUseCaseSource(markdown: string): UseCaseSource {
  const lines = markdown.split("\n");
  const { title, summary, covered, end } = frontmatter(lines);
  const blocks = readUseCaseBlocks(markdown);
  const runAt = new Map(blocks.runs.map((run) => [run.line, run]));
  const journalAt = new Map(blocks.journals.map((journal) => [journal.line, journal]));
  const journals: SourceJournal[] = [];
  const questions: SourceQuestion[] = [];
  const limits: string[] = [];
  const differences: string[][] = [];
  const seen: Section[] = [];
  let section: Section | undefined;
  // The ### heading waiting for its block, and the line it is on.
  let heading: { readonly text: string; readonly line: number } | undefined;
  let paragraphs: string[][] = [];
  // The lines of the Differences table read so far: its header, its separator, its rows.
  let tableLines = 0;

  const closeHeading = (): void => {
    if (heading !== undefined) {
      throw new Error(`${at(heading.line)}: the heading "${heading.text}" has no block under it.`);
    }
  };

  for (let index = end + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const number = index + 1;
    const h2 = /^## (.*)$/.exec(line)?.[1];
    if (h2 !== undefined) {
      closeHeading();
      const named = sections.find((name) => name === h2);
      if (named === undefined) {
        throw new Error(
          `${at(number)}: "${h2}" is not a section of a use case; it has ${sections.join(", ")}.`,
        );
      }
      const last = seen.at(-1);
      if (last !== undefined && sections.indexOf(named) <= sections.indexOf(last)) {
        throw new Error(
          `${at(number)}: "${named}" is out of order; the sections are ${sections.join(", ")}.`,
        );
      }
      seen.push(named);
      section = named;
      paragraphs = [];
      continue;
    }
    const h3 = /^### (.*)$/.exec(line)?.[1];
    if (h3 !== undefined && section !== undefined && captioned.has(section)) {
      closeHeading();
      heading = { text: h3, line: number };
      paragraphs = [];
      continue;
    }
    const fenceMarker = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (fenceMarker !== undefined) {
      const run = runAt.get(number);
      const journal = journalAt.get(number);
      if (run !== undefined || journal !== undefined) {
        if (heading === undefined) {
          throw new Error(
            `${at(number)}: a block needs a ### heading above it, naming its question or journal.`,
          );
        }
        const filled = paragraphs.filter((paragraph) => paragraph.length > 0);
        if (filled.length !== 1) {
          throw new Error(
            `${at(number)}: a block needs one caption paragraph between its heading and itself.`,
          );
        }
        const caption = (filled[0] ?? []).join(" ");
        checkCaption(caption, number);
        if (journal !== undefined) {
          if (section !== "The journal") {
            throw new Error(`${at(number)}: a journal block belongs under The journal.`);
          }
          journals.push({ file: journal.file, heading: heading.text, caption });
        } else if (run !== undefined) {
          if (section !== "Questions" && section !== "Troubleshooting") {
            throw new Error(
              `${at(number)}: a run block belongs under Questions or Troubleshooting.`,
            );
          }
          questions.push({ section, heading: heading.text, caption, run });
        }
        heading = undefined;
        paragraphs = [];
      }
      // A fence ends at a line that starts with its own marker; readUseCaseBlocks reads its body.
      for (
        index += 1;
        index < lines.length && !(lines[index] ?? "").startsWith(fenceMarker);
        index += 1
      ) {
        // The body is the block's, not the source's prose.
      }
      continue;
    }
    if (line.trim() === "") {
      if ((paragraphs.at(-1) ?? []).length > 0) {
        paragraphs.push([]);
      }
      continue;
    }
    if (section === "What this journal cannot answer") {
      if (line.startsWith("- ")) {
        limits.push(line.slice(2).trim());
      } else if (/^\s+\S/.test(line) && limits.length > 0 && lines[index - 1]?.trim() !== "") {
        limits[limits.length - 1] = `${limits.at(-1) ?? ""} ${line.trim()}`;
      } else {
        throw new Error(
          `${at(number)}: What this journal cannot answer holds a list, one "- " item for each thing.`,
        );
      }
      continue;
    }
    if (section === "Differences from ledger") {
      if (tableLines > 0 && line.startsWith("|") && lines[index - 1]?.trim() === "") {
        throw new Error(
          `${at(number)}: the Differences table has a blank line inside it; keep its rows together.`,
        );
      }
      if (!line.startsWith("|")) {
        throw new Error(
          `${at(number)}: Differences from ledger holds only its table of Case, ledger and ledgerlib.`,
        );
      }
      const cells = tableCells(line);
      if (tableLines === 0 && cells.join(" | ") !== differencesHeader.join(" | ")) {
        throw new Error(
          `${at(number)}: the Differences table's header is | ${differencesHeader.join(" | ")} |.`,
        );
      }
      if (
        tableLines === 1 &&
        !(cells.length === 3 && cells.every((cell) => /^:?-+:?$/.test(cell)))
      ) {
        throw new Error(
          `${at(number)}: the Differences table needs its separator row of three cells.`,
        );
      }
      if (tableLines > 1) {
        if (cells.length !== 3) {
          throw new Error(`${at(number)}: a row of the Differences table has three cells.`);
        }
        differences.push([...cells]);
      }
      tableLines += 1;
      continue;
    }
    if (heading === undefined || section === undefined || !captioned.has(section)) {
      throw new Error(
        `${at(number)}: text outside a caption; the explorer shows only a caption between a ### heading and its block.`,
      );
    }
    if (/^(?:#{4,6} |[-*+] |> |\d+[.)] |\|)/.test(line.trim())) {
      throw new Error(
        `${at(number)}: a caption is plain prose; this line would start a heading, list, quote or table in it.`,
      );
    }
    if (paragraphs.length === 0) {
      paragraphs.push([]);
    }
    paragraphs.at(-1)?.push(line.trim());
  }
  // A heading still waiting here sits in a section another must follow, which reports it missing.
  for (const name of sections) {
    if (!optional.has(name) && !seen.includes(name)) {
      throw new Error(`The source needs a "${name}" section.`);
    }
  }
  if (differences.length === 0) {
    throw new Error(
      "Differences from ledger has no row; the compatibility register's links land on it.",
    );
  }
  if (!questions.some((question) => question.section === "Questions")) {
    throw new Error("The section Questions has no question; give it at least one run block.");
  }
  if (covered === "Partly" && limits.length === 0) {
    throw new Error(
      "A use case covered Partly names what its journal cannot answer; list at least one thing.",
    );
  }
  return { title, summary, covered, journals, questions, limits, differences };
}
