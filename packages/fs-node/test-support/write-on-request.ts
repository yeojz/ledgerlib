// A writer for the tests that run several processes against one folder: it builds the built file
// store over the folder named first, then for each line of standard input, a request as JSON, writes
// the text of the request's seed file, if it names one, followed by its suffix, and prints the outcome
// as one line of JSON. The seed is read from a file so a journal of megabytes is not sent to each writer.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createFileStore } from "@ledgerlib/fs-node";
import { isJournalStoreError } from "@ledgerlib/store";

type Request = {
  readonly address: string;
  readonly seed: string | null;
  readonly suffix: string;
  readonly expectedVersion: string | null;
};

const [root] = process.argv.slice(2);
if (root === undefined) {
  throw new Error("Give the folder to write in.");
}
const store = createFileStore(root, [".journal"]);
const lines = createInterface({ input: process.stdin });

async function outcomeOf(request: Request): Promise<string> {
  const seed = request.seed === null ? "" : readFileSync(request.seed, "utf8");
  try {
    const { version } = await store.write({
      address: request.address,
      text: `${seed}${request.suffix}`,
      expectedVersion: request.expectedVersion,
    });
    return JSON.stringify({ written: true, version });
  } catch (error) {
    if (isJournalStoreError(error)) {
      return JSON.stringify({ written: false, code: error.code, message: error.message });
    }
    throw error;
  }
}

for await (const line of lines) {
  process.stdout.write(`${await outcomeOf(JSON.parse(line) as Request)}\n`);
}
