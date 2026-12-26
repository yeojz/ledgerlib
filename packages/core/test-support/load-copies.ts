// Loads built copies of the core in the order given, each by both of its entry points, then runs one
// scenario over them, and prints, as JSON, what each load and the scenario did: "loaded" or "ok", a
// scenario's answer, or the name, code and message of what was thrown. A load in the realm "node"
// is Node.js's own import; a load in a numbered realm is linked into that vm context, which has the
// language's own globals and nothing else, as an embedded host would. Started as a child process
// with --experimental-vm-modules by one-copy-built.test.ts.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

type Load = { readonly folder: string; readonly realm: "node" | number };

type Thrown = { readonly name: string; readonly code: unknown; readonly message: string };

type SpanIssue = { readonly code: string; readonly severity: string; readonly message: string };
type AnnotateContext = {
  readonly tables: { readonly transactions: readonly unknown[] };
  readonly annotate: (view: unknown, key: unknown, value: unknown) => void;
};
type JournalSet = { readonly focus: string; readonly journals: ReadonlyMap<string, unknown> };

/** The parts of one loaded copy's two entry points that the scenarios call. */
type Copy = {
  readonly core: {
    readonly parse: (text: string) => { readonly tables: unknown };
    readonly createHost: (config: { readonly plugins: readonly unknown[] }) => {
      readonly run: (set: JournalSet) => Promise<{ readonly diagnostics: readonly SpanIssue[] }>;
    };
    readonly definePlugin: (definition: Readonly<Record<string, unknown>>) => unknown;
    readonly defineService: (name: string) => unknown;
    readonly defineColumn: (table: string) => (name: string) => unknown;
  };
  readonly columns: { readonly columnsOf: (tables: unknown) => unknown };
};

const journal = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 USD\n    Equity:Opening\n";
const contexts = new Map<number, vm.Context>();
const modules = new Map<string, vm.SourceTextModule>();

function contextOf(realm: number): vm.Context {
  const found = contexts.get(realm);
  if (found !== undefined) {
    return found;
  }
  const context = vm.createContext({});
  vm.runInContext("delete globalThis.console; delete globalThis.WebAssembly;", context);
  contexts.set(realm, context);
  return context;
}

function moduleAt(file: string, realm: number): vm.SourceTextModule {
  const id = `${realm}:${file}`;
  const found = modules.get(id);
  if (found !== undefined) {
    return found;
  }
  const module = new vm.SourceTextModule(readFileSync(file, "utf8"), {
    context: contextOf(realm),
    identifier: pathToFileURL(file).href,
  });
  modules.set(id, module);
  return module;
}

async function loadInContext(file: string, realm: number): Promise<unknown> {
  const root = moduleAt(file, realm);
  await root.link((specifier, referrer) => {
    if (!specifier.startsWith("./")) {
      throw new Error(`refused import ${specifier} from ${referrer.identifier}`);
    }
    return moduleAt(resolve(dirname(new URL(referrer.identifier).pathname), specifier), realm);
  });
  await root.evaluate();
  return root.namespace;
}

async function load({ folder, realm }: Load): Promise<Copy> {
  const entry = (name: string): Promise<unknown> => {
    const file = join(folder, `${name}.js`);
    return realm === "node" ? import(pathToFileURL(file).href) : loadInContext(file, realm);
  };
  return {
    core: (await entry("index")) as Copy["core"],
    columns: (await entry("columns")) as Copy["columns"],
  };
}

// An error thrown inside a context is of that context's Error, so its fields are read by name.
function thrownOf(error: unknown): Thrown {
  const field = (name: string): unknown =>
    typeof error === "object" && error !== null ? Reflect.get(error, name) : undefined;
  return { name: String(field("name")), code: field("code"), message: String(field("message")) };
}

