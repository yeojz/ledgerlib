import { defineColumn, definePlugin, journalTablesKey } from "@ledgerlib/core";
import type {
  Amount,
  AnnotateContext,
  AnnotationReader,
  CalendarDate,
  CommodityStyle,
  DecimalMark,
  DirectiveView,
  JournalTables,
  Plugin,
  Span,
} from "@ledgerlib/core";
import { accountTreeKey } from "../accounts/accounts.js";
import { formatAmount } from "../amount/format-amount.js";
import { addAmounts } from "../amount/amount-arithmetic.js";
import { balancedAmountsKey } from "../balancing/balancing.js";
import { commodityStylesKey } from "../commodities/commodities.js";
import { withDefaultStyles } from "../default-styles/default-styles.js";
import { checkReservedAccountSegments } from "./reserved-segment.js";
import { isJournalName } from "./journal-name.js";
import { resolveClaims } from "./journal-pairing.js";
import type { ClaimsInto, PairingOutcome } from "./journal-pairing.js";
import {
  analyseJournal,
  balancesBy,
  declaredAggregate,
  declaredJournals,
  declaredRemote,
  nearestHeldBy,
  nearestTagged,
  postingsUnder,
} from "./journal-analysis.js";
import type {
  JournalAnalysis,
  JournalPostingEntry,
  JournalSources,
  TargetPosting,
} from "./journal-analysis.js";
import { journalReferencesKey } from "./journal-references-service.js";
import {
  journalReferencesOptionRules,
  journalReferencesOptions,
  journalReferencesOptionsKey,
} from "./journal-references-options.js";
import type {
  JournalPair,
  JournalPostingSide,
  JournalReferences,
  JournalReference,
} from "./journal-references-service.js";

/**
 * What the plugin services answer for one posting, written at its row by its own journal: a
 * journal posting, with its reference, or a posting another journal's remote account claims,
 * with none.
 */
type PostingAnswers = {
  readonly side: JournalPostingSide;
  readonly reference: JournalReference | undefined;
  readonly counterpart: JournalPostingSide | undefined;
};

const postingAnswersKey = defineColumn("posting")<PostingAnswers>("journal-references/entry");

type NameVerdict =
  | { readonly kind: "accepted" }
  | { readonly kind: "invalid" }
  | { readonly kind: "wrong-case"; readonly probably: string }
  | { readonly kind: "unknown" }
  | { readonly kind: "self" };

function judgeName(tagged: string, ownName: string, setNames: readonly string[]): NameVerdict {
  if (!isJournalName(tagged)) {
    return { kind: "invalid" };
  }
  if (tagged === ownName) {
    return { kind: "self" };
  }
  if (setNames.includes(tagged)) {
    return { kind: "accepted" };
  }
  const probably = setNames.find((name) => name.toLowerCase() === tagged.toLowerCase());
  if (probably !== undefined) {
    return { kind: "wrong-case", probably };
  }
  return { kind: "unknown" };
}

function checkTag(
  context: AnnotateContext,
  declaration: DirectiveView,
  tagged: string,
  verdict: NameVerdict,
): void {
  switch (verdict.kind) {
    case "invalid":
      context.diagnose(
        "invalid-journal-name",
        declaration,
        `"${tagged}" cannot be a journal name. A journal name is a single account segment: no colon, no two spaces in a row, and it does not start with ( [ * or !.`,
      );
      return;
    case "wrong-case":
      context.diagnose(
        "journal-name-case",
        declaration,
        `There is no journal named "${tagged}", but "${verdict.probably}" is loaded. Did you mean ${verdict.probably}? Journal names are case-sensitive.`,
      );
      return;
    case "unknown":
      context.diagnose(
        "unknown-journal",
        declaration,
        `No journal named "${tagged}" is loaded. Check the name for a typo, or load the journal together with this one.`,
      );
      return;
    case "self":
      context.diagnose(
        "self-reference",
        declaration,
        `This account points at the journal it is declared in ("${tagged}"). Point it at another journal, or remove the journal tag.`,
      );
      return;
    case "accepted":
      return;
  }
}

function lineOf(tables: JournalTables, span: Span): number {
  return tables.source.slice(0, span.start).split("\n").length;
}

/**
 * A remote or aggregated account names an account of a journal of the set, which must have it or
 * something below it.
 */
