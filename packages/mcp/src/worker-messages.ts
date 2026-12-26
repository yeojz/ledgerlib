import { writeCommandOf } from "@ledgerlib/orchestrator/internal";
import type {
  AppendTransactionRequest,
  BalanceRequest,
  Command,
  DeclareAccountRequest,
  DeclareCommodityRequest,
  Response,
  InstrumentsRequest,
  JournalSetRequest,
  LotsRequest,
  PrintRequest,
  RegisterRequest,
  BudgetRequest,
  ReplaceTransactionRequest,
} from "@ledgerlib/orchestrator";
import type { ConfigRequestIssue } from "@ledgerlib/orchestrator/internal";

/** Each orchestrator method paired with the request it takes and the answer it gives, so a message cannot carry one method's request with another's name. */
type OrchestratorExchanges = {
  readonly validate: { readonly request: JournalSetRequest; readonly answer: Response };
  readonly balance: { readonly request: BalanceRequest; readonly answer: Response };
  readonly register: { readonly request: RegisterRequest; readonly answer: Response };
  readonly budget: { readonly request: BudgetRequest; readonly answer: Response };
  readonly lots: { readonly request: LotsRequest; readonly answer: Response };
  readonly instruments: { readonly request: InstrumentsRequest; readonly answer: Response };
  readonly transactions: { readonly request: JournalSetRequest; readonly answer: Response };
  readonly print: { readonly request: PrintRequest; readonly answer: Response };
  readonly rules: { readonly request: null; readonly answer: Response };
  readonly plugins: { readonly request: null; readonly answer: Response };
  readonly journalAddresses: { readonly request: null; readonly answer: Response };
  readonly appendTransaction: {
    readonly request: AppendTransactionRequest;
    readonly answer: Response;
  };
  readonly replaceTransaction: {
    readonly request: ReplaceTransactionRequest;
    readonly answer: Response;
  };
  readonly declareAccount: { readonly request: DeclareAccountRequest; readonly answer: Response };
  readonly declareCommodity: {
    readonly request: DeclareCommodityRequest;
    readonly answer: Response;
  };
  readonly assignUuids: { readonly request: JournalSetRequest; readonly answer: Response };
};

export type OrchestratorMethod = keyof OrchestratorExchanges;

/** The command each method's response names. */
export const commandOf = {
  validate: "validate",
  balance: "balance",
  register: "register",
  budget: "budget",
  lots: "lots",
  instruments: "instruments",
  transactions: "transactions",
  print: "print",
  rules: "rules",
  plugins: "plugins",
  journalAddresses: "journal_addresses",
  ...writeCommandOf,
} as const satisfies Readonly<Record<OrchestratorMethod, Command>>;

export type OrchestratorAnswer = OrchestratorExchanges[OrchestratorMethod]["answer"];

export type OrchestratorCall = {
  readonly [Method in OrchestratorMethod]: {
    readonly method: Method;
    readonly request: OrchestratorExchanges[Method]["request"];
  };
}[OrchestratorMethod];

/** Plain data in both directions, so the same shapes cross a worker thread boundary unchanged. */
export type OrchestratorCallMessage = OrchestratorCall & { readonly id: number };

/** `error` answers one call whose orchestrator method rejected, without ending the worker. */
export type OrchestratorAnswerMessage =
  | { readonly id: number; readonly answer: OrchestratorAnswer }
  | { readonly id: number; readonly error: string };

export type WorkerStartMessage =
  | { readonly kind: "ready" }
  | {
      readonly kind: "failed";
      readonly path: string;
      readonly issues: readonly ConfigRequestIssue[];
    };

export type WorkerData = {
  readonly folder: string;
  readonly configPath: string | null;
  readonly extensions: readonly string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isOrchestratorAnswerMessage(
  message: unknown,
): message is OrchestratorAnswerMessage {
  return (
    isRecord(message) &&
    typeof message["id"] === "number" &&
    ("answer" in message || typeof message["error"] === "string")
  );
}

export function isWorkerStartMessage(message: unknown): message is WorkerStartMessage {
  return isRecord(message) && (message["kind"] === "ready" || message["kind"] === "failed");
}

export function isResponse(answer: OrchestratorAnswer): answer is Response {
  return "command" in answer;
}
