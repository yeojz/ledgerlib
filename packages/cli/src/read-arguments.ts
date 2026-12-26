// What the tool's words ask for, read with Node.js's own argument parser and nothing of ledgerlib's,
// so help and a usage error are answered before any package is loaded. `runCli` reads its words
// with the same function after taking out the valuation and filter flags, so both answer alike.
import { parse as parsePath } from "node:path";
import { parseArgs } from "node:util";
import { joinWords, reportCommands, textCommands, type ReportCommand } from "./commands.js";
import { reportUsageError, usage } from "./usage.js";
import { versionText } from "./version.js";

export type FileCommand = "format" | "uuid";
export type { ReportCommand } from "./commands.js";
type Command = FileCommand | "plugins" | ReportCommand;
type PatternCommand = "balance" | "register" | "budget" | "lots" | "instruments" | "print";

/** Which accounts the budget report shows, as ledger's --add-budget and --unbudgeted ask; every other command reads hide. */
export type Unbudgeted = "hide" | "add" | "only";

// The command-line tool reads its journals from files, so the address it gives the orchestrator is the file path.
type JournalSpec = { readonly name: string; readonly address: string };
export type JournalSpecs = readonly [focus: JournalSpec, ...others: JournalSpec[]];

/** What a command that prints one file says when it is given what it does not take. */
const fileCommandWords: Readonly<
  Record<
    FileCommand,
    {
      readonly missingFile: string;
      readonly configRefusal: string;
      readonly valuationRefusal: string;
      readonly jsonRefusal: string;
      readonly journalRefusal: string;
    }
  >
> = {
  format: {
    missingFile: "Missing the journal file to format.",
    configRefusal:
      "format reads only the journal and its frontmatter, so it does not read the config. Remove --config, or use balance or register.",
    valuationRefusal:
      "format reads only the journal and its frontmatter, so it does not take -V, -X, -B or --now. Remove them, or use balance or register.",
    jsonRefusal: `format reads only the journal and its frontmatter, so it does not take --json. Remove it, or use ${joinWords(reportCommands, "or")}.`,
    journalRefusal:
      "format prints one journal, so it does not take --journal. Give it a file instead.",
  },
  uuid: {
    missingFile: "Missing the journal file to give uuids to.",
    configRefusal:
      "uuid only adds uuid lines to one journal, so it does not read the config. Remove --config.",
    valuationRefusal:
      "uuid only adds uuid lines to one journal, so it does not take -V, -X, -B or --now. Remove them.",
    jsonRefusal: "uuid only adds uuid lines to one journal, so it does not take --json. Remove it.",
    journalRefusal:
      "uuid reads one journal, so it does not take --journal. Give it a file instead.",
  },
};

/** What the words ask for: help, the version, a usage error, or a command to run. */
export type ArgumentReading =
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | { readonly kind: "usage"; readonly message: string }
  | { readonly kind: "plugins"; readonly configPath: string | undefined }
  | {
      readonly kind: "file";
      readonly command: FileCommand;
      readonly file: string;
      readonly check: boolean;
      readonly decimalComma: boolean;
    }
  | {
      readonly kind: "report";
      readonly command: ReportCommand;
      readonly configPath: string | undefined;
      readonly json: boolean;
      /** Only balance and budget list their accounts flat; every other command refuses it. */
      readonly flat: boolean;
      readonly unbudgeted: Unbudgeted;
      /** Only print prints transactions as written whatever the style; every other command refuses it. */
      readonly raw: boolean;
      /** Whether the journals that declare no number format are read with a decimal comma. */
      readonly decimalComma: boolean;
      readonly journals: JournalSpecs;
      /** Whether the one journal was given as a file, so its name is the file's, or every journal by -j. */
      readonly journalsNamedBy: JournalsNamedBy;
      readonly patterns: readonly string[];
    };

export type JournalsNamedBy = "file" | "journal-option";

/** What the valuation and filter flags taken out of the words asked for. */
export type FlagsAsked = {
  readonly asksForValuation: boolean;
  readonly asksForFilters: boolean;
};

class UsageError extends Error {}

const usageError = (message: string): ArgumentReading => ({ kind: "usage", message });

const journalExample = "name=path, for example -j personal=personal.journal";

