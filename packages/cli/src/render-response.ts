import type { Response, LineIssue, RequestIssue } from "@ledgerlib/orchestrator";
import { lineIssuesOf, requestIssuesOf } from "@ledgerlib/orchestrator/internal";
import type { CliIo } from "./cli-io.js";
import { reportUsageError } from "./usage.js";
import { writeJson } from "./write-json.js";

export function lineIssueText(
  label: string,
  position: { readonly line: number; readonly column: number },
  diagnostic: Pick<LineIssue, "severity" | "message" | "code">,
): string {
  const { line, column } = position;
  const { severity, message, code } = diagnostic;
  return `${label}:${line}:${column}: ${severity}: ${message} [${code}]\n`;
}

function issueLine(issue: RequestIssue): string {
  return issue.kind === "config"
    ? `${issue.subject}: error: ${issue.message}\n`
    : `${issue.message}\n`;
}

export function writeRequestIssues(issues: readonly RequestIssue[], io: CliIo): void {
  for (const issue of issues) {
    io.writeStderr(issueLine(issue));
  }
}

// A report too long to build is no fault in how it was asked, so it exits 1 as a failed request does.
function isTooLong(response: Response): boolean {
  return requestIssuesOf(response.diagnostics).some(
    ({ code }) => code === "request/answer-too-long",
  );
}

const tooLongCause =
  "its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way.";

// The options of this command-line tool that print fewer rows, for each command that has them.
const narrowing: Readonly<Partial<Record<Response["command"], string>>> = {
  balance: "account patterns, a payee written @PATTERN, or a period with -b, -e or -p",
  register: "account patterns, a payee written @PATTERN, or a period with -b, -e or -p",
  lots: "account patterns",
  print: "account patterns, a payee written @PATTERN, or a period with -b, -e or -p",
  instruments: "account patterns",
};

// The budget report also refuses a report with more rows than it builds, so its own message says which limit it met.
const budgetNarrowing =
  "With this tool, print fewer rows with account patterns, a period with -b, -e or -p, or a longer interval with -W, -M, --quarterly or -Y.";

function tooLongLine(command: Response["command"], message: string): string {
  if (command === "budget") {
    return `${message} ${budgetNarrowing}\n`;
  }
  const options = narrowing[command];
  return options === undefined
    ? `The ${command} answer is too long to print: ${tooLongCause}\n`
    : `The ${command} report is too long to print: ${tooLongCause} Print fewer rows with ${options}.\n`;
}

export function exitCodeOf(response: Response): number {
  if (isTooLong(response)) {
    return 1;
  }
  if (requestIssuesOf(response.diagnostics).some(({ kind }) => kind === "request")) {
    return 2;
  }
  return response.ok ? 0 : 1;
}

/**
 * The include lines that reached a diagnostic's part, outermost first, as ledger prints its
 * chain; the response's `includedFrom` holds them nearest first.
 */
function chainLines(diagnostic: LineIssue): readonly string[] {
  return (diagnostic.includedFrom ?? [])
    .toReversed()
    .map(({ address, line, column }) => `In file included from ${address}:${line}:${column}:\n`);
}

/**
 * Prints what comes before an answer's text: its line issues, then its request issues. Answers the
 * exit status when a request issue means there is no text to print, and undefined when the text follows.
 */
export function renderResponseHead(response: Response, io: CliIo): number | undefined {
  // A chain is printed only where it changes, so the diagnostics of one part share one header.
  let previous = "";
  for (const diagnostic of lineIssuesOf(response.diagnostics)) {
    const chain = chainLines(diagnostic).join("");
    if (chain !== previous && chain !== "") {
      io.writeStderr(chain);
    }
    previous = chain;
    io.writeStderr(lineIssueText(diagnostic.address ?? diagnostic.journal, diagnostic, diagnostic));
  }
  const requestIssues = requestIssuesOf(response.diagnostics);
  const tooLong = requestIssues.find(({ code }) => code === "request/answer-too-long");
  if (tooLong !== undefined) {
    io.writeStderr(tooLongLine(response.command, tooLong.message));
    return exitCodeOf(response);
  }
  const invalid = requestIssues.find(({ kind }) => kind === "request");
  if (invalid !== undefined) {
    return reportUsageError(invalid.message, io);
  }
  // The diagnostics above already say what journal/has-errors sums up, as ledger prints only the errors.
  writeRequestIssues(
    requestIssues.filter(({ code }) => code !== "journal/has-errors"),
    io,
  );
  return undefined;
}

/**
 * An issue with a page after the first, once the pages before it are printed: said on standard
 * error, and a failure whatever it is, since the report printed is not whole.
 */
export function renderLaterPageIssue(response: Response, io: CliIo): number {
  const requestIssues = requestIssuesOf(response.diagnostics);
  const tooLong = requestIssues.find(({ code }) => code === "request/answer-too-long");
  if (tooLong === undefined) {
    writeRequestIssues(requestIssues, io);
  } else {
    io.writeStderr(tooLongLine(response.command, tooLong.message));
  }
  return 1;
}

export function renderResponseAsText(response: Response, io: CliIo): number {
  const ended = renderResponseHead(response, io);
  if (ended !== undefined) {
    return ended;
  }
  if (response.output !== undefined) {
    io.writeStdout(response.output);
  }
  return exitCodeOf(response);
}

// An answer is written in pieces, as JSON.stringify(response, null, 2) gives it, so that a register too long
// for one string can still be written; an answer under a piece's length is still one write.
export function renderResponseAsJson(response: Response, io: CliIo): number {
  let held: string | undefined;
  writeJson(response, (piece) => {
    if (held !== undefined) {
      io.writeStdout(held);
    }
    held = piece;
  });
  io.writeStdout(`${held ?? ""}\n`);
  return exitCodeOf(response);
}
