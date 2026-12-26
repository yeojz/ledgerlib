/*
 * Converts a page from pasted outputs to run blocks, given a fresh run of each pair that can be
 * converted. A pair converts only when its run prints what the page pastes, warnings first, so a
 * page that has drifted is refused rather than blessed. Each shown journal becomes a journal block
 * in its place, and every other part of the page is left as it was written.
 */
import MarkdownIt from "markdown-it";
import { journalLanguage, runLanguage } from "./blocks.ts";
import { obstaclesOf, pastedPairs, shownJournals } from "./migration.ts";
import type { ToolRun } from "./runner.ts";

const fence = "```";
const markdownParser = new MarkdownIt({ html: true });

/** Each fence's first and last line, counted from 1. */
function fenceSpans(
  markdown: string,
): readonly { readonly open: number; readonly close: number }[] {
  return markdownParser
    .parse(markdown, {})
    .flatMap((token) =>
      token.type === "fence" && token.map !== null
        ? [{ open: token.map[0] + 1, close: token.map[1] }]
        : [],
    );
}

function spanAt(
  spans: readonly { readonly open: number; readonly close: number }[],
  line: number,
): { readonly open: number; readonly close: number } {
  const span = spans.find((each) => each.open <= line && line <= each.close);
  if (span === undefined) {
    throw new Error(`line ${String(line)} is in no code block.`);
  }
  return span;
}

/** An id for a run, from its command and its journal, kept apart from the ids already taken. */
function idOf(argv: readonly string[], taken: Set<string>): string {
  const journal = argv.find((word) => word.endsWith(".journal"));
  const base = [argv[0] ?? "run", journal?.slice(0, -".journal".length)]
    .filter((part) => part !== undefined)
    .join("-")
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, "-");
  let id = base;
  for (let count = 2; taken.has(id); count += 1) {
    id = `${base}-${String(count)}`;
  }
  taken.add(id);
  return id;
}

function runWords(id: string, run: ToolRun, line: number): readonly string[] {
  if (run.status === 0) {
    return run.stderr === "" ? [id] : [id, "warns"];
  }
  if (run.status === 1 || run.status === 2) {
    return [id, `exits-${String(run.status)}`];
  }
  throw new Error(
    `line ${String(line)}: the run exits ${String(run.status)}; a run block takes 0, 1 or 2.`,
  );
}

type Edit = { readonly from: number; readonly to: number; readonly text: readonly string[] };

/**
 * The page with each pair that can be converted written as a run block, and each shown journal as
 * a journal block. `runs` holds a fresh run of each such pair, by the line its command is on.
 */
export function convertPage(markdown: string, runs: ReadonlyMap<number, ToolRun>): string {
  const spans = fenceSpans(markdown);
  const journals = shownJournals(markdown);
  const edits: Edit[] = journals.map((journal) => ({
    from: journal.line,
    to: spanAt(spans, journal.line).close,
    text: [`${fence}${journalLanguage} ${journal.file}`, "", fence],
  }));
  const taken = new Set<string>();
  for (const pair of pastedPairs(markdown)) {
    if (obstaclesOf(pair, journals).length > 0 || pair.outputLine === undefined) {
      continue;
    }
    const where = `line ${String(pair.line)}: ${pair.command}`;
    const run = runs.get(pair.line);
    if (run === undefined) {
      throw new Error(`${where} has no run.`);
    }
    if (run.stderr + run.stdout !== pair.output) {
      throw new Error(`${where} prints something other than the page pastes.`);
    }
    const id = idOf(pair.command.split(/\s+/).slice(1), taken);
    edits.push({
      from: spanAt(spans, pair.line).open,
      to: spanAt(spans, pair.outputLine).close,
      text: [
        `${fence}${runLanguage} ${runWords(id, run, pair.line).join(" ")}`,
        pair.command,
        fence,
      ],
    });
  }
  const lines = markdown.split("\n");
  for (const edit of edits.toSorted((one, other) => other.from - one.from)) {
    lines.splice(edit.from - 1, edit.to - edit.from + 1, ...edit.text);
  }
  return lines.join("\n");
}