function parseJournalSpec(argument: string | null): JournalSpec {
  if (argument === null) {
    throw new UsageError(`--journal (-j) needs a name and a file. Write it as ${journalExample}.`);
  }
  const separator = argument.indexOf("=");
  if (separator === -1) {
    throw new UsageError(`"${argument}" does not name a file. Write it as ${journalExample}.`);
  }
  const name = argument.slice(0, separator);
  const path = argument.slice(separator + 1);
  if (path === "") {
    throw new UsageError(
      `Journal "${name}" has no file. Write it as ${name}=<file>, for example ${name}=${name}.journal.`,
    );
  }
  return { name, address: path };
}

function parseJournalSpecs(first: string | null, later: readonly (string | null)[]): JournalSpecs {
  return [parseJournalSpec(first), ...later.map(parseJournalSpec)];
}

function isPatternCommand(command: string): command is PatternCommand {
  return (
    command === "balance" ||
    command === "register" ||
    command === "budget" ||
    command === "lots" ||
    command === "instruments" ||
    command === "print"
  );
}

function takesFilters(command: string): boolean {
  return (
    command === "balance" || command === "register" || command === "budget" || command === "print"
  );
}

export function isFileCommand(command: string): command is FileCommand {
  return Object.hasOwn(fileCommandWords, command);
}

/** What a command says when it is given no journal file. */
function missingFileMessage(command: Exclude<Command, "plugins">): string {
  if (isFileCommand(command)) {
    return fileCommandWords[command].missingFile;
  }
  return command === "transactions"
    ? "Missing the journal file whose transactions to list."
    : `Missing the journal file to ${command}.`;
}

function isCommand(command: string): command is Command {
  return (textCommands as readonly string[]).includes(command) || isReportCommand(command);
}

export function isReportCommand(command: string): command is ReportCommand {
  return (reportCommands as readonly string[]).includes(command);
}

function unbudgetedOf(addBudget: boolean, onlyUnbudgeted: boolean): Unbudgeted {
  if (addBudget) {
    return "add";
  }
  return onlyUnbudgeted ? "only" : "hide";
}

function notBothMessage(extra: readonly string[]): string {
  return `Give either one file or --journal options, not both. Extra: ${extra.join(" ")}.`;
}

/**
 * Reads the words left once the valuation and filter flags are taken out, `others`, given whether
 * any were: the checks run in the order the tool has always made them, so the first issue found
 * is the one said.
 */
