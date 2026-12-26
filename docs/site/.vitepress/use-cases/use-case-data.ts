/*
 * Joins a use case's source, its journals and its committed snapshot into what the explorer shows.
 * The loader runs this at build time; the browser only reads the result, so no ledgerlib code and
 * no command-line tool runs there. Captions, limits and differences are rendered from their
 * Markdown here, with raw HTML escaped, and a link to another page given by its path from the
 * site root, as the site's own pages link.
 */
import MarkdownIt from "markdown-it";
import { pageLinks } from "../page-links.ts";
import { shownText, type LineRange, type OutputSpan, type Snapshot } from "./snapshot.ts";
import { readUseCaseSource, type Covered, type SourceQuestion } from "./source.ts";

export type ExplorerJournal = {
  readonly file: string;
  /** The journal's caption, when the source introduces it under The journal. */
  readonly captionHtml: string | null;
  readonly lines: readonly string[];
};

export type ExplorerQuestion = {
  readonly id: string;
  readonly section: SourceQuestion["section"];
  /** The heading as plain text, for what a screen reader hears. */
  readonly heading: string;
  readonly headingHtml: string;
  readonly captionHtml: string;
  /** The command as the reader types it. */
  readonly command: string;
  /**
   * What the command printed, as the page shows it, a row a line: one line of a failing run when
   * the source asks. Each row is its own element, so a row can later light its own lines.
   */
  readonly output: readonly string[];
  readonly status: number;
  /** The journal the command reads, which the journal panel shows for the question. */
  readonly file: string;
  readonly lines: readonly LineRange[];
  /** Each report row of the output, with the lines it read; a fallback names why they are the run's. */
  readonly rows: readonly ExplorerRow[];
};

export type ExplorerRow = {
  readonly output: OutputSpan;
  readonly lines: readonly LineRange[];
  readonly fallback: string | null;
};

export type ExplorerDifference = {
  readonly caseHtml: string;
  readonly ledgerHtml: string;
  readonly ledgerlibHtml: string;
};

export type UseCaseData = {
  readonly slug: string;
  readonly title: string;
  readonly summaryHtml: string;
  readonly covered: Covered;
  /** The commands its questions run, such as balance, each once, in the order they first run. */
  readonly commands: readonly string[];
  readonly journals: readonly ExplorerJournal[];
  readonly questions: readonly ExplorerQuestion[];
  readonly limitsHtml: readonly string[];
  /** A Partly use case's first limit, which its card shows, without links; null for one covered fully. */
  readonly cannotAnswerHtml: string | null;
  readonly differences: readonly ExplorerDifference[];
};

export type UseCaseInput = {
  readonly slug: string;
  readonly source: string;
  /** Each journal file of the use case's folder, by name. */
  readonly journals: Readonly<Record<string, string>>;
  readonly snapshot: Snapshot;
};

const markdown = new MarkdownIt({ html: false });
markdown.use(pageLinks);

function inline(text: string, slug: string): string {
  return markdown
    .renderInline(text, { relativePath: `use-cases/${slug}.md` })
    .replace(
      /href="(\/[^"#]*)\.md(#[^"]*)?"/g,
      (_, path: string, anchor?: string) => `href="${path}${anchor ?? ""}"`,
    );
}

/** Text for inside a link, such as a gallery card: its own links kept as their words. */
function unlinked(html: string): string {
  return html.replace(/<a\b[^>]*>|<\/a>/g, "");
}

function journalLines(text: string): readonly string[] {
  return text.replace(/\n$/, "").split("\n");
}

/** What the explorer shows for one use case. */
export function buildUseCaseData(input: UseCaseInput): UseCaseData {
  const source = readUseCaseSource(input.source);
  const runs = new Map(input.snapshot.runs.map((run) => [run.id, run]));
  const questions = source.questions.map((question): ExplorerQuestion => {
    const run = runs.get(question.run.id);
    if (run === undefined) {
      throw new Error(
        `${input.slug}: the snapshot holds no run "${question.run.id}"; run pnpm use-cases:update.`,
      );
    }
    if (run.command !== question.run.command || run.status !== question.run.status) {
      throw new Error(
        `${input.slug}: the snapshot's run "${question.run.id}" is of another command or status; run pnpm use-cases:update.`,
      );
    }
    const named = question.run.argv.filter((word) => word.endsWith(".journal"));
    if (named.length > 1) {
      throw new Error(
        `${input.slug}: question "${question.run.id}" names ${String(named.length)} journals; the journal panel shows the one a question reads.`,
      );
    }
    const file = named[0];
    if (file === undefined || input.journals[file] === undefined) {
      throw new Error(
        `${input.slug}: question "${question.run.id}" reads ${file ?? "no journal"}, which its folder does not hold.`,
      );
    }
    return {
      id: question.run.id,
      section: question.section,
      heading: question.heading.replaceAll("`", ""),
      headingHtml: inline(question.heading, input.slug),
      captionHtml: inline(question.caption, input.slug),
      command: question.run.command,
      output: shownText(run, question.run.firstLine).split("\n"),
      status: run.status,
      file,
      lines: run.lines,
      rows: (run.rows ?? []).map((row) => ({
        output: row.output,
        lines: row.lines,
        fallback: row.fallback ?? null,
      })),
    };
  });
  const limitsHtml = source.limits.map((limit) => inline(limit, input.slug));
  const introduced = new Map(source.journals.map((journal) => [journal.file, journal.caption]));
  const files = [
    ...new Set([
      ...source.journals.map((journal) => journal.file),
      ...questions.map((question) => question.file),
    ]),
  ];
  return {
    slug: input.slug,
    title: source.title,
    summaryHtml: unlinked(inline(source.summary, input.slug)),
    covered: source.covered,
    commands: [...new Set(source.questions.map((question) => question.run.argv[0] ?? ""))],
    journals: files.map((file) => {
      const caption = introduced.get(file);
      return {
        file,
        captionHtml: caption === undefined ? null : inline(caption, input.slug),
        lines: journalLines(input.journals[file] ?? ""),
      };
    }),
    questions,
    limitsHtml,
    cannotAnswerHtml: source.covered === "Partly" ? unlinked(limitsHtml[0] ?? "") : null,
    differences: source.differences.map(([caseText = "", ledger = "", ledgerlib = ""]) => ({
      caseHtml: inline(caseText, input.slug),
      ledgerHtml: inline(ledger, input.slug),
      ledgerlibHtml: inline(ledgerlib, input.slug),
    })),
  };
}