function checkRemote(
  context: AnnotateContext,
  declaration: DirectiveView,
  journal: string,
  remote: string,
  tag: "remote" | "aggregates",
): void {
  if (context.useIn(journal, accountTreeKey).find(remote) === undefined) {
    context.diagnose(
      "missing-remote-account",
      declaration,
      `Journal "${journal}" has no account "${remote}" or below it. Check the ${tag} tag for a typo, or declare the account there.`,
    );
  }
}

/** Each commodity's styles for an aggregate's warning: this journal's first, then each named journal's. */
function stylesOfAggregate(
  context: AnnotateContext,
  journals: readonly string[],
  commodities: readonly string[],
): ReadonlyMap<string, CommodityStyle> {
  const styles = new Map(context.use(commodityStylesKey));
  for (const journal of journals) {
    for (const [commodity, style] of context.useIn(journal, commodityStylesKey)) {
      if (!styles.has(commodity)) {
        styles.set(commodity, style);
      }
    }
  }
  return withDefaultStyles(
    styles,
    commodities,
    context.use(journalTablesKey).numberFormat.decimalMark,
  );
}

function describeUnbalanced(
  commodity: string,
  aggregated: string,
  parts: readonly {
    readonly journal: string | undefined;
    readonly amount: Amount;
  }[],
  difference: Amount,
  styles: ReadonlyMap<string, CommodityStyle>,
  decimalMark: DecimalMark,
): string {
  // Every part is shown to the places its amounts have, so a small difference is not rounded away.
  const shown = [difference, ...parts.map(({ amount }) => amount)];
  const style = styles.get(commodity);
  const precision = Math.max(style?.precision ?? 0, ...shown.map((amount) => amount.scale));
  const exact = new Map(styles);
  if (style !== undefined) {
    exact.set(commodity, { ...style, precision });
  }
  const format = (amount: Amount) => formatAmount(amount, exact, decimalMark);
  // A decimal comma journal's amounts hold commas, so a comma between the parts would read as one.
  const separator = decimalMark === "," ? "; " : ", ";
  const [own, ...others] = parts;
  const theirs = others.map(
    ({ journal, amount }) => `journal "${journal ?? ""}" ${format(amount)}`,
  );
  const holds = [
    `This account holds ${own === undefined ? "" : format(own.amount)}`,
    ...theirs.slice(0, -1),
  ].join(separator);
  const last = theirs.at(-1);
  return `The ${commodity} balances of this account and of "${aggregated}" in the journals it aggregates do not add up to zero; they are off by ${format(difference)}. ${last === undefined ? holds : `${holds} and ${last}`}. Find the entry recorded on one side only, or correct its amount.`;
}

/** An aggregate of this journal, as its declaration names it. */
type Aggregate = {
  readonly declaration: DirectiveView;
  /** Each journal it names once, in the order of its journal lines. */
  readonly named: readonly string[];
  readonly aggregated: string;
};

/** The aggregate a declaration makes, when it is its account's first declaration and names a journal. */
function aggregateOf(sources: JournalSources, declaration: DirectiveView): Aggregate | undefined {
  const aggregated = declaredAggregate(declaration);
  const journals = declaredJournals(declaration);
  // Both are views of this journal's tables, so equal rows are the same directive.
  const first = sources.tree.find(declaration.argument)?.declaration;
  if (aggregated === undefined || journals.length === 0 || first?.row !== declaration.row) {
    return undefined;
  }
  return { declaration, named: [...new Set(journals)], aggregated };
}

/** The balances every aggregate of one journal reads, by aggregate and by journal and account. */
type AggregateBalances = {
  readonly own: (declaration: DirectiveView) => ReadonlyMap<string, Amount>;
  readonly theirs: (journal: string, account: string) => ReadonlyMap<string, Amount>;
};

const noBalance: ReadonlyMap<string, Amount> = new Map();

/**
 * The balances of this journal's aggregates whose every named journal is loaded, worked out in one
 * walk of this journal, bucketed by the aggregate each posting falls under, and one walk of each
 * named journal, bucketed by the nearest aggregated account a posting falls under: so the check costs the
 * journals' postings once, however many aggregates there are.
 */