export function readArguments(others: readonly string[], asked: FlagsAsked): ArgumentReading {
  const { asksForValuation, asksForFilters } = asked;
  const { positionals, tokens } = parseArgs({
    args: [...others],
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
      journal: { type: "string", short: "j", multiple: true },
      config: { type: "string" },
      json: { type: "boolean" },
      check: { type: "boolean" },
      flat: { type: "boolean" },
      "add-budget": { type: "boolean" },
      unbudgeted: { type: "boolean" },
      raw: { type: "boolean" },
      "decimal-comma": { type: "boolean" },
    },
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  let helpRequested = false;
  let versionRequested = false;
  let json = false;
  let check = false;
  let flat = false;
  let addBudget = false;
  let onlyUnbudgeted = false;
  let raw = false;
  let decimalComma = false;
  const journalArguments: (string | null)[] = [];
  let firstJournalIndex: number | undefined;
  let configArgument: string | null | undefined;
  for (const token of tokens) {
    if (token.kind !== "option") {
      continue;
    }
    if (token.name === "journal") {
      firstJournalIndex ??= token.index;
      journalArguments.push(
        typeof token.value === "string" && token.value !== "" ? token.value : null,
      );
      continue;
    }
    if (token.name === "config") {
      configArgument = typeof token.value === "string" && token.value !== "" ? token.value : null;
      continue;
    }
    if (token.name === "json") {
      json = true;
      continue;
    }
    if (token.name === "check") {
      check = true;
      continue;
    }
    if (token.name === "flat" && token.value === undefined) {
      flat = true;
      continue;
    }
    if (token.name === "add-budget" && token.value === undefined) {
      addBudget = true;
      continue;
    }
    if (token.name === "unbudgeted" && token.value === undefined) {
      onlyUnbudgeted = true;
      continue;
    }
    if (token.name === "raw" && token.value === undefined) {
      raw = true;
      continue;
    }
    if (token.name === "decimal-comma" && token.value === undefined) {
      decimalComma = true;
      continue;
    }
    const argument = others[token.index];
    if (argument === "-h" || argument === "--help") {
      helpRequested = true;
    } else if (argument === "--version") {
      versionRequested = true;
    } else if (positionals[0] === "transactions") {
      return usageError(
        `Unknown option "${argument}". transactions takes -j, --json and --config, and no pattern.`,
      );
    } else {
      return usageError(
        `Unknown option "${argument}". To match an account that starts with "-", put -- before the pattern.`,
      );
    }
  }
  if (helpRequested) {
    return { kind: "help" };
  }
  if (versionRequested) {
    return { kind: "version" };
  }
  if (configArgument === null) {
    return usageError(
      "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
    );
  }
  const configPath = configArgument;
  const [command, ...operands] = positionals;
  // Words before the first --journal fill the <file> slot; words after it are patterns.
  const wordsBeforeJournal = tokens.filter(
    (token) =>
      token.kind === "positional" &&
      firstJournalIndex !== undefined &&
      token.index < firstJournalIndex,
  ).length;
  const filesBeforeJournal = operands.slice(0, Math.max(wordsBeforeJournal - 1, 0));
  const operandsAfterJournal = operands.slice(filesBeforeJournal.length);
  if (command === undefined) {
    return usageError("Missing the command to run.");
  }
  if (!isCommand(command)) {
    return usageError(`Unknown command "${command}".`);
  }
  if (check && command !== "format") {
    return usageError(`${command} does not take --check, which only format reads. Remove it.`);
  }
  if (flat && command !== "balance" && command !== "budget") {
    return usageError(
      `${command} does not take --flat, which only balance and budget read. Remove it.`,
    );
  }
  const budgetFlags = [
    ...(addBudget ? ["--add-budget"] : []),
    ...(onlyUnbudgeted ? ["--unbudgeted"] : []),
  ];
  const [budgetFlag] = budgetFlags;
  if (budgetFlag !== undefined && command !== "budget") {
    return usageError(
      `${command} does not take ${budgetFlag}, which only budget reads. Remove it.`,
    );
  }
  if (budgetFlags.length > 1) {
    return usageError(
      "budget takes --add-budget or --unbudgeted, not both: --add-budget shows the unbudgeted accounts beside the budgeted ones, and --unbudgeted shows them alone. Remove one of them.",
    );
  }
  const unbudgeted = unbudgetedOf(addBudget, onlyUnbudgeted);
  if (raw && command !== "print") {
    return usageError(`${command} does not take --raw, which only print reads. Remove it.`);
  }
  if (isFileCommand(command) && configPath !== undefined) {
    return usageError(fileCommandWords[command].configRefusal);
  }
  if (asksForFilters && !takesFilters(command)) {
    return usageError(
      `${command} does not take -b, -e, -p, -D, -W, -M, --quarterly, -Y, --depth or -S. Remove them, or use balance, register or budget, or print for -b, -e and -p.`,
    );
  }
  if (command === "plugins" && decimalComma) {
    return usageError(
      "plugins does not take --decimal-comma, which says how journals' numbers are read. Remove it.",
    );
  }
  if (command === "plugins") {
    return readPlugins(configPath, { asksForValuation, json, journalArguments, operands });
  }
  if (isFileCommand(command) && asksForValuation) {
    return usageError(fileCommandWords[command].valuationRefusal);
  }
  if (isFileCommand(command) && json) {
    return usageError(fileCommandWords[command].jsonRefusal);
  }
  if (command === "transactions" && asksForValuation) {
    return usageError(
      "transactions lists transactions as written, so it does not take -V, -X, -B or --now. Remove them.",
    );
  }
  if (command === "print" && asksForValuation) {
    return usageError(
      "print prints amounts as written, so it does not take -V, -X, -B or --now. Remove them.",
    );
  }
  if (command === "lots" && asksForValuation) {
    return usageError(
      "lots reports quantities and cost, so it does not take -V, -X, -B or --now. Remove them, or use balance or register.",
    );
  }
  const [firstJournal, ...laterJournals] = journalArguments;
  if (firstJournal !== undefined) {
    return readJournalSet(
      command,
      { configPath, json, flat, unbudgeted, raw, decimalComma },
      { first: firstJournal, later: laterJournals },
      { files: filesBeforeJournal, operands: operandsAfterJournal },
    );
  }
  const [file, ...extra] = operands;
  if (file === undefined) {
    return usageError(missingFileMessage(command));
  }
  const journals: JournalSpecs = [{ name: parsePath(file).name, address: file }];
  if (isPatternCommand(command)) {
    return {
      kind: "report",
      command,
      configPath,
      json,
      flat,
      unbudgeted,
      raw,
      decimalComma,
      journals,
      journalsNamedBy: "file",
      patterns: extra,
    };
  }
  if (extra.length > 0) {
    return usageError(`Too many arguments: ${extra.join(" ")}.`);
  }
  if (isFileCommand(command)) {
    return { kind: "file", command, file, check, decimalComma };
  }
  return {
    kind: "report",
    command,
    configPath,
    json,
    flat,
    unbudgeted,
    raw,
    decimalComma,
    journals,
    journalsNamedBy: "file",
    patterns: [],
  };
}

function readPlugins(
  configPath: string | undefined,
  given: {
    readonly asksForValuation: boolean;
    readonly json: boolean;
    readonly journalArguments: readonly (string | null)[];
    readonly operands: readonly string[];
  },
): ArgumentReading {
  if (given.asksForValuation) {
    return usageError(
      "plugins lists the loaded plugins, so it does not take -V, -X, -B or --now. Remove them.",
    );
  }
  if (given.json) {
    return usageError(
      "plugins lists the loaded plugins as text, so it does not take --json. Remove it.",
    );
  }
  if (given.journalArguments.length > 0) {
    return usageError("plugins does not read journals, so it does not take --journal. Remove it.");
  }
  if (given.operands.length > 0) {
    return usageError(`Too many arguments: ${given.operands.join(" ")}.`);
  }
  return { kind: "plugins", configPath };
}

function readJournalSet(
  command: Exclude<Command, "plugins">,
  options: {
    readonly configPath: string | undefined;
    readonly json: boolean;
    readonly flat: boolean;
    readonly unbudgeted: Unbudgeted;
    readonly raw: boolean;
    readonly decimalComma: boolean;
  },
  journalArguments: { readonly first: string | null; readonly later: readonly (string | null)[] },
  words: { readonly files: readonly string[]; readonly operands: readonly string[] },
): ArgumentReading {
  if (isFileCommand(command)) {
    return usageError(fileCommandWords[command].journalRefusal);
  }
  if (words.files.length > 0) {
    return usageError(notBothMessage(words.files));
  }
  let journals: JournalSpecs;
  try {
    journals = parseJournalSpecs(journalArguments.first, journalArguments.later);
  } catch (error) {
    if (error instanceof UsageError) {
      return usageError(error.message);
    }
    throw error;
  }
  if (isPatternCommand(command)) {
    return {
      kind: "report",
      command,
      ...options,
      journals,
      journalsNamedBy: "journal-option",
      patterns: words.operands,
    };
  }
  if (words.operands.length > 0) {
    return usageError(notBothMessage(words.operands));
  }
  return {
    kind: "report",
    command,
    ...options,
    journals,
    journalsNamedBy: "journal-option",
    patterns: [],
  };
}

/** Every flag the valuation and filter splitters take out of the words, as they match them: whole words only. */
const splitFlags: ReadonlySet<string> = new Set([
  "-B",
  "--basis",
  "-V",
  "--market",
  "-X",
  "--exchange",
  "--now",
  "-D",
  "--daily",
  "-W",
  "--weekly",
  "-M",
  "--monthly",
  "--quarterly",
  "-Y",
  "--yearly",
  "-b",
  "--begin",
  "-e",
  "--end",
  "-p",
  "--period",
  "--depth",
  "-S",
  "--sort",
]);

type Writers = {
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
};

/**
 * Prints help, the version or a usage error from the words alone, and gives the exit status, when the words hold
 * no valuation or filter flag before `--`: the splitters would then leave them as they are and ask
 * for nothing, so this is the answer `runCli` gives. Gives undefined for anything else, which only
 * `runCli` can answer.
 */
export function answerFromArguments(argv: readonly string[], io: Writers): number | undefined {
  const terminator = argv.indexOf("--");
  const flagged = terminator === -1 ? argv : argv.slice(0, terminator);
  if (flagged.some((word) => splitFlags.has(word))) {
    return undefined;
  }
  const reading = readArguments(argv, { asksForValuation: false, asksForFilters: false });
  if (reading.kind === "help") {
    io.writeStdout(usage);
    return 0;
  }
  if (reading.kind === "version") {
    io.writeStdout(versionText);
    return 0;
  }
  if (reading.kind === "usage") {
    return reportUsageError(reading.message, io);
  }
  return undefined;
}
