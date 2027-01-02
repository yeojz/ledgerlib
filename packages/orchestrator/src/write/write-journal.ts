import type { Host, ReportRow } from "@ledgerlib/core";
import { configRequestIssues } from "../configured-host.js";
import { diagnosticsOf } from "../diagnostics.js";
import { responseLineIssues } from "../response-line-issues.js";
import { isJournalStoreError, movedVersionMessage, type JournalStore } from "@ledgerlib/store";
import type { LineIssue } from "../types.js";
import { hasErrorsIssue } from "../guard.js";
import { failed, succeeded, type Attempt, type Outcome } from "../outcome.js";
import { requestIssue, type RequestIssue } from "../issues.js";
import { lineEndingOf } from "@ledgerlib/plugins/internal";
import { createReadMemo, type ReadMemo } from "../include/read-parts.js";
import {
  responseJournalsOf,
  readAssuming,
  readJournals,
  readIssueOf,
  type MissingFocus,
  type ReadJournal,
  type ReadSet,
} from "../read-journals.js";
import type { OneAtATime } from "../one-at-a-time.js";
import { checkFocusAddress, checkJournalNames, invalidRequestIssue } from "../request-words.js";
import { journalsOfRequest } from "../check-request-shape.js";
import { keepWrittenRun, runJournals, type RunContext } from "../run-journals.js";
import { stopped } from "../stopped.js";
import type {
  Response,
  ResponseJournal,
  JournalSetRequest,
  WriteCommand,
  WriteMethod,
} from "../types.js";
import { writeCommandOf } from "../write-commands.js";
import type { IncludeLinesMemo, IncludeLinesRun } from "../include/include-lines-memo.js";
import type { IncludeLimits } from "../include/include-rules.js";
import { hasLanded, landedStart } from "./check-landed.js";
import { laterEntryLineBefore } from "./later-entries.js";
import { changedJournal, type PartChange } from "./change-parts.js";
import { checkEdit } from "./check-edit.js";
import { checkLineLengths } from "./check-line-lengths.js";
import type { AppendTarget, Planned, WritePlan } from "./plans.js";
import { transactionRowFor } from "./same-transaction.js";

export type WriteContext = {
  readonly store: JournalStore;
  readonly hosted: Attempt<Host>;
  readonly run: Omit<RunContext, "host">;
  readonly newUuid: () => string;
  readonly limits: IncludeLimits;
  readonly includeLines: IncludeLinesMemo;
  /** Takes one whole write at a time, from its first read to its store write, so writes of one orchestrator cannot interleave. */
  readonly writes: OneAtATime;
};

/** A write the orchestrator checked the shape of: its fields, checked before anything is read, and the plan that changes the focus journal. */
export type WriteRequest = {
  readonly method: WriteMethod;
  readonly journals: JournalSetRequest["journals"];
  readonly expectedVersion: string | undefined;
  /** The part of the focus journal the write names, as an address the store's `read` takes. */
  readonly part: string | undefined;
  readonly fields: Outcome<undefined, string>;
  /** Plugins the plan relies on, such as the uuid plugin for finding a transaction by its uuid. */
  readonly requiredPlugins: readonly string[];
  readonly plan: WritePlan;
};

const missingFocusOf: Readonly<Record<WriteMethod, MissingFocus>> = {
  appendTransaction: "create",
  replaceTransaction: "refuse",
  declareAccount: "create",
  declareCommodity: "create",
  assignUuids: "refuse",
};

/**
 * The one address a write changes: a reading of the focus journal, the address written and the canonical address every
 * reading of it in the request is known by, its text as read, and the version a store write expects, null to create it.
 */
type Target = {
  readonly reading: number;
  readonly address: string;
  readonly canonical: string | undefined;
  readonly text: string;
  readonly expectedVersion: string | null;
};

/** What a write knows once the journals are read and the change is planned, before it is checked and written. */
type PlannedWrite = {
  readonly focus: ReadJournal;
  readonly others: readonly ReadJournal[];
  /** The line issues of the run the write was planned on, for a write already in the journal; the run itself is not kept, so it can go before the changed set runs. */
  readonly currentLineIssues: readonly LineIssue[];
  readonly planned: Planned;
  readonly target: Target;
  readonly runContext: RunContext;
  readonly journals: readonly ResponseJournal[];
};