function aggregateBalances(context: AnnotateContext, sources: JournalSources): AggregateBalances {
  const setNames = [...context.journalNames];
  const accepted = (journal: string) =>
    judgeName(journal, context.journalName, setNames).kind === "accepted";
  const aggregates: Aggregate[] = [];
  for (const declaration of sources.tables.directives("account")) {
    const aggregate = aggregateOf(sources, declaration);
    if (aggregate !== undefined) {
      aggregates.push(aggregate);
    }
  }
  // Only these check a total; a journal that is not loaded is never walked.
  const answering = aggregates.filter(({ named }) => named.every(accepted));
  const rows = new Set(answering.map(({ declaration }) => declaration.row));
  const own =
    rows.size === 0
      ? new Map<number, ReadonlyMap<string, Amount>>()
      : balancesBy(sources, (accountName) => {
          const row = nearestTagged(sources.tree.find(accountName))?.declaration?.row;
          return row !== undefined && rows.has(row) ? [row] : [];
        });
  // A member's posting counts for the nearest account any aggregate naming its journal holds, as
  // the household's counts for the nearest aggregate, whether or not that aggregate checks a total.
  const accountsOf = new Map<string, Set<string>>();
  for (const { named, aggregated } of aggregates) {
    for (const journal of named.filter(accepted)) {
      let accounts = accountsOf.get(journal);
      if (accounts === undefined) {
        accounts = new Set();
        accountsOf.set(journal, accounts);
      }
      accounts.add(aggregated);
    }
  }
  const walked = new Set(answering.flatMap(({ named }) => named));
  const theirs = new Map(
    [...accountsOf]
      .filter(([journal]) => walked.has(journal))
      .map(([journal, accounts]) => [
        journal,
        balancesBy(sourcesOf(context, journal), nearestHeldBy(accounts)),
      ]),
  );
  return {
    own: (declaration) => own.get(declaration.row) ?? noBalance,
    theirs: (journal, account) => theirs.get(journal)?.get(account) ?? noBalance,
  };
}

/**
 * An aggregate's balance and the balance of the aggregated account in every journal it names must
 * add up to zero for each commodity, at the end of the run; when a named journal cannot answer,
 * its tag is reported and no total is checked, so the journal balances alone.
 */
function checkAggregate(
  context: AnnotateContext,
  aggregate: Aggregate,
  balances: () => AggregateBalances,
): void {
  const { declaration, named, aggregated } = aggregate;
  const setNames = [...context.journalNames];
  let answering = true;
  for (const journal of named) {
    const verdict = judgeName(journal, context.journalName, setNames);
    checkTag(context, declaration, journal, verdict);
    if (verdict.kind === "accepted") {
      checkRemote(context, declaration, journal, aggregated, "aggregates");
    } else {
      answering = false;
    }
  }
  if (!answering) {
    return;
  }
  const { own, theirs } = balances();
  const parts = [
    { journal: undefined, balance: own(declaration) },
    ...named.map((journal) => ({ journal, balance: theirs(journal, aggregated) })),
  ];
  const commodities = [...new Set(parts.flatMap(({ balance }) => [...balance.keys()]))].toSorted();
  const styles = stylesOfAggregate(context, named, commodities);
  for (const commodity of commodities) {
    const zero: Amount = { quantity: 0n, scale: 0, commodity };
    const amounts = parts.map(({ journal, balance }) => ({
      journal,
      amount: balance.get(commodity) ?? zero,
    }));
    const difference = amounts.reduce((sum, { amount }) => addAmounts(sum, amount), zero);
    if (difference.quantity !== 0n) {
      context.diagnose(
        "aggregate-unbalanced",
        declaration,
        describeUnbalanced(
          commodity,
          aggregated,
          amounts,
          difference,
          styles,
          context.use(journalTablesKey).numberFormat.decimalMark,
        ),
      );
    }
  }
}

/** The tags of the plugin a declaration carries, named for a message: "journal tag has", "journal and remote tags have". */
function tagsHave(...tags: readonly (readonly [string, string | undefined])[]): string {
  const names = tags.flatMap(([name, value]) => (value === undefined ? [] : [name]));
  const listed =
    names.length < 2
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  return names.length < 2 ? `${listed} tag here has` : `${listed} tags here have`;
}

