import type { Orchestrator } from "@ledgerlib/orchestrator";
import type { OrchestratorAnswerMessage, OrchestratorCallMessage } from "./worker-messages.js";

export async function answerCall(
  orchestrator: Orchestrator,
  call: OrchestratorCallMessage,
): Promise<OrchestratorAnswerMessage> {
  switch (call.method) {
    case "validate":
      return { id: call.id, answer: await orchestrator.validate(call.request) };
    case "balance":
      return { id: call.id, answer: await orchestrator.balance(call.request) };
    case "register":
      return { id: call.id, answer: await orchestrator.register(call.request) };
    case "budget":
      return { id: call.id, answer: await orchestrator.budget(call.request) };
    case "lots":
      return { id: call.id, answer: await orchestrator.lots(call.request) };
    case "instruments":
      return { id: call.id, answer: await orchestrator.instruments(call.request) };
    case "transactions":
      return { id: call.id, answer: await orchestrator.transactions(call.request) };
    case "print":
      return { id: call.id, answer: await orchestrator.print(call.request) };
    case "rules":
      return { id: call.id, answer: await orchestrator.rules() };
    case "plugins":
      return { id: call.id, answer: await orchestrator.plugins() };
    case "journalAddresses":
      return { id: call.id, answer: await orchestrator.journalAddresses() };
    case "appendTransaction":
      return { id: call.id, answer: await orchestrator.appendTransaction(call.request) };
    case "replaceTransaction":
      return { id: call.id, answer: await orchestrator.replaceTransaction(call.request) };
    case "declareAccount":
      return { id: call.id, answer: await orchestrator.declareAccount(call.request) };
    case "declareCommodity":
      return { id: call.id, answer: await orchestrator.declareCommodity(call.request) };
    case "assignUuids":
      return { id: call.id, answer: await orchestrator.assignUuids(call.request) };
  }
}