/** A write that stopped before it was planned, with the journals it read. */
type Stop = {
  readonly requestIssues: readonly RequestIssue[];
  readonly journals: readonly ResponseJournal[];
  readonly lineIssues?: readonly LineIssue[];
};

function writeOutcomeUnknownMessage(address: string): string {
  return `The journal store did not say whether it wrote ${address}, and reading it again could not tell. Read the journal before sending the write again; a transaction sent with a uuid can be sent again with the same uuid.`;
}

function storeFailedMessage(address: string): string {
  return `Cannot write ${address}: the journal store failed without changing it. Try again later.`;
}

function expectedVersionMessage({
  address,
  expected,
  current,
}: {
  address: string;
  expected: string;
  current: string;
}): string {
  return `${address} is at version ${current}, not the expected version ${expected}, so something changed it after it was read. Read it again, then send the write with its new version.`;
}

function checkWriteRequest({
  command,
  journals,
  fields,
}: {
  command: WriteCommand;
  journals: JournalSetRequest["journals"];
  fields: Outcome<undefined, string>;
}): Attempt<string> {
  const names = checkJournalNames(command, journals);
  if (!names.ok) {
    return names;
  }
  const address = checkFocusAddress({ command, journals });
  if (!address.ok) {
    return address;
  }
  return fields.ok ? address : failed([invalidRequestIssue(command, fields.failure)]);
}

function notAPartMessage({
  part,
  address,
  why,
  creates = true,
}: {
  part: string;
  address: string;
  why: string;
  creates?: boolean;
}): string {
  const created = creates
    ? `, or one that an include line of ${address} would read once it exists`
    : "";
  return `${part} is not a part of ${address}: ${why}. Name a part the journal reads, as the answer's parts list them${created}.`;
}

/** The reading of the focus journal at the canonical address `read` answered for a part the write names. */
function readingAt(focus: ReadJournal, canonical: string): number {
  return focus.expansion.readings.findIndex(
    (reading, index) => (index === 0 ? focus.canonical : reading.address) === canonical,
  );
}

/** Where an append that names a part goes, with the journals read again when the part does not exist yet; or why it cannot go there. */
async function appendTargetOf({
  context,
  memo,
  includeLines,
  journals,
  part,
  createsNothing,
}: {
  context: WriteContext;
  memo: ReadMemo;
  includeLines: IncludeLinesRun;
  journals: readonly [ReadJournal, ...ReadJournal[]];
  part: string;
  /** The command, when it creates no part that is not there yet, such as assign_uuids. */
  createsNothing: string | undefined;
}): Promise<
  Outcome<
    {
      readonly appendTo: AppendTarget;
      readonly journals: readonly [ReadJournal, ...ReadJournal[]];
    },
    RequestIssue
  >