function checkDeclaredTags(context: AnnotateContext, sources: JournalSources): void {
  const setNames = [...context.journalNames];
  // Worked out on the first aggregate that needs them, for every aggregate of the journal at once.
  let balances: AggregateBalances | undefined;
  const balancesOnce = () => (balances ??= aggregateBalances(context, sources));
  for (const declaration of sources.tables.directives("account")) {
    const journals = declaredJournals(declaration);
    const [tagged] = journals;
    const remote = declaredRemote(declaration);
    const aggregated = declaredAggregate(declaration);
    const first = sources.tree.find(declaration.argument)?.declaration;
    if (
      (tagged === undefined && remote === undefined && aggregated === undefined) ||
      first === undefined
    ) {
      continue;
    }
    // Both are views of this journal's tables, so equal rows are the same directive.
    if (first.row !== declaration.row) {
      // Only the first declaration of an account gives a reference, so a later tag does nothing.
      context.diagnose(
        "shadowed-journal-tag",
        declaration,
        `The ${tagsHave(["journal", tagged], ["remote", remote], ["aggregates", aggregated])} no effect because the account was already declared on line ${lineOf(sources.tables, first)}. Move ${tagged !== undefined && (remote !== undefined || aggregated !== undefined) ? "them" : "the tag"} to that declaration.`,
      );
    } else if (tagged === undefined) {
      context.diagnose(
        "remote-without-journal",
        declaration,
        aggregated === undefined
          ? `The remote tag here does nothing, because this account has no journal tag. Add a "; journal: <name>" line naming the other journal, or remove the remote tag.`
          : `The aggregates tag here does nothing, because this account has no journal tag. Add a "; journal: <name>" line for each journal it aggregates, or remove the aggregates tag.`,
      );
    } else if (aggregated !== undefined) {
      if (remote !== undefined) {
        context.diagnose(
          "remote-on-aggregate",
          declaration,
          "The remote tag here has no effect, because this account aggregates the journals its journal tags name, and an aggregate's postings are not paired. Remove the remote tag.",
        );
      }
      const aggregate = aggregateOf(sources, declaration);
      if (aggregate !== undefined) {
        checkAggregate(context, aggregate, balancesOnce);
      }
    } else {
      if (journals.length > 1) {
        context.diagnose(
          "repeated-journal-tag",
          declaration,
          `This account has ${journals.length} journal tags, and only the first, "${tagged}", counts. Remove the others, or add an "; aggregates: <account>" line naming the account each of these journals keeps.`,
        );
      }
      const verdict = judgeName(tagged, context.journalName, setNames);
      checkTag(context, declaration, tagged, verdict);
      if (verdict.kind === "accepted" && remote !== undefined) {
        checkRemote(context, declaration, tagged, remote, "remote");
      }
    }
  }
}

// Both names must be valid so that either journal reaches the same answer about the pair.
function isPairable(context: AnnotateContext, entry: JournalPostingEntry): boolean {
  const target = entry.reference.journal;
  return (
    target !== context.journalName &&
    context.journalNames.has(target) &&
    isJournalName(target) &&
    isJournalName(context.journalName)
  );
}

function formatDate(date: CalendarDate): string {
  const month = String(date.month).padStart(2, "0");
  const day = String(date.day).padStart(2, "0");
  return `${date.year}-${month}-${day}`;
}

function lineOfPosting(posting: TargetPosting): number {
  return lineOf(posting.side.posting.tables, posting.side.posting);
}

