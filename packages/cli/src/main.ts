import { parse as parsePath } from "node:path";
import { parseArgs } from "node:util";
import { requestIssue, requestIssuesOf } from "@ledgerlib/orchestrator/internal";
import {
  createHost,
  parse,
  readIncludeLines,
  type SpanIssue,
  type JournalTables,
  type ReportRow,
} from "@ledgerlib/core";
import { decodeUtf8Strictly } from "@ledgerlib/fs-node/internal";
import { assignUuids, formatJournal, readFormatStyle, ReportArgsError } from "@ledgerlib/plugins";
import type { CliIo } from "./cli-io.js";
import { loadOrchestrator } from "./load-orchestrator.js";
import { renderResponseAsJson, lineIssueText, writeRequestIssues } from "./render-response.js";
import { runOrchestratorCommand } from "./run-orchestrator-command.js";
import { notUtf8FileMessage, unreadableFileMessage } from "./unreadable-file.js";
import { reportUsageError, usage } from "./usage.js";
import { versionText } from "./version.js";
import { isReportCommand, readArguments, type FileCommand } from "./read-arguments.js";
import { splitFilters, type SplitFilters } from "./filter-request.js";
import { splitValuation, type SplitValuation } from "./valuation-request.js";

export type { CliIo } from "./cli-io.js";

type FileCommandSpec = {
  /** Said on standard error when the file has an include line, which the command does not follow. */
  readonly partsNote: (file: string) => string;
  readonly render: (
    parsed: { readonly tables: JournalTables },
    io: CliIo,
    file: string,
  ) => Rendered;
};

/** The text a print command writes, or the issues that stop it. */
type Rendered = { readonly text: string; readonly diagnostics: readonly SpanIssue[] };

// A journal without a formatter style prints as written, so formatting never changes a journal that asks for nothing.
function renderFormatted({ tables }: { readonly tables: JournalTables }, file: string): Rendered {
  const { style, diagnostics } = readFormatStyle(tables, parsePath(file).name);
  return {
    text: style === undefined ? tables.source : formatJournal(tables, style),
    diagnostics,
  };
}

const printCommands = {
  format: {
    partsNote: (file) =>
      `${file}: format reads this file alone and prints its include lines as written, so the parts they read are not formatted.`,
    render: (parsed, _io, file) => renderFormatted(parsed, file),
  },
  uuid: {
    partsNote: (file) =>
      `${file}: uuid reads this file alone and prints its include lines as written, so the transactions of the parts they read get no uuid. Run uuid on each part as well.`,
    render: ({ tables }, io) => ({ text: assignUuids(tables, io.newUuid), diagnostics: [] }),
  },
} satisfies Record<FileCommand, FileCommandSpec>;

export function reportSpanIssues(
  file: string,
  tables: JournalTables,
  diagnostics: readonly SpanIssue[],
  writeStderr: (text: string) => void,
): void {
  for (const diagnostic of diagnostics) {
    const { line, column } = tables.locate(diagnostic.span.start);
    writeStderr(
      lineIssueText(
        file,
        { line, column },
        {
          severity: diagnostic.severity,
          message: diagnostic.message,
          code: diagnostic.code,
        },
      ),
    );
  }
}

function readJournal(file: string, command: FileCommand, io: CliIo): string | undefined {
  let bytes: Uint8Array;
  try {
    bytes = io.readFileBytes(file);
  } catch {
    io.writeStderr(`${unreadableFileMessage(file)}\n`);
    return undefined;
  }
  const text = decodeUtf8Strictly(bytes);
  if (text === undefined) {
    io.writeStderr(`${notUtf8FileMessage(file, command)}\n`);
  }
  return text;
}

/** Whether the file has an include line ledgerlib would follow, outside a comment block. */
function hasIncludeLine(source: string): boolean {
  return readIncludeLines(source).some((line) => !line.inCommentBlock && line.code === undefined);
}

