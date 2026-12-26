// Runs the built orchestrator in a vm context that has the language's own globals and nothing else, linking
// only the built files of the core, the plugins, the orchestrator and the store, so a Node.js built-in or a host
// global read by any of them fails the run. Started as a child process with --experimental-vm-modules by
// runs-without-node.test.ts; prints the answers as JSON on success and the error on failure.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

type Packages = Readonly<Record<string, string>>;

/** Each package name or subpath the four packages and the driver may import, mapped to its built file. */
function entryFilesOf(packages: Packages): ReadonlyMap<string, string> {
  return new Map([
    ["@ledgerlib/core", resolve(packages["core"] ?? "", "index.js")],
    ["@ledgerlib/core/columns", resolve(packages["core"] ?? "", "columns.js")],
    ["@ledgerlib/plugins", resolve(packages["plugins"] ?? "", "index.js")],
    ["@ledgerlib/plugins/internal", resolve(packages["plugins"] ?? "", "internal.js")],
    ["@ledgerlib/orchestrator", resolve(packages["orchestrator"] ?? "", "index.js")],
    ["@ledgerlib/store", resolve(packages["store"] ?? "", "index.js")],
    ["@ledgerlib/store/contract", resolve(packages["store"] ?? "", "contract.js")],
  ]);
}

const driver = `
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { createMemoryStore, JournalStoreError, versionOfText } from "@ledgerlib/store";
import { runStoreContract } from "@ledgerlib/store/contract";
const journal = [
  "account Assets:Bank:Checking",
  "account Equity:Opening",
  "account Expenses:Food",
  "",
  "2024-01-02 Opening",
  "    Assets:Bank:Checking  100.00 USD",
  "    Equity:Opening",
  "",
].join("\\n");
let uuids = 0;
const options = {
  now: () => new Date(Date.UTC(2025, 0, 2)),
  newUuid: () => {
    uuids += 1;
    return "00000000-0000-4000-8000-00000000000" + String(uuids);
  },
};
const held = createMemoryStore({
  "kv:household": journal,
  "kv:unwritable": journal,
  "kv:moved": journal,
});
// A read and a write the store cannot explain, so the orchestrator words the issue itself, and a write
// that finds the journal moved.
const store = {
  ...held,
  read: (address) =>
    address === "kv:broken" ? Promise.reject(new Error("unexplained")) : held.read(address),
  write: (write) => {
    if (write.address === "kv:unwritable") {
      return Promise.reject(new Error("unexplained"));
    }
    if (write.address === "kv:moved") {
      return Promise.reject(new JournalStoreError("journal/moved", "moved"));
    }
    return held.write(write);
  },
};
// A store that cannot list the journals it holds.
const unlistable = createOrchestrator({
  store: { ...store, list: () => Promise.reject(new Error("unexplained")) },
  config: builtinConfig,
  ...options,
});
const orchestrator = createOrchestrator({ store, config: builtinConfig, ...options });
const journals = [{ name: "household", address: "kv:household" }];
const lunch = {
  date: "2024-01-03",
  payee: "Example Shop",
  postings: [
    { account: "Expenses:Food", amount: { quantity: "12.50", commodity: "USD" } },
    { account: "Assets:Bank:Checking" },
  ],
};
// An orchestrator whose config loads no plugin, so a report it is asked for is a config issue.
const bare = createOrchestrator({
  store,
  config: { source: { kind: "built-in" }, config: { plugins: [] } },
  ...options,
});
globalThis.answers = (async () => {
  const answers = {};
  answers.validate = await orchestrator.validate({ journals });
  answers.balance = await orchestrator.balance({ journals, market: true });
  answers.register = await orchestrator.register({ journals, interval: "monthly" });
  answers.lots = await orchestrator.lots({ journals });
  answers.instruments = await orchestrator.instruments({ journals });
  answers.rules = await orchestrator.rules();
  answers.plugins = await orchestrator.plugins();
  answers.journalAddresses = await orchestrator.journalAddresses();
  answers.appendTransaction = await orchestrator.appendTransaction({ journals, transaction: lunch });
  answers.declareAccount = await orchestrator.declareAccount({ journals, account: "Assets:Bank:Savings" });
  answers.declareCommodity = await orchestrator.declareCommodity({ journals, commodity: "EUR" });
  answers.assignUuids = await orchestrator.assignUuids({ journals });
  answers.transactions = await orchestrator.transactions({ journals });
  const [first] = answers.transactions.rows ?? [];
  answers.replaceTransaction = await orchestrator.replaceTransaction({
    journals,
    uuid: first?.uuid ?? "",
    transaction: { ...lunch, payee: "Example Grocer" },
  });
  answers.appendWithUuid = await orchestrator.appendTransaction({
    journals,
    uuid: "example-ref-1",
    transaction: { ...lunch, payee: "Example Bakery" },
  });
  answers.replayWithUuid = await orchestrator.appendTransaction({
    journals,
    uuid: "example-ref-1",
    transaction: { ...lunch, payee: "Example Bakery" },
  });
  answers.declareAgain = await orchestrator.declareAccount({ journals, account: "Assets:Bank:Savings" });
  answers.journalIssue = await orchestrator.balance({ journals: [{ name: "gone", address: "kv:gone" }] });
  answers.unreadableIssue = await orchestrator.balance({
    journals: [{ name: "broken", address: "kv:broken" }],
  });
  answers.unwritableIssue = await orchestrator.declareAccount({
    journals: [{ name: "unwritable", address: "kv:unwritable" }],
    account: "Assets:Bank:Savings",
  });
  answers.movedIssue = await orchestrator.declareAccount({
    journals: [{ name: "moved", address: "kv:moved" }],
    expectedVersion: (await held.read("kv:moved")).version,
    account: "Assets:Bank:Savings",
  });
  answers.version = { diagnostics: [], version: versionOfText("2024-01-02 Caf\\u00e9 \\ud800\\n") };
  answers.contract = {
    diagnostics: [],
    failures: await runStoreContract({ createStore: (layout) => createMemoryStore(layout) }),
  };
  answers.unlistableIssue = await unlistable.journalAddresses();
  answers.requestIssue = await orchestrator.balance({ journals, patterns: ["("] });
  answers.configIssue = await bare.lots({ journals });
  return answers;
})();
`;

