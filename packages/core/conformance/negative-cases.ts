export type NegativeCase = {
  /** Path relative to the repository root. */
  readonly fixture: string;
  /** A substring of the stderr ledger prints, so a rejection for another reason still fails. */
  readonly expectedMessage: string;
};

/**
 * Fixtures the ledger binary rejects on purpose. Every other `.journal` fixture
 * must be accepted by ledger, so a rejection there is a bug in the syntax
 * ledgerlib accepts, not in the fixture. Fixtures in the invalid folder that are not
 * listed are forms ledger accepts and ledgerlib refuses on purpose, such as a total
 * lot price written `{{price}}`.
 */
export const negativeCases: readonly NegativeCase[] = [
  {
    fixture: "packages/core/fixtures/invalid/bad-date.journal",
    expectedMessage: "Invalid date: 2024-13-45",
  },
  {
    fixture: "packages/core/fixtures/invalid/decimal-comma-comma-group.journal",
    expectedMessage: "Incorrect use of thousand-mark period",
  },
  {
    fixture: "packages/core/fixtures/invalid/decimal-comma-full-stop-amount.journal",
    expectedMessage: "Incorrect use of thousand-mark period",
  },
  {
    fixture:
      "packages/plugins/conformance/fixtures/commodities/decimal-comma-full-stop-format.journal",
    expectedMessage: "Incorrect use of thousand-mark period",
  },
  {
    fixture: "packages/core/fixtures/invalid/one-bad-between-good.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/byte-order-mark-one-word.journal",
    expectedMessage: "requires an argument",
  },
  {
    fixture: "packages/core/fixtures/invalid/orphan-indented-line.journal",
    expectedMessage: "Unexpected whitespace at beginning of line",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-missing-price.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-missing-commodity.journal",
    expectedMessage: "Pricing entry failed to parse",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-bare-keyword.journal",
    expectedMessage: "Directive 'P' requires an argument",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-bad-date.journal",
    expectedMessage: "Day of month is not valid for year",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-time-without-seconds.journal",
    expectedMessage: "Invalid date/time",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-hour-out-of-range.journal",
    expectedMessage: "Invalid date/time",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-expression.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-indented-comment.journal",
    expectedMessage: "Unexpected whitespace at beginning of line",
  },
  {
    fixture: "packages/core/fixtures/invalid/price-word-after-p.journal",
    expectedMessage: "Invalid date/time: foo 2024-01-15",
  },
  {
    fixture: "packages/core/fixtures/invalid/cost-fixated-missing-price.journal",
    expectedMessage: "Posting is missing a cost amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/cost-missing-price.journal",
    expectedMessage: "Expected a cost amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/cost-missing-total.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/cost-negative-total.journal",
    expectedMessage: "A posting's cost may not be negative",
  },
  {
    fixture: "packages/core/fixtures/invalid/cost-twice.journal",
    expectedMessage: "Unexpected char '@'",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-date-invalid.journal",
    expectedMessage: "Invalid date: 2024-13-45",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-note-unclosed.journal",
    expectedMessage: "Commodity tag lacks closing parenthesis",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-price-empty.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-price-fixated-empty.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-price-twice.journal",
    expectedMessage: "Commodity specifies more than one price",
  },
  {
    fixture: "packages/core/fixtures/invalid/lot-price-unclosed.journal",
    expectedMessage: "Commodity lot price lacks closing brace",
  },
  {
    fixture: "packages/core/fixtures/invalid/option-line.journal",
    expectedMessage: "Illegal option",
  },
  {
    fixture: "packages/core/fixtures/invalid/recovery-adjacent-entries.journal",
    expectedMessage: "No quantity specified for amount",
  },
  {
    fixture: "packages/core/fixtures/invalid/recovery-several-entries.journal",
    expectedMessage: "Unexpected whitespace at beginning of line",
  },
  {
    fixture: "packages/core/fixtures/invalid/recovery-two-errors-in-one-entry.journal",
    expectedMessage: "Incorrect use of thousand-mark comma",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/error-in-part/main.journal",
    expectedMessage: "Transaction does not balance",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/error-in-part/parts/a.journal",
    expectedMessage: "Transaction does not balance",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/error-in-part/parts/sub/b.journal",
    expectedMessage: "Transaction does not balance",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/folder/main.journal",
    expectedMessage: "File to include was not found",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/missing/main.journal",
    expectedMessage: "File to include was not found",
  },
  {
    fixture: "packages/orchestrator/conformance/fixtures/include/wildcard-nothing/main.journal",
    expectedMessage: "File to include was not found",
  },
  {
    fixture: "docs/site/guide/getting-started/unbalanced.journal",
    expectedMessage: "Transaction does not balance",
  },
  {
    fixture: "docs/site/use-cases/mortgage/repayment.journal",
    expectedMessage: "Transaction does not balance",
  },
  {
    fixture: "docs/site/use-cases/shared-expenses/uneven.journal",
    expectedMessage: "Transaction does not balance",
  },
];