> {
  const [focus] = journals;
  const address = focus.address ?? "";
  const top = (): AppendTarget => ({
    reading: 0,
    text: focus.text,
    lineEnding: lineEndingOf(focus.text),
  });
  if (part === focus.address) {
    return succeeded({ appendTo: top(), journals });
  }
  const read = await memo(part);
  if (read.ok) {
    const reading = readingAt(focus, read.stored.address);
    const found = focus.expansion.readings[reading];
    if (found === undefined) {
      return failed(
        requestIssue({
          code: "request/not-a-part",
          subject: part,
          message: notAPartMessage({
            part,
            address,
            why: "no include line of the journal reads it",
          }),
        }),
      );
    }
    return succeeded({
      appendTo:
        reading === 0 ? top() : { reading, text: found.text, lineEnding: lineEndingOf(found.text) },
      journals,
    });
  }
  if (!isJournalStoreError(read.error) || read.error.code !== "journal/missing") {
    return failed(readIssueOf({ error: read.error, address: part }));
  }
  if (createsNothing !== undefined) {
    return failed(
      requestIssue({
        code: "request/not-a-part",
        subject: part,
        message: notAPartMessage({
          part,
          address,
          why: `nothing is there, and ${createsNothing} creates nothing`,
          creates: false,
        }),
      }),
    );
  }
  const again: ReadJournal[] = [];
  for (const journal of journals) {
    const assuming = await readAssuming({
      store: context.store,
      memo,
      limits: context.limits,
      includeLines,
      journal,
      assumePresent: part,
    });
    if (!assuming.ok) {
      const [first] = assuming.failure;
      if (first === undefined) {
        throw new Error("A failed read names at least one issue");
      }
      return failed(first);
    }
    again.push(assuming.value);
  }
  const [assumedFocus] = again;
  const assumed = assumedFocus?.expansion.assumed;
  const [only, ...more] = assumed?.readings ?? [];
  if (assumedFocus === undefined || only === undefined || more.length > 0) {
    const why =
      only === undefined
        ? "nothing is there, and no include line of the journal would read it"
        : `nothing is there, and the journal's include lines would read it ${more.length + 1} times`;
    return failed(
      requestIssue({
        code: "request/not-a-part",
        subject: part,
        message: notAPartMessage({ part, address, why }),
      }),
    );
  }
  const holder = assumedFocus.expansion.readings[only.holder];
  return succeeded({
    appendTo: {
      reading: only.reading,
      text: "",
      lineEnding: lineEndingOf(holder?.text ?? ""),
    },
    journals: again as unknown as readonly [ReadJournal, ...ReadJournal[]],
  });
}

/** The journals other than a focus journal the write creates, read again with its address assumed present, so a wildcard of theirs that would read it does in the check. */
async function othersAssumingFocus({
  context,
  memo,
  includeLines,
  journals,
}: {
  context: WriteContext;
  memo: ReadMemo;
  includeLines: IncludeLinesRun;
  journals: readonly [ReadJournal, ...ReadJournal[]];
}): Promise<Outcome<readonly [ReadJournal, ...ReadJournal[]], RequestIssue>> {
  const [focus, ...others] = journals;
  if (focus.identity.kind !== "missing" || focus.address === undefined) {
    return succeeded(journals);
  }
  const again: ReadJournal[] = [];
  for (const journal of others) {
    const assuming = await readAssuming({
      store: context.store,
      memo,
      limits: context.limits,
      includeLines,
      journal,
      assumePresent: focus.address,
    });
    if (!assuming.ok) {
      const [first] = assuming.failure;
      if (first === undefined) {
        throw new Error("A failed read names at least one issue");
      }
      return failed(first);
    }
    again.push(assuming.value);
  }
  return succeeded([focus, ...again]);
}

/** The address a planned change writes, from the reading it changes. */
function targetOf({
  journals,
  reading,
}: {
  journals: readonly [ReadJournal, ...ReadJournal[]];
  reading: number;
}): Target {
  const [focus, ...others] = journals;
  const read = focus.expansion.readings[reading];
  if (read === undefined || focus.address === undefined) {
    throw new Error("A write changes a reading of a journal read from the store");
  }
  if (reading === 0) {
    // A focus journal the write creates has no canonical address until a store answers one for it in another journal.
    const created = others
      .map(({ expansion }) => expansion.assumed?.address)
      .find((address) => address !== undefined);
    return {
      reading,
      address: focus.address,
      canonical: focus.canonical ?? created,
      text: focus.text,
      expectedVersion: focus.expectedVersion,
    };
  }
  if (read.address === undefined) {
    throw new Error("A part of a journal read from the store has an address");
  }
  return {
    reading,
    address: read.address,
    canonical: read.address,
    text: read.text,
    expectedVersion: read.identity.kind === "stored" ? read.identity.version : null,
  };
}

/** The change made to one journal of the request: every reading of the target's canonical address, and the focus journal's target reading itself. */
function changeIn({
  journal,
  isFocus,
  target,
  text,
}: {
  journal: ReadJournal;
  isFocus: boolean;
  target: Target;
  text: string;
}): PartChange {
  return {
    address: target.canonical ?? target.address,
    text,
    isChanged: (reading, address) =>
      (isFocus && reading === target.reading) ||
      (target.canonical !== undefined &&
        (reading === 0 ? journal.canonical : address) === target.canonical),
  };
}