function hasError(diagnostics: readonly SpanIssue[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

const numberFormatWarnings: ReadonlySet<string> = new Set([
  "core/number-format-from-default",
  "core/number-format-flag-not-applied",
]);

/**
 * The warnings a report gives a journal under --decimal-comma, for a command that reads
 * the file alone: the host raises them, at the severity the journal's frontmatter sets.
 */
async function flagWarningsOf(tables: JournalTables, file: string): Promise<readonly SpanIssue[]> {
  const result = await createHost({ plugins: [] }).run({
    focus: file,
    journals: new Map([[file, tables]]),
    defaultDecimalMark: { mark: ",", from: "flag" },
  });
  return result.diagnostics.filter(({ code }) => numberFormatWarnings.has(code));
}

async function runFileCommand(
  file: string,
  command: FileCommand,
  options: { readonly check: boolean; readonly decimalComma: boolean },
  io: CliIo,
): Promise<number> {
  const { check } = options;
  const source = readJournal(file, command, io);
  if (source === undefined) {
    return 1;
  }
  const parsed = parse(source, { decimalMark: options.decimalComma ? "," : "." });
  const { diagnostics } = parsed;
  reportSpanIssues(file, parsed.tables, diagnostics, io.writeStderr);
  if (hasError(diagnostics)) {
    return 1;
  }
  if (options.decimalComma) {
    const warnings = await flagWarningsOf(parsed.tables, file);
    reportSpanIssues(file, parsed.tables, warnings, io.writeStderr);
    if (hasError(warnings)) {
      return 1;
    }
  }
  const rendered = printCommands[command].render(parsed, io, file);
  reportSpanIssues(file, parsed.tables, rendered.diagnostics, io.writeStderr);
  if (hasError(rendered.diagnostics)) {
    return 1;
  }
  if (hasIncludeLine(source)) {
    io.writeStderr(`${printCommands[command].partsNote(file)}\n`);
  }
  if (!check) {
    io.writeStdout(rendered.text);
    return 0;
  }
  if (rendered.text === source) {
    return 0;
  }
  io.writeStderr(
    `${file}: formatting would change this journal. Run "ledgerlib format ${file}" and save its output over the file.\n`,
  );
  return 1;
}

/** The `plugins` listing as text: the config file in use first, then each plugin with its reports. */
function describeListingRow(row: ReportRow): string {
  if (row.kind === "config") {
    return typeof row["path"] === "string"
      ? `Config file: ${row["path"]}\n`
      : "Config file: none found, so every built-in plugin runs\n";
  }
  const name = String(row["name"]);
  const reports = Array.isArray(row["reports"]) ? row["reports"].map(String) : [];
  return reports.length === 0 ? `  ${name}\n` : `  ${name} (reports: ${reports.join(", ")})\n`;
}

async function runPlugins(configPath: string | undefined, io: CliIo): Promise<number> {
  const loaded = await loadOrchestrator({ configPath, io, named: [] });
  if (!loaded.ok) {
    writeRequestIssues(loaded.issues, io);
    return 1;
  }
  const listing = await loaded.orchestrator.plugins();
  const requestIssues = requestIssuesOf(listing.diagnostics);
  if (requestIssues.length > 0) {
    writeRequestIssues(requestIssues, io);
    return 1;
  }
  io.writeStdout((listing.rows ?? []).map(describeListingRow).join(""));
  return 0;
}

// The flags could not be split, so the command and --json are looked for in the words as written.
function reportArgsMistake(message: string, argv: readonly string[], io: CliIo): number {
  const terminator = argv.indexOf("--");
  const { positionals, values } = parseArgs({
    args: terminator === -1 ? [...argv] : argv.slice(0, terminator),
    options: { json: { type: "boolean" } },
    allowPositionals: true,
    strict: false,
  });
  const command = positionals.find(isReportCommand);
  if (values.json === true && command !== undefined) {
    return renderResponseAsJson(
      {
        ok: false,
        command,
        diagnostics: [requestIssue({ code: "request/invalid", subject: command, message })],
        journals: [],
      },
      io,
    );
  }
  return reportUsageError(message, io);
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let split: SplitValuation;
  let filtered: SplitFilters;
  try {
    split = splitValuation(argv, io.now);
    filtered = splitFilters(split.others);
  } catch (error) {
    if (error instanceof ReportArgsError) {
      return reportArgsMistake(error.message, argv, io);
    }
    throw error;
  }
  const { valuation, asksForValuation } = split;
  const { filters, others, asksForFilters } = filtered;
  const reading = readArguments(others, { asksForValuation, asksForFilters });
  switch (reading.kind) {
    case "help":
      io.writeStdout(usage);
      return 0;
    case "version":
      io.writeStdout(versionText);
      return 0;
    case "usage":
      return reportUsageError(reading.message, io);
    case "plugins":
      return runPlugins(reading.configPath, io);
    case "file":
      return runFileCommand(
        reading.file,
        reading.command,
        { check: reading.check, decimalComma: reading.decimalComma },
        io,
      );
    case "report": {
      const {
        command,
        configPath,
        json,
        flat,
        unbudgeted,
        raw,
        decimalComma,
        journals,
        journalsNamedBy,
        patterns,
      } = reading;
      return runOrchestratorCommand(
        {
          configPath,
          valuation,
          filters,
          json,
          flat,
          unbudgeted,
          raw,
          decimalComma,
          command,
          journals,
          journalsNamedBy,
          patterns,
        },
        io,
      );
    }
  }
}
