/*
 * Reads a use-case page's run blocks and journal blocks. A run block holds one command exactly as
 * the reader types it; its words are the argv the command-line tool is run with, with no shell
 * between, so a block may hold only words a shell passes on unchanged.
 */

/** A command on the page, the exit status it is written to end with, and how much of it shows. */
export type RunBlock = {
  readonly id: string;
  /** The command as the page shows it, `ledgerlib` and all. */
  readonly command: string;
  /** The words after `ledgerlib`, as the tool is given them. */
  readonly argv: readonly string[];
  readonly status: 0 | 1 | 2;
  /** Whether the page shows only the first line of what the command printed. */
  readonly firstLine: boolean;
  /** Whether the command succeeds with warnings on stderr, which the page shows before its output. */
  readonly warns: boolean;
  /** The line of the page the block starts on. */
  readonly line: number;
};

/** A journal the page shows whole, from the use case's folder. */
export type JournalBlock = { readonly file: string; readonly line: number };

export const runLanguage = "ledgerlib-run";
export const journalLanguage = "ledgerlib-journal";

const idWord = /^[a-z][a-z0-9-]*$/;
const statusWord = /^exits-([12])$/;
// Words a shell passes on unchanged, and double quotes around a word with spaces. A path must
// stay inside the use case's folder, so it never starts with a slash or climbs out.
const plainCommand = /^ledgerlib(?: (?:[\w.:^@,+=-][\w.:^@,+=/-]*|"[\w .:^@,+=/-]+"))+$/;
const fenceOpen = /^(`{3,}|~{3,})(.*)$/;

function where(line: number): string {
  return `line ${String(line)}`;
}

function wordsOf(command: string, line: number): readonly string[] {
  if (!plainCommand.test(command) || /(?:^| )\.\.\//.test(command)) {
    throw new Error(
      `The run block at ${where(line)} must hold one ledgerlib command made of plain words, with paths inside its folder: ${command}`,
    );
  }
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)]
    .slice(1)
    .map((match) => match[1] ?? match[2] ?? "");
}

function runBlock(words: readonly string[], body: readonly string[], line: number): RunBlock {
  const [id, ...rest] = words;
  if (id === undefined || !idWord.test(id)) {
    throw new Error(
      `The run block at ${where(line)} needs an id such as "card" after ${runLanguage}.`,
    );
  }
  let status: 0 | 1 | 2 = 0;
  let firstLine = false;
  let warns = false;
  for (const word of rest) {
    const exits = statusWord.exec(word)?.[1];
    if (exits !== undefined) {
      status = exits === "1" ? 1 : 2;
    } else if (word === "first-line") {
      firstLine = true;
    } else if (word === "warns") {
      warns = true;
    } else {
      throw new Error(
        `The run block at ${where(line)} has the word "${word}"; it takes exits-1, exits-2, first-line and warns.`,
      );
    }
  }
  if (body.length !== 1) {
    throw new Error(`The run block at ${where(line)} must hold exactly one line, the command.`);
  }
  const command = body[0] ?? "";
  // Only a failing run prints a message before its usage text, so only it has a line to keep.
  if (firstLine && status === 0) {
    throw new Error(
      `The run block at ${where(line)} has first-line without exits-1 or exits-2; a run that succeeds shows all of its output.`,
    );
  }
  // A failing run prints its diagnostics to stderr already, so only a run that succeeds warns.
  if (warns && status !== 0) {
    throw new Error(
      `The run block at ${where(line)} has warns with exits-1 or exits-2; a failing run shows its stderr already.`,
    );
  }
  return { id, command, argv: wordsOf(command, line), status, firstLine, warns, line };
}

function journalBlock(
  words: readonly string[],
  body: readonly string[],
  line: number,
): JournalBlock {
  const [file, ...rest] = words;
  if (file === undefined || !/^[\w-]+\.journal$/.test(file) || rest.length > 0) {
    throw new Error(
      `The journal block at ${where(line)} names one journal of its folder, such as a.journal.`,
    );
  }
  // The formatter leaves one blank line in an empty fence.
  if (body.some((text) => text.trim() !== "")) {
    throw new Error(
      `The journal block at ${where(line)} must be empty; it shows ${file} as the file holds it.`,
    );
  }
  return { file, line };
}

/** The run blocks and journal blocks of a page, in page order; every other fence is left alone. */
export function readUseCaseBlocks(markdown: string): {
  readonly runs: readonly RunBlock[];
  readonly journals: readonly JournalBlock[];
} {
  const lines = markdown.split("\n");
  const runs: RunBlock[] = [];
  const journals: JournalBlock[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const open = fenceOpen.exec(lines[index] ?? "");
    if (open === null) {
      continue;
    }
    const marker = open[1] ?? "";
    const info = (open[2] ?? "").trim();
    const start = index;
    const body: string[] = [];
    for (index += 1; index < lines.length && !(lines[index] ?? "").startsWith(marker); index += 1) {
      body.push(lines[index] ?? "");
    }
    const [language, ...words] = info.split(/\s+/);
    if (language !== runLanguage && language !== journalLanguage) {
      continue;
    }
    // VitePress reads braces, brackets, `=digits` and `:line-numbers` in an info string as its own.
    if (/[{}[\]]|=\d|:/.test(info)) {
      throw new Error(
        `The block at ${where(start + 1)} has an info string VitePress would read: ${info}`,
      );
    }
    if (language === runLanguage) {
      const run = runBlock(words, body, start + 1);
      if (runs.some((other) => other.id === run.id)) {
        throw new Error(
          `Two run blocks have the id "${run.id}"; the second is at ${where(start + 1)}.`,
        );
      }
      runs.push(run);
    } else {
      journals.push(journalBlock(words, body, start + 1));
    }
  }
  return { runs, journals };
}
