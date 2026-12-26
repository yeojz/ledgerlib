import { defineService } from "@ledgerlib/core";
import type { CommentView, TransactionView } from "@ledgerlib/core";

/** Whether `uuid` names a transaction: by ledger's identity, a transaction's last uuid tag, so a write lands only on the one transaction ledger reads it from. */
export type UuidLookup =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly transaction: TransactionView }
  | { readonly kind: "several" };

export type TransactionUuids = {
  /** Tells an unknown uuid from one several transactions of this journal hold, so a refused edit can say which. */
  readonly lookup: (uuid: string) => UuidLookup;
  /** The value of a transaction's last uuid tag, in any key casing, as ledger reads it; a transaction with none has no uuid. Answers for a transaction of any journal of the run. */
  readonly uuidOf: (transaction: TransactionView) => string | undefined;
  /** The comment holding that last uuid tag, as the journal writes it, so a rewrite keeps the uuid in a form ledger reads the same way. Answers for a transaction of any journal of the run. */
  readonly identityCommentOf: (transaction: TransactionView) => CommentView | undefined;
};

export const transactionUuidsKey = defineService<TransactionUuids>("transaction-uuids");