function describeIssue(entry: JournalPostingEntry, outcome: PairingOutcome): string {
  const target = entry.reference.journal;
  if (outcome.kind === "claimed-twice") {
    return `This posting and a posting in journal "${outcome.other.side.journal}" on line ${lineOfPosting(outcome.other)} both fit the same posting in journal "${target}" on line ${lineOfPosting(outcome.claimed)}, so neither is paired. Give each pair its own "link" tag.`;
  }
  if (outcome.kind === "remote-mismatch") {
    const { counterpart } = outcome;
    const where = `The posting in journal "${target}" on ${formatDate(counterpart.side.transaction.date)} that fits this one`;
    return outcome.whose === "ours"
      ? `${where} is to "${counterpart.side.posting.account}", which is not under this reference's remote account "${entry.reference.remote ?? ""}". Change the remote tag, or the account of that posting.`
      : `${where} names the remote account "${counterpart.reference?.remote ?? ""}", which this posting's account "${entry.side.posting.account}" is not under. Change that remote tag, or this posting's account.`;
  }
  if (outcome.kind === "ambiguous") {
    const found = outcome.contested
      ? `The one posting in journal "${target}" that fits this one also fits other postings of this journal`
      : `${outcome.candidates} postings in journal "${target}" fit this one`;
    return `${found}, so they cannot be told apart. Put the same "link" tag on this posting and on its counterpart, for example "; link: top-up-first".`;
  }
  if (entry.link !== undefined) {
    return `No posting in journal "${target}" has the link "${entry.link}" with the opposite amount. Check that the counterpart carries the same link tag.`;
  }
  return `No posting in journal "${target}" on ${formatDate(entry.side.transaction.date)} has the opposite amount. Check the date and amount on the counterpart, or give both postings the same "link" tag.`;
}

type Resolution = PairingOutcome | { readonly kind: "unpairable" };

function sourcesOf(context: AnnotateContext, journalName: string): JournalSources {
  const tables = context.useIn(journalName, journalTablesKey);
  return {
    name: journalName,
    tables,
    tree: context.useIn(journalName, accountTreeKey),
    balanced: context.useIn(journalName, balancedAmountsKey),
  };
}

/**
 * What every journal of one run reads alike, worked out once for the run rather than once a
 * journal: each journal's analysis, the journal postings that name each journal, and the pairings
 * into each journal with the postings its remote accounts pick. Each journal's annotate hook reads
 * it, so a set of many journals costs its postings once, not once for every journal.
 */
type SetWork = {
  readonly analysisOf: (context: AnnotateContext, journalName: string) => JournalAnalysis;
  /** The pairings into a journal, and its postings under the remote accounts that name it. */
  readonly claimsOf: (
    context: AnnotateContext,
    journalName: string,
  ) => { readonly claims: ClaimsInto; readonly claimed: readonly TargetPosting[] };
};

function createSetWork(): SetWork {
  const analyses = new Map<string, JournalAnalysis>();
  const claims = new Map<
    string,
    { readonly claims: ClaimsInto; readonly claimed: readonly TargetPosting[] }
  >();
  let naming: ReadonlyMap<string, readonly JournalPostingEntry[]> | undefined;
  const analysisOf = (context: AnnotateContext, journalName: string): JournalAnalysis => {
    let analysis = analyses.get(journalName);
    if (analysis === undefined) {
      analysis = analyseJournal(sourcesOf(context, journalName));
      analyses.set(journalName, analysis);
    }
    return analysis;
  };
  // The journal postings of the set that may pair into each journal, found in one pass over the set.
  const namingOf = (
    context: AnnotateContext,
  ): ReadonlyMap<string, readonly JournalPostingEntry[]> => {
    if (naming === undefined) {
      const found = new Map<string, JournalPostingEntry[]>();
      for (const journal of context.journalNames) {
        if (!isJournalName(journal)) {
          continue;
        }
        for (const entry of analysisOf(context, journal).entries) {
          const target = entry.reference.journal;
          if (target !== journal && context.journalNames.has(target) && isJournalName(target)) {
            const bucket = found.get(target);
            if (bucket === undefined) {
              found.set(target, [entry]);
            } else {
              bucket.push(entry);
            }
          }
        }
      }
      naming = found;
    }
    return naming;
  };
  return {
    analysisOf,
    claimsOf: (context, target) => {
      let found = claims.get(target);
      if (found === undefined) {
        const claimants = namingOf(context).get(target) ?? [];
        const remotes = [
          ...new Set(claimants.flatMap((claimant) => claimant.reference.remote ?? [])),
        ];
        // A journal no remote account names has no posting to scan for.
        const claimed =
          remotes.length === 0 ? [] : postingsUnder(sourcesOf(context, target), remotes);
        const targets = new Map<number, TargetPosting>();
        for (const entry of analysisOf(context, target).entries) {
          targets.set(entry.side.posting.row, entry);
        }
        for (const posting of claimed) {
          if (!targets.has(posting.side.posting.row)) {
            targets.set(posting.side.posting.row, posting);
          }
        }
        found = { claims: resolveClaims(claimants, [...targets.values()]), claimed };
        claims.set(target, found);
      }
      return found;
    },
  };
}

