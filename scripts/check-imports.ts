import { join } from "node:path";
import { checkImports, dataPackages } from "./import-checks.ts";

// The core, the plugins, the orchestrator and the store package import no Node.js built-in and no fs-node,
// and build with no host types, so they run wherever JavaScript does; only the attached store knows files.
const report = await checkImports({
  root: join(import.meta.dirname, ".."),
  packages: dataPackages,
});
for (const line of report) {
  process.stdout.write(`${line}\n`);
}
process.exitCode = report.length === 0 ? 0 : 1;
