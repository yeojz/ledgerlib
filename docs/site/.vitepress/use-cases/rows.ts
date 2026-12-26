/*
 * Which journal lines each row of a report read, so the explorer can light one row's lines. The
 * tool's report rows carry no journal position, so this works from what the tool prints: its
 * report rows, laid out on its output by the rule the landing page's trace uses, and the
 * transactions the run selected, from `print --json` with the run's own words. A row these cannot
 * settle exactly falls back to the whole run's lines read, and says why.
 */
import { rowsOfLines, type LaidOutRow } from "../trace/trace-links.ts";
import {
  shownText,
  type LineRange,
  type OutputSpan,
  type SnapshotRow,
  type SnapshotRun,
} from "./snapshot.ts";

/** A report row as `--json` gives it, with the fields that place it in the journal. */
export type ReportRow = LaidOutRow & {
  readonly account?: string;
  readonly date?: string;
  readonly payee?: string;
  readonly begin?: string;
  readonly end?: string;
};

/** A transaction the run selected: its date, payee, the accounts it posts to and its entry. */
export type SelectedTransaction = {
  readonly date: string;
  readonly payee: string;
  readonly accounts: readonly string[];
  readonly range: LineRange;
};

/** A periodic transaction of the journal: the accounts it budgets and its entry. */
export type PeriodicEntry = { readonly accounts: readonly string[]; readonly range: LineRange };

const printed = "printed-transaction";

function spansOf(rowOfLine: readonly (number | null)[], count: number): (OutputSpan | null)[] {
  const spans: (OutputSpan | null)[] = Array.from({ length: count }, () => null);
  for (const [index, row] of rowOfLine.entries()) {
    if (row !== null) {
      const span = spans[row];
      spans[row] = { from: span?.from ?? index + 1, to: index + 1 };
    }
  }
  return spans;
}

// A printed transaction is a block of lines, and a blank line stands between two of them.
function printedLines(shown: readonly string[]): readonly (number | null)[] {
  let row = 0;
  return shown.map((line) => {
    if (line === "") {
      row += 1;
      return null;
    }
    return row;
  });
}

/**
 * Each row's span of the shown output, or null for a total, and the lines no row prints: the rule
 * before a total, the total, and the blank lines between printed transactions. Refuses output
 * that does not lay out as its rows.
 */
export function outputLayout(
  shown: readonly string[],
  rows: readonly ReportRow[],
): { readonly spans: readonly (OutputSpan | null)[]; readonly decoration: readonly number[] } {
  const isPrint = rows.length > 0 && rows.every((row) => row.kind === printed);
  const rowOfLine = isPrint ? printedLines(shown) : rowsOfLines(shown.length, rows);
  const blocks = isPrint ? new Set(rowOfLine?.filter((row) => row !== null)).size : rows.length;
  if (rowOfLine === null || blocks !== rows.length) {
    throw new Error(
      `The output does not lay out as its ${String(rows.length)} report rows; the explorer cannot light a row of it.`,
    );
  }
  const total = (row: number | null): boolean =>
    row === null || (rows[row]?.kind ?? "").endsWith("total");
  const spans = spansOf(rowOfLine, rows.length).map((span, index) => (total(index) ? null : span));
  const decoration = rowOfLine.flatMap((row, index) => (total(row) ? [index + 1] : []));
  return { spans, decoration };
}

const under = (posted: string, account: string): boolean =>
  posted === account || posted.startsWith(`${account}:`);

const inPeriod = (date: string, row: ReportRow): boolean =>
  date >= (row.begin ?? "") && date < (row.end ?? "");

/**
 * The journal lines one report row read, or why they cannot be settled: a balance row's
 * transactions that post to its account or one under it, a register row's one transaction of its
 * date, payee and account, a period row's transactions of its account in its period, a budget
 * row's transactions in its period through a budgeted account and the periodic entries that budget
 * its account, and a printed transaction's own entry. `index` is the row's place among the report's rows.
 */
export function rowLines(
  row: ReportRow,
  index: number,
  selected: readonly SelectedTransaction[],
  periodic: readonly PeriodicEntry[],
): { readonly lines: readonly LineRange[] } | { readonly fallback: string } {
  const account = row.account ?? "";
  const posting = (transaction: { readonly accounts: readonly string[] }): boolean =>
    transaction.accounts.some((posted) => under(posted, account));
  let found: readonly LineRange[];
  switch (row.kind) {
    case "account": {
      found = selected.filter(posting).map((transaction) => transaction.range);
      break;
    }
    case "posting": {
      const matches = selected.filter(
        (transaction) =>
          transaction.date === row.date &&
          transaction.payee === row.payee &&
          transaction.accounts.includes(account),
      );
      if (matches.length !== 1) {
        return {
          fallback: `${String(matches.length)} selected transactions match ${row.date ?? ""} ${row.payee ?? ""} ${account}`,
        };
      }
      found = matches.map((transaction) => transaction.range);
      break;
    }
    case "period": {
      // A register row names its posting's own account, so an account under it is another row.
      found = selected
        .filter(
          (transaction) =>
            inPeriod(transaction.date, row) && transaction.accounts.includes(account),
        )
        .map((transaction) => transaction.range);
      break;
    }
    case "budget-account": {
      // A budget counts only postings to budgeted accounts, so a posting under the row's account
      // counts when it is also at or under an account a periodic transaction budgets.
      const budgeted = periodic.flatMap((entry) => entry.accounts);
      const counted = (posted: string): boolean =>
        under(posted, account) && budgeted.some((budget) => under(posted, budget));
      found = [
        ...periodic.filter(posting).map((entry) => entry.range),
        ...selected
          .filter(
            (transaction) => inPeriod(transaction.date, row) && transaction.accounts.some(counted),
          )
          .map((transaction) => transaction.range),
      ];
      break;
    }
    case printed: {
      const own = selected[index];
      if (own === undefined || own.date !== row.date || own.payee !== row.payee) {
        return {
          fallback: `the transaction in its place is ${own === undefined ? "missing" : `${own.date} ${own.payee}`}`,
        };
      }
      found = [own.range];
      break;
    }
    default: {
      throw new Error(`The explorer does not know which lines a ${row.kind} row reads.`);
    }
  }
  if (found.length === 0) {
    return { fallback: `no posting to ${account} counts toward this row` };
  }
  // A run reads one journal, so its spans are ordered by their first line.
  return { lines: found.toSorted((a, b) => a.from - b.from) };
}