/** The two copies a scenario crosses, the first loaded first. */
function pairOf(copies: readonly Copy[]): readonly [Copy, Copy] {
  const [first, second] = copies;
  if (first === undefined || second === undefined) {
    throw new Error("The scenario needs two copies loaded");
  }
  return [first, second];
}

const runOf = (copy: Copy, tables: unknown, plugins: readonly unknown[] = []) =>
  copy.core.createHost({ plugins }).run({ focus: "books", journals: new Map([["books", tables]]) });

const scenarios: Readonly<Record<string, (copies: readonly Copy[]) => Promise<unknown>>> = {
  none: () => Promise.resolve("ok"),
  // The copies warning of a run by a host the first copy made, as each warning's message.
  warning: async ([first]) => {
    if (first === undefined) {
      throw new Error("The scenario needs a copy loaded");
    }
    const result = await runOf(first, first.core.parse(journal).tables);
    return result.diagnostics
      .filter((diagnostic) => diagnostic.code === "core/copies-loaded")
      .map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`);
  },
  // A plugin the second copy defined, handed to the first copy's host.
  plugin: (copies) => {
    const [first, second] = pairOf(copies);
    first.core.createHost({ plugins: [second.core.definePlugin({ name: "probe" })] });
    return Promise.resolve("ok");
  },
  // Tables the second copy parsed, run by the first copy's host.
  tables: async (copies) => {
    const [first, second] = pairOf(copies);
    await runOf(first, second.core.parse(journal).tables);
    return "ok";
  },
  // Tables the second copy parsed, read with the first copy's columnsOf.
  columns: (copies) => {
    const [first, second] = pairOf(copies);
    first.columns.columnsOf(second.core.parse(journal).tables);
    return Promise.resolve("ok");
  },
  // A column key the second copy defined, written by a plugin of the first copy's host.
  column: async (copies) => {
    const [first, second] = pairOf(copies);
    const key = second.core.defineColumn("transaction")("probe/seen");
    const plugin = first.core.definePlugin({
      name: "probe",
      annotate: (context: AnnotateContext) => {
        const [view] = context.tables.transactions;
        context.annotate(view, key, true);
      },
    });
    await runOf(first, first.core.parse(journal).tables, [plugin]);
    return "ok";
  },
  // A view of tables the second copy parsed, written by a plugin of the first copy's host.
  view: async (copies) => {
    const [first, second] = pairOf(copies);
    const key = first.core.defineColumn("transaction")("probe/seen");
    const plugin = first.core.definePlugin({
      name: "probe",
      annotate: (context: AnnotateContext) => {
        const [view] = (second.core.parse(journal).tables as { transactions: unknown[] })
          .transactions;
        context.annotate(view, key, true);
      },
    });
    await runOf(first, first.core.parse(journal).tables, [plugin]);
    return "ok";
  },
  // A service key the second copy defined, used by a plugin of the first copy's host.
  service: async (copies) => {
    const [first, second] = pairOf(copies);
    const key = second.core.defineService("probe/thing");
    const plugin = first.core.definePlugin({
      name: "probe",
      validate: (context: { readonly use: (key: unknown) => unknown }) => context.use(key),
    });
    await runOf(first, first.core.parse(journal).tables, [plugin]);
    return "ok";
  },
};

async function main(): Promise<void> {
  const { loads, scenario } = JSON.parse(process.argv[2] ?? "{}") as {
    loads: readonly Load[];
    scenario: string;
  };
  const outcomes: (string | Thrown)[] = [];
  const copies: Copy[] = [];
  for (const each of loads) {
    try {
      copies.push(await load(each));
      outcomes.push("loaded");
    } catch (error) {
      outcomes.push(thrownOf(error));
    }
  }
  let answer: unknown;
  try {
    answer = await (scenarios[scenario] ?? scenarios["none"])?.(copies);
  } catch (error) {
    answer = thrownOf(error);
  }
  process.stdout.write(`${JSON.stringify({ loads: outcomes, scenario: answer })}\n`);
}

await main();
