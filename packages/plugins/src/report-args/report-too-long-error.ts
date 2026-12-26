/**
 * A report that would be too large to build within the memory one answer is allowed; its message
 * says how large and how to ask for less. The orchestrator answers it as `request/answer-too-long`.
 */
export class ReportTooLongError extends Error {}