async function main(): Promise<void> {
  const packages = JSON.parse(process.argv[2] ?? "{}") as Packages;
  const entries = entryFilesOf(packages);
  const context = vm.createContext({});
  // V8 gives every context console and WebAssembly, which no JavaScript host is bound to provide.
  vm.runInContext("delete globalThis.console; delete globalThis.WebAssembly;", context);
  const loaded = new Map<string, vm.SourceTextModule>();

  function moduleAt(file: string): vm.SourceTextModule {
    const found = loaded.get(file);
    if (found !== undefined) {
      return found;
    }
    const module = new vm.SourceTextModule(readFileSync(file, "utf8"), {
      context,
      identifier: pathToFileURL(file).href,
    });
    loaded.set(file, module);
    return module;
  }

  function link(specifier: string, referrer: vm.Module): vm.SourceTextModule {
    const entry = entries.get(specifier);
    if (entry !== undefined) {
      return moduleAt(entry);
    }
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const from = referrer.identifier.startsWith("file:")
        ? dirname(new URL(referrer.identifier).pathname)
        : process.cwd();
      return moduleAt(resolve(from, specifier));
    }
    throw new Error(`refused import ${specifier} from ${referrer.identifier}`);
  }

  const root = new vm.SourceTextModule(driver, { context, identifier: "isolate:driver" });
  await root.link(link);
  await root.evaluate();
  const answers: unknown = await (context as { answers?: Promise<unknown> }).answers;
  // The orchestrator answers a fault inside it as server/failed rather than throwing, so a host global read
  // in the orchestrator surfaces here: the isolate fails with the fault's own words.
  const faults = Object.values(
    answers as Record<string, { diagnostics?: { code: string; message: string }[] }>,
  )
    .flatMap(({ diagnostics = [] }) => diagnostics)
    .filter(({ code }) => code === "server/failed");
  if (faults.length > 0) {
    throw new Error(faults.map(({ message }) => message).join("\n"));
  }
  process.stdout.write(`${JSON.stringify(answers)}\n`);
}

// An error thrown inside the context is of that context's Error, so instanceof would miss it.
function describe(error: unknown): string {
  if (typeof error === "object" && error !== null && "name" in error && "message" in error) {
    return `${String(error.name)}: ${String(error.message)}`;
  }
  return String(error);
}

main().catch((error: unknown) => {
  process.stderr.write(`${describe(error)}\n`);
  process.exitCode = 1;
});