/** Checks the request and the config, reads the journals and runs them as they are to plan the change. */
async function planWrite({
  context,
  write,
  includeLines,
}: {
  context: WriteContext;
  write: WriteRequest;
  includeLines: IncludeLinesRun;
}): Promise<Outcome<PlannedWrite, Stop>> {
  const command = writeCommandOf[write.method];
  const { journals: inputs, fields } = write;
  const named = journalsOfRequest({ journals: inputs });
  const checked = checkWriteRequest({ command, journals: inputs, fields });
  if (!checked.ok) {
    return failed({ requestIssues: checked.failure, journals: named });
  }
  if (!context.hosted.ok) {
    return failed({ requestIssues: context.hosted.failure, journals: named });
  }
  const host = context.hosted.value;
  const loaded = (plugin: string): boolean => host.plugins.some(({ name }) => name === plugin);
  const absent = write.requiredPlugins.find((plugin) => !loaded(plugin));
  if (absent !== undefined) {
    return failed({
      requestIssues: configRequestIssues(
        context.run.configSource,
        [
          `This write needs the "${absent}" plugin, which is not loaded. Remove "#ledgerlib plugin disable ${absent}" from the config file, or import a plugin named "${absent}".`,
        ],
        "config/missing-plugin",
      ),
      journals: named,
    });
  }
  // A fresh memo for every attempt, so a write planned again after a moved version reads the store afresh.
  const memo = createReadMemo(context.store);
  const read = await readJournals({
    store: context.store,
    inputs,
    missingFocus: missingFocusOf[write.method],
    limits: context.limits,
    includeLines,
    memo,
  });
  if (!read.ok) {
    return failed({
      requestIssues: read.failure,
      journals: responseJournalsOf({ inputs, read: read.read }),
    });
  }
  const journals = responseJournalsOf({ inputs, read: read.value });
  const address = checked.value;
  const assuming = await othersAssumingFocus({
    context,
    memo,
    includeLines,
    journals: read.value,
  });
  if (!assuming.ok) {
    return failed({ requestIssues: [assuming.failure], journals });
  }
  let readSet = assuming.value;
  // With no part, an append goes to the end of the top part.
  let appendTo: AppendTarget = {
    reading: 0,
    text: readSet[0].text,
    lineEnding: lineEndingOf(readSet[0].text),
  };
  let namedPart: AppendTarget | undefined;
  if (write.part !== undefined) {
    const aimed = await appendTargetOf({
      context,
      memo,
      includeLines,
      journals: readSet,
      part: write.part,
      createsNothing: write.method === "assignUuids" ? command : undefined,
    });
    if (!aimed.ok) {
      return failed({ requestIssues: [aimed.failure], journals });
    }
    readSet = aimed.value.journals;
    appendTo = aimed.value.appendTo;
    namedPart = aimed.value.appendTo;
  }
  const [focus, ...others] = readSet;
  // Without a null create-only version, a caller that names a version names a journal it read.
  if (write.expectedVersion !== undefined && focus.identity.kind === "missing") {
    return failed({
      requestIssues: [
        requestIssue({
          code: "journal/missing",
          subject: address,
          message: `No journal is at ${address}, so it is not at the expected version ${write.expectedVersion}. Send the write without an expected version to create it.`,
        }),
      ],
      journals,
    });
  }
  const runContext: RunContext = { ...context.run, host };
  const current = await runJournals(runContext, focus.name, readSet);
  if (!current.ok) {
    return failed({ requestIssues: current.failure, journals });
  }
  const [focusParsed] = current.value.parsed;
  const planned = write.plan({
    focus: focusParsed,
    readings: focus.expansion.readings,
    appendTo,
    named: namedPart,
    others: others.map(({ name }) => name),
    result: current.value.result,
    loaded,
    newUuid: context.newUuid,
  });
  if (!planned.ok) {
    const { code, message, subject, readBack } = planned.failure;
    // Text that would not read back in a journal that already holds an error may fail for that
    // error, such as a misplaced number format declaration, so the caller is sent to fix it first.
    const lineIssues = readBack === true ? responseLineIssues(current.value) : [];
    const withErrors = hasErrorsIssue({ command, lineIssues, refused: "wrote nothing" });
    if (withErrors !== undefined) {
      return failed({ requestIssues: [withErrors], journals, lineIssues });
    }
    return failed({
      requestIssues: [
        requestIssue({
          code,
          subject: subject ?? (code.startsWith("journal/") ? address : command),
          message,
        }),
      ],
      journals,
    });
  }
  const target = targetOf({
    journals: readSet,
    reading: planned.value.kind === "change" ? planned.value.reading : (planned.value.reading ?? 0),
  });
  checkEdit({ before: target.text, planned: planned.value });
  if (planned.value.kind === "change" && planned.value.edit !== undefined) {
    const { text, edit } = planned.value;
    const lengths = checkLineLengths({ text, edit });
    if (!lengths.ok) {
      return failed({ requestIssues: [invalidRequestIssue(command, lengths.failure)], journals });
    }
  }
  return succeeded({
    focus,
    others,
    currentLineIssues: planned.value.kind === "unchanged" ? responseLineIssues(current.value) : [],
    planned: planned.value,
    target,
    runContext,
    journals,
  });
}

