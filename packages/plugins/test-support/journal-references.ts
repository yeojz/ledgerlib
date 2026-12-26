import { defineColumn, definePlugin, journalTablesKey, parse } from "@ledgerlib/core";
import type { DirectiveView, Plugin, PostingView } from "@ledgerlib/core";
import { journalReferencesKey } from "../src/journal-references/journal-references-service.js";
import type {
  JournalPair,
  JournalPostingSide,
  JournalReference,
} from "../src/journal-references/journal-references-service.js";

const remoteJournalName = "household";
const declaredAccount = "Assets:Shared:Household";
const linkKey = "link";

function declarationOf(account: string): DirectiveView {
  const [declaration] = parse(`account ${account}\n`).tables.directives("account");
  if (declaration === undefined) {
    throw new Error("the declaration under test is a directive");
  }
  return declaration;
}

const reference: JournalReference = {
  account: declaredAccount,
  journal: remoteJournalName,
  remote: undefined,
  declaration: declarationOf(declaredAccount),
};

// A counterpart is a posting of another journal, so it is a view of a journal of its own.
function remoteSideOf(account: string): JournalPostingSide {
  const [transaction] = parse(`2026-01-01 Remote\n    ${account}  1 SGD\n    Equity:Other\n`).tables
    .transactions;
  const [posting] = transaction?.postings ?? [];
  if (transaction === undefined || posting === undefined) {
    throw new Error("the remote posting under test is a posting");
  }
  return { journal: remoteJournalName, transaction, posting };
}

function linkOf(posting: PostingView): string | undefined {
  return posting.metadata.find((item) => item.key === linkKey)?.value;
}

function isDeclared(account: string): boolean {
  return account === declaredAccount || account.startsWith(`${declaredAccount}:`);
}

const counterpartKey = defineColumn("posting")<JournalPostingSide>(
  "journal-references-test/counterpart",
);

/**
 * Stands in for the multi-journal plugin. A posting carrying a `link` metadata value that
 * `remoteAccounts` maps gets a counterpart in a journal called "household" that posts to the
 * mapped remote account; the account `Assets:Shared:Household` is declared as a reference to
 * that journal, as are its sub-accounts. Counterparts are kept in a column, so any view of a
 * posting finds its counterpart, and listed as pairs, which the reports read.
 */
export function journalReferencesTestPlugin(remoteAccounts: ReadonlyMap<string, string>): Plugin {
  return definePlugin({
    name: "journal-references",
    annotate: (context) => {
      const sides = new Map<string, JournalPostingSide>();
      const pairs: JournalPair[] = [];
      for (const transaction of context.use(journalTablesKey).transactions) {
        for (const posting of transaction.postings) {
          const link = linkOf(posting);
          const remote = link === undefined ? undefined : remoteAccounts.get(link);
          if (remote !== undefined) {
            let side = sides.get(remote);
            if (side === undefined) {
              side = remoteSideOf(remote);
              sides.set(remote, side);
            }
            context.annotate(posting, counterpartKey, side);
            pairs.push({
              local: { journal: context.journalName, transaction, posting },
              remote: side,
              remoteAccount: remote,
              remoteJournal: undefined,
            });
          }
        }
      }
      context.provide(journalReferencesKey, {
        referenceOf: (posting) => (isDeclared(posting.account) ? reference : undefined),
        counterpartOf: (posting) => context.annotation(posting, counterpartKey),
        pairs,
      });
    },
  });
}

/** The plugin for a journal in which nothing is resolved. */
export const unresolvedJournalReferencesPlugin: Plugin = journalReferencesTestPlugin(new Map());
