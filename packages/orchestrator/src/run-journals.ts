import {
  ConfigOptionsError,
  ledgerlibPrefix,
  parseParts,
  type DecimalMark,
  type Host,
  type JournalTables,
  type RaisedSpanIssue,
} from "@ledgerlib/core";
import { includeMessages } from "./include/include-rules.js";
import { failed, succeeded, type Attempt } from "./outcome.js";
import { configRequestIssues } from "./configured-host.js";
import type { OneAtATime } from "./one-at-a-time.js";
import type { JournalIdentity, ReadJournal, ReadSet } from "./read-journals.js";
import type { CachedRun, ParsedJournal, RunKey, RunResultCache } from "./run-result-cache.js";
import type { ConfigSource } from "./types.js";

export type RunContext = {
  readonly host: Host;
  readonly cache: RunResultCache;
  readonly configSource: ConfigSource;
  readonly oneAtATime: OneAtATime;
  /** The decimal mark of the journals that declare none. */
  readonly decimalMark: DecimalMark;
  /** What gave `decimalMark`: the config, or the request as a command-line flag; absent for the full stop no one set. */
  readonly decimalMarkFrom?: "config" | "flag";
};

function keyOf(
  read: ReadSet,
  decimalMark: DecimalMark,
  decimalMarkFrom: RunContext["decimalMarkFrom"],
): RunKey {
  return {
    decimalMark,
    ...(decimalMarkFrom === undefined ? {} : { decimalMarkFrom }),
    journals: read.map(({ name, identity, expansion }) => ({
      name,
      identity,
      readings: expansion.readings.map((reading) => reading.identity),
      outcomes: expansion.outcomes,
    })),
  };
}

/** The include decisions the orchestrator made in a journal, at their include lines in the spliced source. */
function includeFindingsOf(journal: ReadJournal, tables: JournalTables): RaisedSpanIssue[] {
  return journal.expansion.findings.map(({ reading, start, end, code, message }) => {
    const from = tables.splicedOffsetOf(reading, start);
    return { journal: journal.name, code, message, span: { start: from, end: from + end - start } };
  });
}

/** Ledgerlib lines in a part other than the top part, once for each reading that holds one, at its first such line; only the top part's count. */
function frontmatterFindingsOf(journal: ReadJournal, tables: JournalTables): RaisedSpanIssue[] {
  const reported = new Set<number>();
  const found: RaisedSpanIssue[] = [];
  // A text without the prefix holds no ledgerlib line, so its entries are not walked.
  if (!tables.source.includes(ledgerlibPrefix)) {
    return found;
  }
  for (const line of tables.commentLines(ledgerlibPrefix)) {
    const { reading } = tables.locate(line.start);
    if (reading === 0 || reported.has(reading)) {
      continue;
    }
    reported.add(reading);
    found.push({
      journal: journal.name,
      code: "include/frontmatter",
      message: includeMessages.frontmatter(journal.address ?? journal.name),
      span: { start: line.start, end: line.start },
    });
  }
  return found;
}

/** Parses each journal once from its parts and runs the host on the very tables the cache keeps, with the include decisions as diagnostics the host weighs like any rule's. */
async function parseAndRun(
  host: Host,
  focus: string,
  read: ReadSet,
  { decimalMark, decimalMarkFrom }: Pick<RunContext, "decimalMark" | "decimalMarkFrom">,
): Promise<CachedRun> {
  const journals = new Map<string, JournalTables>();
  const raised: RaisedSpanIssue[] = [];
  const parseOne = (journal: ReadJournal): ParsedJournal => {
    const { name, address, text, expansion } = journal;
    const { tables, diagnostics } = parseParts(expansion.tree, { decimalMark });
    journals.set(name, tables);
    raised.push(...includeFindingsOf(journal, tables), ...frontmatterFindingsOf(journal, tables));
    return { name, address, text, tables, parseDiagnostics: diagnostics };
  };
  const [first, ...rest] = read;
  const parsed: CachedRun["parsed"] = [parseOne(first), ...rest.map(parseOne)];
  const result = await host.run({
    focus,
    journals,
    raised,
    ...(decimalMarkFrom === undefined
      ? {}
      : { defaultDecimalMark: { mark: decimalMark, from: decimalMarkFrom } }),
  });
  return { parsed, result };
}

async function findOrRun(
  context: RunContext,
  focus: string,
  read: ReadSet,
): Promise<Attempt<CachedRun>> {
  const key = keyOf(read, context.decimalMark, context.decimalMarkFrom);
  const hit = context.cache.find(key);
  if (hit !== undefined) {
    return succeeded(hit);
  }
  // A run result can be most of the heap, so the old one must not stay alive while the next is built.
  context.cache.clear();
  try {
    const run = await parseAndRun(context.host, focus, read, context);
    context.cache.replace(key, run);
    return succeeded(run);
  } catch (error) {
    if (error instanceof ConfigOptionsError) {
      return failed(
        configRequestIssues(
          context.configSource,
          error.issues.map(
            ({ journal, code, message }) => `journal "${journal}": ${message} [${code}]`,
          ),
        ),
      );
    }
    throw error;
  }
}

/** Answers from the run result cache when the journal set is unchanged, and otherwise parses and runs it. Requests wait for the run in progress, so an identical one then finds its result. */
export function runJournals(
  context: RunContext,
  focus: string,
  read: ReadSet,
): Promise<Attempt<CachedRun>> {
  return context.oneAtATime(() => findOrRun(context, focus, read));
}

/**
 * Keys the run of a write's changed journals again by the version the store gave the written text,
 * so the next read of the journals as written finds it. Each changed reading takes the identity a
 * read from the store gives it: its address as first read, at the written version. Nothing is kept
 * when the cache no longer holds that run.
 */
export function keepWrittenRun(
  cache: RunResultCache,
  {
    read,
    changed,
    version,
    decimalMark,
    decimalMarkFrom,
  }: {
    read: ReadSet;
    changed: ReadSet;
    version: string;
  } & Pick<RunContext, "decimalMark" | "decimalMarkFrom">,
): void {
  const changedKey = keyOf(changed, decimalMark, decimalMarkFrom);
  const run = cache.find(changedKey);
  if (run === undefined) {
    return;
  }
  const readKey = keyOf(read, decimalMark, decimalMarkFrom);
  const written = (now: JournalIdentity, before: JournalIdentity | undefined): JournalIdentity =>
    now.kind === "changed" && (before?.kind === "stored" || before?.kind === "missing")
      ? { kind: "stored", address: before.address, version }
      : now;
  cache.replace(
    {
      ...changedKey,
      journals: changedKey.journals.map((journal, index) => {
        const before = readKey.journals[index];
        return {
          ...journal,
          identity: written(journal.identity, before?.identity),
          readings: journal.readings.map((reading, at) => written(reading, before?.readings[at])),
        };
      }),
    },
    run,
  );
}
