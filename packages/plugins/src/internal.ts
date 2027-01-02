// What the orchestrator and the command-line tool share with the plugins and users should not rely
// on: it may change in any release. The public entry is index.ts.
export { createAccountMatcher, createPayeeMatcher } from "./account-pattern/account-pattern.js";
export { amountGapOf, lineIndentOf } from "./format/format-journal.js";
export { defaultFormatStyle } from "./format/format-style.js";
export { isJournalName } from "./journal-references/journal-name.js";
export {
  joinPatternWords,
  splitPayeePatterns,
  type SplitPatterns,
} from "./report-args/payee-patterns.js";
export { splitFilterArgs, type ReportFilters } from "./report-args/filter-args.js";
export { lineEndingOf } from "./source-text/line-ending.js";
export { tagsOfComment } from "./tags/tags.js";
export type { TaggedComment } from "./tags/tags-of-comment.js";
export { hasControlCharacter, isBlankTagText, isTagKey } from "./tags/writable-tag-text.js";
export {
  isReservedTagKey,
  readClientUuid,
  transactionRowOf,
  type ClientUuidRead,
} from "./uuid/transaction-rows.js";
export { isUuidTag } from "./uuid/uuid.js";
export { splitValuationArgs } from "./valuation/valuation.js";