/** Why a written entry would not be read once as an entry: text that swallows it, or a part the journal reads more than once. */
function entryNotReadMessage({
  address,
  readTwice,
}: {
  address: string;
  readTwice: boolean;
}): string {
  return readTwice
    ? `The new entry would be read more than once, because the journal reads ${address} more than once. Name a part the journal reads once, or the top part, with part, then send the write again.`
    : `The new entry would not be read as an entry of ${address}, because it falls inside other text such as a comment block that is never closed. Close or remove that text first, then send the write again.`;
}

/** How a store write ended: written at a version, refused with an issue and nothing written, moved, or unknown. */
type StoreOutcome =
  | { readonly kind: "written"; readonly version: string }
  | { readonly kind: "moved" }
  | { readonly kind: "refused"; readonly issue: RequestIssue };

/** Writes, and when the store rejects without saying why, reads the journal again to find out whether the text landed. */
async function writeToStore({
  store,
  text,
  target,
}: {
  store: JournalStore;
  text: string;
  target: Target;
}): Promise<StoreOutcome> {
  const { address, expectedVersion } = target;
  try {
    const { version } = await store.write({ address, text, expectedVersion });
    return { kind: "written", version };
  } catch (error) {
    if (isJournalStoreError(error)) {
      return error.code === "journal/moved"
        ? { kind: "moved" }
        : {
            kind: "refused",
            issue: requestIssue({ code: error.code, subject: address, message: error.message }),
          };
    }
  }
  // A journal still missing after a create, or still at the version read, was not written; a read that fails for another reason cannot tell either way.
  const now = await store.read(address).then(
    (read) => read,
    (error: unknown) =>
      isJournalStoreError(error) && error.code === "journal/missing"
        ? ("missing" as const)
        : undefined,
  );
  if (typeof now === "object" && now.text === text) {
    return { kind: "written", version: now.version };
  }
  const untouched =
    now === "missing"
      ? expectedVersion === null
      : now !== undefined && now.version === expectedVersion;
  if (untouched) {
    return {
      kind: "refused",
      issue: requestIssue({
        code: "store/failed",
        subject: address,
        message: storeFailedMessage(address),
      }),
    };
  }
  return {
    kind: "refused",
    issue: requestIssue({
      code: "store/write-outcome-unknown",
      subject: address,
      message: writeOutcomeUnknownMessage(address),
    }),
  };
}

/** The journals of the request with the moved address's version as it is now, read again after a moved version so the answer carries it. */
async function journalsAfterMoved({
  store,
  journals,
  target,
}: {
  store: JournalStore;
  journals: readonly ResponseJournal[];
  target: Target;
}): Promise<readonly ResponseJournal[]> {
  const [focus, ...others] = journals;
  if (focus === undefined) {
    return journals;
  }
  let version: string | undefined;
  try {
    ({ version } = await store.read(target.address));
  } catch {
    version = undefined;
  }
  if (target.reading === 0) {
    const { version: _read, ...rest } = focus;
    return [version === undefined ? rest : { ...rest, version }, ...others];
  }
  const parts = focus.parts?.map((part) =>
    part.address === target.address && version !== undefined ? { ...part, version } : part,
  );
  return [parts === undefined ? focus : { ...focus, parts }, ...others];
}