/**
 * The run's shared work, keyed by a plugin service of the set's first journal: a service is
 * provided anew for every run, so two runs never share it, and every journal of one run reads
 * the same object.
 */
const setWorks = new WeakMap<object, SetWork>();

function setWorkOf(context: AnnotateContext): SetWork {
  const [first = context.journalName] = context.journalNames;
  const runKey = context.useIn(first, balancedAmountsKey);
  let work = setWorks.get(runKey);
  if (work === undefined) {
    work = createSetWork();
    setWorks.set(runKey, work);
  }
  return work;
}

/** Each entry's resolution, by its position in `analysis.entries`; undefined when it is not pairable. */
function resolveAll(
  context: AnnotateContext,
  analysis: JournalAnalysis,
  work: SetWork,
): readonly (Resolution | undefined)[] {
  return analysis.entries.map((entry) => {
    if (!isPairable(context, entry)) {
      return undefined;
    }
    if (entry.amount === undefined) {
      return { kind: "unpairable" };
    }
    const outcome = work.claimsOf(context, entry.reference.journal).claims.outcomeOf(entry);
    if (outcome === undefined) {
      throw new Error(
        `No resolution for the journal posting at row ${String(entry.side.posting.row)}`,
      );
    }
    return outcome;
  });
}

function reportIssue(
  context: AnnotateContext,
  entry: JournalPostingEntry,
  resolution: Resolution,
  unpairedAllowed: boolean,
): void {
  const posting = entry.side.posting;
  if (resolution.kind === "unpairable") {
    context.diagnose(
      "unpairable-journal-posting",
      posting,
      `This journal posting has ${entry.amountCount} amounts, so it cannot be paired with a posting in journal "${entry.reference.journal}". Give it one amount.`,
    );
  } else if (resolution.kind === "ambiguous") {
    context.diagnose("ambiguous-journal-posting", posting, describeIssue(entry, resolution));
  } else if (resolution.kind === "unpaired" && !unpairedAllowed) {
    context.diagnose("unpaired-journal-posting", posting, describeIssue(entry, resolution));
  } else if (resolution.kind === "claimed-twice") {
    context.diagnose("claimed-twice", posting, describeIssue(entry, resolution));
  } else if (resolution.kind === "remote-mismatch") {
    context.diagnose("remote-mismatch", posting, describeIssue(entry, resolution));
  }
}

/**
 * Writes the answers of each journal posting, and of each posting another journal's remote account
 * pairs with, at its row, which is a row of this journal's tables; the pairs are in journal order.
 */
function writeAnswers(
  context: AnnotateContext,
  analysis: JournalAnalysis,
  resolutions: readonly (Resolution | undefined)[],
  claims: ClaimsInto,
  claimed: readonly TargetPosting[],
): readonly JournalPair[] {
  const pairs: JournalPair[] = [];
  const entryRows = new Set<number>();
  for (const [position, entry] of analysis.entries.entries()) {
    entryRows.add(entry.side.posting.row);
    const resolution = resolutions[position];
    const counterpart = resolution?.kind === "paired" ? resolution.remote.side : undefined;
    if (counterpart !== undefined) {
      pairs.push({
        local: entry.side,
        remote: counterpart,
        remoteAccount: counterpart.posting.account,
        remoteJournal: undefined,
      });
    }
    context.annotate(entry.side.posting, postingAnswersKey, {
      side: entry.side,
      reference: entry.reference,
      counterpart,
    });
  }
  for (const posting of claimed) {
    const claimant = claims.pairedWith(posting.side.posting.row);
    if (claimant === undefined || entryRows.has(posting.side.posting.row)) {
      continue;
    }
    pairs.push({
      local: posting.side,
      remote: claimant.side,
      remoteAccount: `${claimant.side.journal}:${claimant.side.posting.account}`,
      remoteJournal: claimant.side.journal,
    });
    context.annotate(posting.side.posting, postingAnswersKey, {
      side: posting.side,
      reference: undefined,
      counterpart: claimant.side,
    });
  }
  return pairs.toSorted((left, right) => left.local.posting.row - right.local.posting.row);
}

