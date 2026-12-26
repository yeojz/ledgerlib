import { readClientUuid } from "@ledgerlib/plugins/internal";
import { checkRequestShape, journalsOfRequest } from "../check-request-shape.js";
import { invalidRequestIssue } from "../request-words.js";
import { failed, succeeded, type Outcome } from "../outcome.js";
import { stopped } from "../stopped.js";
import type { Orchestrator, Response, TransactionFields, WriteMethod } from "../types.js";
import { writeCommandOf } from "../write-commands.js";
import { checkDeclarationName, checkTransactionFields } from "./check-fields.js";
import {
  appendTransactionPlan,
  assignUuidsPlan,
  declarePlan,
  replaceTransactionPlan,
  type WritePlan,
} from "./plans.js";
import { writeJournal, type WriteContext } from "./write-journal.js";

type Fields = Outcome<undefined, string>;

/** A uuid the caller gives, by the uuid plugin's rule, then the transaction's fields. */
function checkAppendFields(transaction: TransactionFields, uuid: string | undefined): Fields {
  if (uuid !== undefined) {
    const read = readClientUuid(uuid);
    if (!read.ok) {
      return failed(read.issue);
    }
  }
  return checkTransactionFields(transaction);
}

/** Checks a request's shape before reading any field of it, then hands the write to `writeJournal`. */
function shapedWrite({
  context,
  method,
  request,
  required,
  build,
}: {
  context: WriteContext;
  method: WriteMethod;
  request: unknown;
  required: readonly string[];
  build: (request: never) => {
    readonly fields: Fields;
    readonly plan: WritePlan;
    readonly requiredPlugins: readonly string[];
  };
}): Promise<Response> {
  const command = writeCommandOf[method];
  const shape = checkRequestShape({ command, request, required });
  if (!shape.ok) {
    return Promise.resolve(
      stopped({ command, requestIssues: shape.failure, journals: journalsOfRequest(request) }),
    );
  }
  // A write reads its journals with the config's default, so a request cannot change how it reads them.
  if ((request as { readonly decimalMark?: unknown }).decimalMark !== undefined) {
    return Promise.resolve(
      stopped({
        command,
        requestIssues: [
          invalidRequestIssue(
            command,
            "A write takes no decimalMark: it reads the journals with the config's default and their own lines. Leave it out.",
          ),
        ],
        journals: journalsOfRequest(request),
      }),
    );
  }
  const { journals, expectedVersion, part } = request as {
    readonly journals: Parameters<Orchestrator["validate"]>[0]["journals"];
    readonly expectedVersion?: string;
    readonly part?: string;
  };
  return writeJournal({
    context,
    write: {
      method,
      journals,
      expectedVersion,
      // A replace writes the part holding its uuid, so it takes no part.
      part: method === "replaceTransaction" ? undefined : part,
      ...build(request as never),
    },
  });
}

/** The orchestrator's write methods, each checking its fields up front and planning its change for `writeJournal`. */
export function createWriteMethods(context: WriteContext): Pick<Orchestrator, WriteMethod> {
  return {
    appendTransaction: (request) =>
      shapedWrite({
        context,
        method: "appendTransaction",
        request,
        required: ["transaction"],
        build: ({ transaction, uuid }: Parameters<Orchestrator["appendTransaction"]>[0]) => ({
          fields: checkAppendFields(transaction, uuid),
          plan: appendTransactionPlan({ fields: transaction, uuid }),
          // Finding the uuid among the set's transactions needs the plugin that reads them.
          requiredPlugins: uuid === undefined ? [] : ["uuid"],
        }),
      }),
    replaceTransaction: (request) =>
      shapedWrite({
        context,
        method: "replaceTransaction",
        request,
        required: ["uuid", "transaction"],
        build: ({ uuid, transaction }: Parameters<Orchestrator["replaceTransaction"]>[0]) => ({
          fields: checkTransactionFields(transaction),
          plan: replaceTransactionPlan({ uuid, fields: transaction }),
          requiredPlugins: ["uuid"],
        }),
      }),
    declareAccount: (request) =>
      shapedWrite({
        context,
        method: "declareAccount",
        request,
        required: ["account"],
        build: ({ account }: Parameters<Orchestrator["declareAccount"]>[0]) => ({
          fields: checkDeclarationName({ keyword: "account", name: account }),
          plan: declarePlan({ keyword: "account", name: account }),
          requiredPlugins: [],
        }),
      }),
    declareCommodity: (request) =>
      shapedWrite({
        context,
        method: "declareCommodity",
        request,
        required: ["commodity"],
        build: ({ commodity }: Parameters<Orchestrator["declareCommodity"]>[0]) => ({
          fields: checkDeclarationName({ keyword: "commodity", name: commodity }),
          plan: declarePlan({ keyword: "commodity", name: commodity }),
          requiredPlugins: [],
        }),
      }),
    assignUuids: (request) =>
      shapedWrite({
        context,
        method: "assignUuids",
        request,
        required: [],
        build: () => ({
          fields: succeeded(undefined),
          plan: assignUuidsPlan(),
          requiredPlugins: [],
        }),
      }),
  };
}