function answerRows(row: ReportRow | undefined): { readonly rows?: readonly ReportRow[] } {
  return row === undefined ? {} : { rows: [row] };
}

type Committed =
  | { readonly kind: "answer"; readonly response: Response }
  | {
      readonly kind: "moved";
      readonly address: string;
      readonly journals: readonly ResponseJournal[];
    };

/** Checks the version, runs the journals again with the change, refuses it when that leaves an error or the entry is not an entry of its own, and only then writes. */
async function commitWrite({
  context,
  command,
  write,
  plan,
  includeLines,
}: {
  context: WriteContext;
  command: WriteCommand;
  write: WriteRequest;
  plan: PlannedWrite;
  includeLines: IncludeLinesRun;
}): Promise<Committed> {
  const { focus, others, currentLineIssues, planned, target, runContext, journals } = plan;
  const { address } = target;
  // The response's keys keep their order: what the write found, then the command and its journals.
  const answer = (response: Omit<Response, "command" | "journals">): Committed => ({
    kind: "answer",
    response: { ...response, command, journals },
  });
  // What the write asks for is already there, so a retry that landed answers as done, whatever version it expected.
  if (planned.kind === "unchanged") {
    const lineIssues = currentLineIssues;
    const withErrors = hasErrorsIssue({ command, lineIssues, refused: "wrote nothing" });
    if (withErrors !== undefined) {
      return answer({ ok: false, diagnostics: diagnosticsOf(lineIssues, [withErrors]) });
    }
    return answer({
      ok: true,
      ...answerRows(planned.row),
      diagnostics: lineIssues,
      written: { address, version: target.expectedVersion ?? "", changed: false },
    });
  }
  if (write.expectedVersion !== undefined && target.expectedVersion === null) {
    return answer({
      ok: false,
      diagnostics: [
        requestIssue({
          code: "journal/missing",
          subject: address,
          message: `No journal is at ${address}, so it is not at the expected version ${write.expectedVersion}. Send the write without an expected version to create it.`,
        }),
      ],
    });
  }
  if (write.expectedVersion !== undefined && target.expectedVersion !== write.expectedVersion) {
    return answer({
      ok: false,
      diagnostics: [
        requestIssue({
          code: "journal/moved",
          subject: address,
          message: expectedVersionMessage({
            address,
            expected: write.expectedVersion,
            current: target.expectedVersion ?? "",
          }),
        }),
      ],
    });
  }
  const focusChange = changeIn({ journal: focus, isFocus: true, target, text: planned.text });
  const changed: ReadSet = [
    changedJournal(focus, focusChange),
    ...others.map((journal) =>
      changedJournal(journal, changeIn({ journal, isFocus: false, target, text: planned.text })),
    ),
  ];
  const after = await runJournals(runContext, focus.name, changed);
  if (!after.ok) {
    return answer({ ok: false, diagnostics: after.failure });
  }
  const lineIssues = responseLineIssues(after.value);
  const withErrors = hasErrorsIssue({ command, lineIssues, refused: "wrote nothing" });
  if (withErrors !== undefined) {
    return answer({ ok: false, diagnostics: diagnosticsOf(lineIssues, [withErrors]) });
  }
  const [changedFocus] = after.value.parsed;
  const isWritten = (reading: number): boolean =>
    focusChange.isChanged(reading, changedFocus.tables.readings[reading]?.address);
  if (!hasLanded({ tables: changedFocus.tables, landing: planned.landing, isWritten })) {
    return answer({
      ok: false,
      diagnostics: [
        requestIssue({
          code: "journal/entry-not-read",
          subject: address,
          message: entryNotReadMessage({
            address,
            readTwice:
              focus.expansion.readings.filter(({ address: at }, index) =>
                focusChange.isChanged(index, at),
              ).length > 1,
          }),
        }),
      ],
    });
  }
  const start = landedStart({ tables: changedFocus.tables, landing: planned.landing });
  const later =
    start === undefined
      ? undefined
      : laterEntryLineBefore({ tables: changedFocus.tables, before: start });
  if (later !== undefined) {
    return answer({
      ok: false,
      diagnostics: [
        requestIssue({
          code: "journal/unwritable",
          subject: address,
          message: `ledgerlib cannot be sure ledger would read the new entry as written: ${later.named} changes how ledger reads the entries after it, and ledgerlib does not read it. Remove that line or write the entry above it, or make this change with an editor.`,
        }),
      ],
    });
  }
  const stored = await writeToStore({ store: context.store, text: planned.text, target });
  if (stored.kind === "moved") {
    return {
      kind: "moved",
      address,
      journals: await journalsAfterMoved({ store: context.store, journals, target }),
    };
  }
  if (stored.kind === "refused") {
    return answer({ ok: false, diagnostics: [stored.issue] });
  }
  // A store may save other text than it was sent and answer with the version of what it saved, so
  // the check run is kept only when a read gives back the text sent, under the version that read
  // gives. A read that fails keeps nothing, and the next read runs the journals again.
  const back = await context.store.read(address).then(
    (read) => read,
    () => undefined,
  );
  if (back?.text === planned.text) {
    keepWrittenRun(runContext.cache, {
      read: [focus, ...others],
      changed,
      version: back.version,
      decimalMark: runContext.decimalMark,
      ...(runContext.decimalMarkFrom === undefined
        ? {}
        : { decimalMarkFrom: runContext.decimalMarkFrom }),
    });
    // The written part is known at that version, so the next read finds its include lines kept.
    includeLines.linesOf({
      text: back.text,
      identity: { kind: "stored", address, version: back.version },
      canonical: target.canonical,
    });
  }
  const row =
    planned.answerUuid === undefined
      ? undefined
      : transactionRowFor({ tables: changedFocus.tables, uuid: planned.answerUuid });
  return answer({
    ok: true,
    output: planned.output,
    ...answerRows(row),
    diagnostics: lineIssues,
    written: { address, version: stored.version, changed: true },
  });
}

