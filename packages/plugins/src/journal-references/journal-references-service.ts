import { defineService } from "@ledgerlib/core";
import type { DirectiveView, PostingView, ServiceKey, TransactionView } from "@ledgerlib/core";

/** The declaration that makes an account, and its sub-accounts, stand for another journal. */
export type JournalReference = {
  /** Full name of the declared account; a posting to a sub-account inherits it. */
  readonly account: string;
  /** The journal named by the declaration's `journal` tag, exactly as written. */
  readonly journal: string;
  /**
   * The account of that journal named by the declaration's `remote` tag, exactly as written, or
   * undefined when it has none. A posting under the reference pairs only with a
   * posting to that account or below it, which need not point back.
   */
  readonly remote: string | undefined;
  /** The account's first `account` directive in its journal, which carries the tag. */
  readonly declaration: DirectiveView;
};

/** A posting and its transaction, as views of the journal named by `journal`. */
export type JournalPostingSide = {
  readonly journal: string;
  readonly transaction: TransactionView;
  readonly posting: PostingView;
};

/** Two journal postings, one in each journal, found to record the same movement. */
export type JournalPair = {
  readonly local: JournalPostingSide;
  readonly remote: JournalPostingSide;
  /**
   * The remote account as a report shows it behind the `@` marker: the other posting's
   * account, after the other journal's name when the local posting has no reference of its own to
   * name that journal, as a posting another journal's remote account pairs with has none, so two
   * journals' postings to accounts of one name stay apart.
   */
  readonly remoteAccount: string;
  /** The other journal's name when `remoteAccount` starts with it, so a shortened name keeps it; otherwise undefined. */
  readonly remoteJournal: string | undefined;
};

/** Provided once per journal of the set; `local` is always the journal the plugin service belongs to. */
export type JournalReferences = {
  /** The posting's reference, or undefined when it has none, as a posting another journal's remote account claims has none, or is a posting of another journal. */
  readonly referenceOf: (posting: PostingView) => JournalReference | undefined;
  /** The paired posting in the other journal, or undefined when it is unpaired, that journal is not loaded, or the posting is of another journal. */
  readonly counterpartOf: (posting: PostingView) => JournalPostingSide | undefined;
  /** In the order the local postings appear in the journal. */
  readonly pairs: readonly JournalPair[];
};

export const journalReferencesKey: ServiceKey<JournalReferences> =
  defineService("journal-references");
