import type { Orchestrator } from "@ledgerlib/orchestrator";
import { answerCall } from "./answer-call.js";
import type { OrchestratorAnswerMessage, OrchestratorCallMessage } from "./worker-messages.js";

/** The part of a worker's message port the loop uses, so a test can stand in for it. */
export type CallPort = {
  readonly on: (event: "message", listener: (call: OrchestratorCallMessage) => void) => unknown;
  readonly postMessage: (message: OrchestratorAnswerMessage) => void;
};

function describeRejection(rejection: unknown): string {
  return rejection instanceof Error ? rejection.message : String(rejection);
}

/** A call that rejects is answered with its own error, so the worker and the calls beside it carry on. */
export function serveCalls(port: CallPort, orchestrator: Orchestrator): void {
  port.on("message", (call) => {
    void answerCall(orchestrator, call).then(
      (answer) => {
        port.postMessage(answer);
      },
      (rejection: unknown) => {
        port.postMessage({ id: call.id, error: describeRejection(rejection) });
      },
    );
  });
}