function movedResponse({
  command,
  address,
  journals,
  retried,
}: {
  command: WriteCommand;
  address: string;
  journals: readonly ResponseJournal[];
  retried: boolean;
}): Response {
  const message = retried
    ? `${address} changed again while this write was being made a second time. Send the write again; it reads the journal afresh.`
    : movedVersionMessage({ address, cause: "changed" });
  return stopped({
    command,
    requestIssues: [requestIssue({ code: "journal/moved", subject: address, message })],
    journals,
  });
}

/**
 * The one way every write goes: check the request and the config, read and run the journals, plan the change (a write already in the journal answers as done here), check the expected version, run the journals with the change, refuse it on an error, then write.
 * When the store says the journal moved and the caller named no version, the write is planned again from a fresh read, once.
 */
export function writeJournal({
  context,
  write,
}: {
  context: WriteContext;
  write: WriteRequest;
}): Promise<Response> {
  return context.writes(() => attemptWrite({ context, write }));
}

/**
 * One attempt as one run of the include lines memo, from its first read to its store write, so the
 * parts the next read finds kept are the ones this attempt read, the written part at its new version.
 */
async function attemptOnce({
  context,
  command,
  write,
}: {
  context: WriteContext;
  command: WriteCommand;
  write: WriteRequest;
}): Promise<Committed> {
  const includeLines = context.includeLines.forRun();
  try {
    const plan = await planWrite({ context, write, includeLines });
    if (!plan.ok) {
      return {
        kind: "answer",
        response: stopped({ command, ...plan.failure }),
      };
    }
    return await commitWrite({ context, command, write, plan: plan.value, includeLines });
  } finally {
    includeLines.finish();
  }
}

async function attemptWrite({
  context,
  write,
}: {
  context: WriteContext;
  write: WriteRequest;
}): Promise<Response> {
  const command = writeCommandOf[write.method];
  for (const attempt of [1, 2]) {
    const committed = await attemptOnce({ context, command, write });
    if (committed.kind === "answer") {
      return committed.response;
    }
    if (write.expectedVersion !== undefined || attempt === 2) {
      return movedResponse({
        command,
        address: committed.address,
        journals: committed.journals,
        retried: attempt === 2,
      });
    }
  }
  throw new Error("A write is attempted at most twice");
}
