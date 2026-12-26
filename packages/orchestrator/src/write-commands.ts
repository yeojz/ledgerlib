import type { WriteCommand, WriteMethod } from "./types.js";

/** The response names a write by the tool an agent called, so each orchestrator method has its snake_case command. */
export const writeCommandOf = {
  appendTransaction: "append_transaction",
  replaceTransaction: "replace_transaction",
  declareAccount: "declare_account",
  declareCommodity: "declare_commodity",
  assignUuids: "assign_uuids",
} as const satisfies Readonly<Record<WriteMethod, WriteCommand>>;
