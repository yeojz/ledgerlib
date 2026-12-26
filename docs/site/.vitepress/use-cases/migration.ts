/*
 * Moving a folder of pages from pasted command outputs to run blocks starts by reading what each
 * page pastes: every ledgerlib command in a shell block, the code block that follows it as its
 * output, and every journal the page shows whole. A pair converts only when it already says what a
 * run block says, so each obstacle is named before any page or snapshot changes.
 */
import MarkdownIt from "markdown-it";
import { readUseCaseBlocks, runLanguage } from "./blocks.ts";
import { checkClock } from "./runner.ts";

/** A command a page pastes, and the code block that follows its shell block, if one does. */
export type PastedPair = {
  /** The page line the command is on. */
  readonly line: number;
  readonly command: string;
  /** How many ledgerlib commands its shell block holds. */
  readonly commands: number;
  readonly output: string | undefined;
  /** The page line the output block opens on. */
  readonly outputLine: number | undefined;
};

/** A journal the page shows whole, after a line that names it, such as Full journal: `home.journal`. */
export type ShownJournal = { readonly file: string; readonly line: number; readonly text: string };

const markdownParser = new MarkdownIt({ html: true });
const shellLanguage = /^(?:sh|bash|shell|console)\b/;
const commandLine = /^\s*ledgerlib\s/;
const journalNamed = /Full journal: `([\w.-]+\.journal)`\s*$/;

type Fence = { readonly info: string; readonly content: string; readonly line: number };

/** Each fence of the page, with the inline text right before it when a paragraph is its neighbour. */
function fencesOf(markdown: string): readonly (Fence & { readonly before: string | undefined })[] {
  const tokens = markdownParser.parse(markdown, {});
  return tokens.flatMap((token, index) => {
    if (token.type !== "fence" || token.map === null) {
      return [];
    }
    const previous = tokens[index - 1];
    const before = previous?.type === "paragraph_close" ? tokens[index - 2]?.content : undefined;
    return [{ info: token.info.trim(), content: token.content, line: token.map[0] + 1, before }];
  });
}

/** The journals a page shows whole, each in the code block right after the line that names it. */
export function shownJournals(markdown: string): readonly ShownJournal[] {
  return fencesOf(markdown).flatMap((fence) => {
    const file = journalNamed.exec(fence.before ?? "")?.[1];
    return file === undefined ? [] : [{ file, line: fence.line, text: fence.content }];
  });
}

/** Every ledgerlib command the page's shell blocks hold, each with the block that follows its own. */
export function pastedPairs(markdown: string): readonly PastedPair[] {
  const tokens = markdownParser.parse(markdown, {});
  const pairs: PastedPair[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== "fence" || token.map === null || !shellLanguage.test(token.info.trim())) {
      continue;
    }
    const lines = token.content.split("\n");
    const commands = lines.filter((text) => commandLine.test(text));
    if (commands.length === 0) {
      continue;
    }
    const next = tokens[index + 1];
    const follows =
      next?.type === "fence" && next.map !== null && !shellLanguage.test(next.info.trim())
        ? next
        : undefined;
    for (const [offset, text] of lines.entries()) {
      if (commandLine.test(text)) {
        pairs.push({
          line: token.map[0] + 2 + offset,
          command: text.trim(),
          commands: commands.length,
          output: follows?.content,
          outputLine:
            follows?.map === null || follows === undefined ? undefined : follows.map[0] + 1,
        });
      }
    }
  }
  return pairs;
}

function isPlain(command: string): boolean {
  try {
    readUseCaseBlocks(`\`\`\`${runLanguage} pair\n${command}\n\`\`\`\n`);
    return true;
  } catch {
    return false;
  }
}

function readsTheClock(argv: readonly string[]): boolean {
  try {
    checkClock(argv);
    return false;
  } catch {
    return true;
  }
}

/** Every reason the pair cannot become a run block as it stands; empty when it can. */
export function obstaclesOf(
  pair: PastedPair,
  journals: readonly ShownJournal[],
): readonly string[] {
  const obstacles: string[] = [];
  if (pair.commands > 1) {
    obstacles.push(`its block holds ${String(pair.commands)} commands; a run block holds one`);
  }
  const plain = isPlain(pair.command);
  if (!plain) {
    obstacles.push("it is not one command of plain words with paths inside its folder");
  }
  const argv = pair.command.split(/\s+/).slice(1);
  if (plain) {
    const shown = new Set(journals.map((journal) => journal.file));
    for (const file of argv.filter((word) => word.endsWith(".journal"))) {
      if (!shown.has(file)) {
        obstacles.push(`it reads ${file}, which the page does not show whole`);
      }
    }
    if (readsTheClock(argv)) {
      obstacles.push("it reads today's date; it needs --now");
    }
  }
  if (pair.output === undefined) {
    obstacles.push("no output block follows it");
  }
  return obstacles;
}
