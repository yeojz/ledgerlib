// Writes each orchestrator example's output file from a fresh run; `pnpm examples:update` builds the
// packages first, since the examples run against them.
import { join, resolve } from "node:path";
import { writeOutputs } from "./examples.ts";

const repository = resolve(import.meta.dirname, "../../../..");
const refusals = await writeOutputs(
  join(repository, "docs/site/orchestrator/examples"),
  repository,
);
for (const refusal of refusals) {
  process.stderr.write(`${refusal}\n`);
}
process.exitCode = refusals.length === 0 ? 0 : 1;