/**
 * Every row of a run that prints one, with its output span and lines read, the whole run's lines
 * for a row that falls back, and the shown lines no row prints.
 */
export function reportRows(
  shown: readonly string[],
  rows: readonly ReportRow[],
  selected: readonly SelectedTransaction[],
  periodic: readonly PeriodicEntry[],
  runLines: readonly LineRange[],
): { readonly rows: readonly SnapshotRow[]; readonly decoration: readonly number[] } {
  const { spans, decoration } = outputLayout(shown, rows);
  const read = rows.flatMap((row, index): SnapshotRow[] => {
    const output = spans[index];
    if (output === null || output === undefined) {
      return [];
    }
    const lines = rowLines(row, index, selected, periodic);
    return "lines" in lines
      ? [{ output, lines: lines.lines }]
      : [{ output, lines: runLines, fallback: lines.fallback }];
  });
  return { rows: read, decoration };
}

const within = (inner: LineRange, outer: LineRange): boolean =>
  inner.file === outer.file && outer.from <= inner.from && inner.to <= outer.to;

/**
 * What is wrong with a run's rows, if anything: a shown line that is neither one row's nor
 * decoration, or that is claimed more than once; a row that lights a line the run did not read; a
 * failing run with rows.
 */
export function layoutIssues(
  run: Pick<SnapshotRun, "status" | "stdout" | "stderr" | "lines" | "rows" | "decoration">,
): readonly string[] {
  // A run without rows claims no line, so a run that succeeds and printed is refused.
  const rows = run.rows ?? [];
  const decoration = run.decoration ?? [];
  if (run.status !== 0) {
    return rows.length > 0 || decoration.length > 0 ? ["a failing run has no rows"] : [];
  }
  const text = shownText({ ...run, id: "", command: "" }, false);
  const count = text === "" ? 0 : text.split("\n").length;
  const claims = new Map<number, number>();
  const claim = (line: number): void => {
    claims.set(line, (claims.get(line) ?? 0) + 1);
  };
  for (const row of rows) {
    for (let line = row.output.from; line <= row.output.to; line += 1) {
      claim(line);
    }
  }
  for (const line of decoration) {
    claim(line);
  }
  const issues: string[] = [];
  for (let line = 1; line <= count; line += 1) {
    const times = claims.get(line) ?? 0;
    if (times === 0) {
      issues.push(`line ${String(line)} is neither a row's nor decoration`);
    } else if (times > 1) {
      issues.push(`line ${String(line)} is claimed ${String(times)} times`);
    }
  }
  for (const line of [...claims.keys()].filter((claimed) => claimed > count || claimed < 1)) {
    issues.push(`line ${String(line)} is past the shown output`);
  }
  for (const row of rows) {
    for (const range of row.lines) {
      if (!run.lines.some((read) => within(range, read))) {
        issues.push(
          `the row at line ${String(row.output.from)} lights ${range.file} lines ${String(range.from)} to ${String(range.to)}, which the run did not read`,
        );
      }
    }
  }
  return issues;
}

// The flags that group a register's rows by period.
const periodFlags: ReadonlySet<string> = new Set([
  "-D",
  "--daily",
  "-W",
  "--weekly",
  "-M",
  "--monthly",
  "--quarterly",
  "-Y",
  "--yearly",
]);

/**
 * The lines a run read that none of its rows lights. Every row of a register by posting and every
 * printed transaction is shown, so there they must be none. A balance leaves out an account that
 * comes to zero, a budget shows only budgeted accounts, and a register by period leaves out a
 * period row that comes to zero, so their rows may light fewer lines; they are not held to it.
 */
export function unlitReads(
  run: Pick<SnapshotRun, "command" | "status" | "lines" | "rows">,
): readonly LineRange[] {
  const words = run.command.split(" ");
  const byPosting = words[1] === "register" && !words.some((word) => periodFlags.has(word));
  if (run.status !== 0 || !(byPosting || words[1] === "print")) {
    return [];
  }
  const lit = (run.rows ?? []).flatMap((row) => row.lines);
  return run.lines.filter((read) => !lit.some((range) => within(read, range)));
}