/**
 * The plugin service of one journal. The annotation store finds a view's row in the
 * posting's own journal, so rows of two journals never meet; a posting of another journal
 * reads that journal's answers, which this journal's plugin service does not give.
 */
function createJournalReferences(
  reader: AnnotationReader,
  tables: JournalTables,
  pairs: readonly JournalPair[],
): JournalReferences {
  const answersOf = (posting: Parameters<JournalReferences["referenceOf"]>[0]) => {
    const answers = reader.annotation(posting, postingAnswersKey);
    return answers?.side.posting.tables === tables ? answers : undefined;
  };
  return {
    referenceOf: (posting) => answersOf(posting)?.reference,
    counterpartOf: (posting) => answersOf(posting)?.counterpart,
    pairs,
  };
}

export const journalReferencesPlugin: Plugin = definePlugin({
  name: "journal-references",
  requires: ["accounts", "balancing"],
  options: journalReferencesOptions,
  rules: {
    ...journalReferencesOptionRules,
    "invalid-journal-name": {
      description: "A journal tag on an account declaration is not a valid journal name.",
      severity: "warning",
    },
    "journal-name-case": {
      description: "A journal tag differs only in case from the name of a loaded journal.",
      severity: "warning",
    },
    "unknown-journal": {
      description: "A journal tag has a valid journal name that is not in the journal set.",
      severity: "warning",
    },
    "self-reference": {
      description: "A journal tag names the journal it is declared in.",
      severity: "warning",
    },
    "shadowed-journal-tag": {
      description:
        "A journal, remote or aggregates tag sits on a repeated account declaration, which the first declaration shadows.",
      severity: "warning",
    },
    "remote-without-journal": {
      description: "A remote or aggregates tag sits on an account declaration with no journal tag.",
      severity: "warning",
    },
    "missing-remote-account": {
      description:
        "The journal a reference or an aggregate names is loaded and has no account under its remote or aggregated account.",
      severity: "warning",
    },
    "aggregate-unbalanced": {
      description:
        "An aggregate and the aggregated account in every journal it names do not add up to zero in a commodity.",
      severity: "warning",
    },
    "remote-on-aggregate": {
      description:
        "A remote tag sits on an aggregate, whose postings are not paired, so it has no effect.",
      severity: "warning",
    },
    "repeated-journal-tag": {
      description:
        "An account declaration that is not an aggregate has more than one journal tag, and only the first counts.",
      severity: "warning",
    },
    "claimed-twice": {
      description:
        "A journal posting fits the same posting of the other journal as a journal posting of a third journal.",
      severity: "warning",
    },
    "remote-mismatch": {
      description:
        "A journal posting's counterpart points back, but one side is not under the other side's remote account.",
      severity: "warning",
    },
    "unpairable-journal-posting": {
      description:
        "A journal posting does not have exactly one amount, so it cannot be paired with the other journal.",
      severity: "warning",
    },
    "ambiguous-journal-posting": {
      description:
        "A journal posting fits several postings in the other journal, or shares its counterpart with another.",
      severity: "warning",
    },
    "unpaired-journal-posting": {
      description: "A journal posting has no counterpart in the other journal, which is loaded.",
      severity: "warning",
    },
    "reserved-account-segment": {
      description:
        "An account name has a segment of @, which ledgerlib reserves for showing resolved journal postings.",
      severity: "warning",
    },
  },
  annotate: (context) => {
    const sources = sourcesOf(context, context.journalName);
    const work = setWorkOf(context);
    const analysis = work.analysisOf(context, context.journalName);
    checkDeclaredTags(context, sources);
    checkReservedAccountSegments(context);
    const resolutions = resolveAll(context, analysis, work);
    // The config may allow this journal's unpaired journal postings for the run.
    const unpairedAllowed = context
      .use(journalReferencesOptionsKey)
      .allowUnpaired.includes(context.journalName);
    for (const [position, entry] of analysis.entries.entries()) {
      const resolution = resolutions[position];
      if (resolution !== undefined) {
        reportIssue(context, entry, resolution, unpairedAllowed);
      }
    }
    const { claims, claimed } = work.claimsOf(context, context.journalName);
    const pairs = writeAnswers(context, analysis, resolutions, claims, claimed);
    context.provide(journalReferencesKey, createJournalReferences(context, sources.tables, pairs));
  },
});
