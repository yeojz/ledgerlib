import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "@ledgerlib/orchestrator";
import { describe, expect, it } from "vitest";
import { canonicalText } from "../../core/test-support/canonical.js";
import {
  orchestratorCalls,
  orchestratorSucceeded,
  cliCommands,
  dumpOutput,
  beforeMaturity,
  fixedNow,
  hashOf,
  listingCommands,
  ownProcessCommands,
  runShard,
  orchestratorModuleOf,
  withoutRandomUuids,
  type Corpus,
  type CorpusInput,
  type ShardResult,
} from "./cross-revision-driver.js";
import {
  benchInputs,
  budgetsOf,
  differences,
  fixtureInputs,
  shallowCloneRefusal,
  successes,
  withBenchBudget,
  withoutFrontmatter,
} from "./cross-revision.js";
import { generateJournals } from "./generate-journals.js";

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

describe("the cross-revision run", () => {
  it("names every key whose hash differs or that one revision lacks, in key order", () => {
    const base = new Map([
      ["b", "1"],
      ["a", "1"],
      ["c", "1"],
    ]);
    const head = new Map([
      ["a", "1"],
      ["b", "2"],
      ["d", "1"],
    ]);
    expect(differences(base, head)).toEqual(["b", "c", "d"]);
    expect(differences(base, base)).toEqual([]);
  });

  it("names every command that never succeeded, which would compare only its failures", () => {
    const counted = successes({
      runs: new Map([
        ["cli\tbalance", 6],
        ["cli\tlots", 4],
        ["bin\tbalance", 2],
      ]),
      succeeded: new Map([
        ["cli\tbalance", 5],
        ["bin\tbalance", 2],
      ]),
    });
    expect(counted.line).toBe("cli 5 of 10, bin 2 of 2, orchestrator 0 of 0");
    expect(counted.silent).toEqual(["cli\tlots"]);
  });

  it("counts a response that is ok, or a listing with no issues, as a success", () => {
    expect(orchestratorSucceeded({ answer: { ok: true, issues: [] } })).toBe(true);
    expect(orchestratorSucceeded({ answer: { ok: false, issues: [] } })).toBe(false);
    expect(orchestratorSucceeded({ answer: { rules: [], issues: [] } })).toBe(true);
    expect(orchestratorSucceeded({ answer: { paths: [], issues: [{ kind: "journal" }] } })).toBe(
      false,
    );
    expect(orchestratorSucceeded("threw Error: no")).toBe(false);
  });

  it("drops only the leading ledgerlib lines from a journal read alone", () => {
    const body = "account Assets:Bank:Checking\n";
    const lines = '#ledgerlib option prices from ["market"]\n#ledgerlib plugin uses tags\n';
    expect(withoutFrontmatter(`${lines}${body}`)).toBe(body);
    expect(withoutFrontmatter(`${body}${lines}`)).toBe(`${body}${lines}`);
  });

  it("runs format and uuid on a journal alone, and only the reports on a set", () => {
    const alone = cliCommands({ id: "a", main: "a.journal", bin: true }).map(([label]) => label);
    const set = cliCommands({ id: "s", main: "a.journal", market: "p.journal", bin: false });
    expect(alone.slice(0, 3)).toEqual(["format", "format --check", "uuid"]);
    expect(set.map(([label]) => label)).toEqual(alone.slice(3));
    expect(set[0]?.[1]).toEqual(["balance", "-j", "main=a.journal", "-j", "market=p.journal"]);
    for (const [label, argv] of set) {
      if (/-V|instruments/u.test(label) && label !== "instruments --json before maturity") {
        expect(argv.join(" ")).toContain(`--now ${fixedNow}`);
      }
    }
  });

  it("runs instruments before the bench's maturities too, so open placements accrue", () => {
    const set = cliCommands({ id: "s", main: "a.journal", market: "p.journal", bin: false });
    const early = set.find(([label]) => label === "instruments --json before maturity");
    expect(early?.[1].join(" ")).toContain(`--now ${beforeMaturity}`);
    // The bench's first placement is on day 1 of 10 days or more, its first maturity on day 6.
    expect(beforeMaturity).toBe("2010-01-06");
  });

  it("names an input's config file with --config on every report, and not on format or uuid", () => {
    const commands = cliCommands({
      id: "c",
      main: "c/main.journal",
      config: "c/config.ledgerlib",
      bin: true,
    });
    for (const [label, argv] of commands) {
      if (label === "format" || label === "format --check" || label === "uuid") {
        expect(argv).not.toContain("--config");
      } else {
        expect(argv.slice(-2)).toEqual(["--config", "c/config.ledgerlib"]);
      }
    }
  });

  it("replaces random uuids by their order of first appearance, keeping fixed ones", () => {
    const first = "3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b";
    const second = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
    const fixed = "00000000-0000-4000-8000-000000000001";
    expect(withoutRandomUuids(`${first} ${second} ${first} ${fixed}`)).toBe(
      `<uuid 0> <uuid 1> <uuid 0> ${fixed}`,
    );
  });

  it("hashes outputs so that any byte counts and the order of keys does not", () => {
    const output = { code: 0, stdout: "a\n", stderr: "" };
    expect(hashOf(output, canonicalText)).toBe(
      hashOf({ stderr: "", stdout: "a\n", code: 0 }, canonicalText),
    );
    expect(hashOf(output, canonicalText)).not.toBe(
      hashOf({ ...output, stdout: "a\r\n" }, canonicalText),
    );
    expect(hashOf(output, canonicalText)).not.toBe(hashOf({ ...output, code: 1 }, canonicalText));
  });
});

describe("shallowCloneRefusal", () => {
  it("refuses a shallow clone with the command that deepens it, and lets a whole clone run", () => {
    expect(shallowCloneRefusal("true\n")).toContain("git fetch --unshallow");
    expect(shallowCloneRefusal("false\n")).toBeUndefined();
  });
});

describe("dumpOutput", () => {
  it("writes an output's canonical text under its hash, once, when a dump directory is named", () => {
    const directory = mkdtempSync(join(tmpdir(), "ledgerlib-dump-"));
    try {
      dumpOutput(directory, "abc123", '{"ok":true}');
      dumpOutput(directory, "abc123", "ignored");
      expect(readFileSync(join(directory, "abc123.json"), "utf8")).toBe('{"ok":true}');
      expect(readdirSync(directory)).toEqual(["abc123.json"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("writes nothing when no dump directory is named", () => {
    expect(() => {
      dumpOutput(undefined, "abc123", "text");
    }).not.toThrow();
  });
});

/** Whether a command is one of the budget or print cases. */
function isBudgetOrPrint([label]: readonly [string, ...unknown[]]): boolean {
  return /^(?:budget|print)\b/u.test(label);
}

/** Whether a command starts the tool's own process for a fixture: every command but the print cases beyond two. */
function isOwnProcessPrint([label]: readonly [string, ...unknown[]]): boolean {
  return !label.startsWith("print") || label === "print" || label === "print --json";
}

/** The command line's budget and print cases for an input. */
function newCases(input: CorpusInput) {
  return cliCommands(input).filter(isBudgetOrPrint);
}

/** The orchestrator's budget and print requests for an input. */
function reportRequests(input: CorpusInput) {
  return orchestratorCalls(input).filter(([, method]) => method === "budget" || method === "print");
}

/** A journal's bytes opening with a byte order mark. */
function withByteOrderMark(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
}

describe("the budget, print and help cases", () => {
  const files = ["-j", "main=a.journal", "-j", "market=p.journal"];
  const span = "from 2024-01-01 to 2024-07-01";
  const set = { id: "s", main: "a.journal", market: "p.journal", bin: false } as const;
  const budgetCases = [
    ["budget", ["budget", ...files]],
    ["budget --period", ["budget", "-p", span, ...files]],
    ["budget -M --period", ["budget", "-M", "-p", span, ...files]],
    ["budget --add-budget", ["budget", "--add-budget", ...files]],
    ["budget --unbudgeted", ["budget", "--unbudgeted", ...files]],
    ["budget --flat", ["budget", "--flat", ...files]],
    ["budget --depth 1", ["budget", "--depth", "1", ...files]],
    ["budget --json", ["budget", "--json", ...files]],
    ["budget --now", ["budget", "--now", fixedNow, ...files]],
  ];
  const printCases = [
    ["print", ["print", ...files]],
    ["print Expenses", ["print", ...files, "Expenses"]],
    ["print @payee", ["print", ...files, "@a"]],
    ["print --begin --end", ["print", "-b", "2024-03", "-e", "2025", ...files]],
    ["print --period", ["print", "-p", span, ...files]],
    ["print --raw", ["print", "--raw", ...files]],
    ["print --json", ["print", "--json", ...files]],
  ];

  it("runs every budget case on a journal with a periodic transaction, on fixed dates only", () => {
    // Budget reads the clock only through --now, which is the fixed date, and every period is of fixed dates.
    expect(newCases({ ...set, budgets: "all" })).toEqual([...budgetCases, ...printCases]);
  });

  it("runs only the unbudgeted accounts' cases on a fixture without a budget, and none elsewhere", () => {
    expect(newCases({ ...set, budgets: "unbudgeted" })).toEqual([
      ...budgetCases.slice(3, 5),
      ...printCases,
    ]);
    expect(newCases(set)).toEqual(printCases);
  });

  it("runs only budget --json on a bench journal read with its prices, so budget reads two journals", () => {
    expect(newCases({ ...set, budgets: "json" })).toEqual([
      ...budgetCases.slice(7, 8),
      ...printCases,
    ]);
  });

  it("starts the tool's own process for print plain and as JSON, and for budget where every case runs", () => {
    const fixture = { id: "f", main: "f.journal", bin: true } as const;
    const budgeted = { ...fixture, budgets: "all" } as const;
    expect(ownProcessCommands(budgeted)).toEqual(cliCommands(budgeted).filter(isOwnProcessPrint));
    expect(
      ownProcessCommands(budgeted).filter(([label]) => label.startsWith("budget")),
    ).toHaveLength(9);
    expect(ownProcessCommands({ ...fixture, budgets: "unbudgeted" })).toEqual(
      cliCommands(fixture).filter(isOwnProcessPrint),
    );
    expect(ownProcessCommands({ ...budgeted, bin: false })).toEqual([]);
  });

  it("asks the orchestrator for the budget and print reports by the input's budgets, before any write", () => {
    const budgetRequests = [
      ["budget", "budget", {}],
      ["budget period", "budget", { period: span, interval: "monthly", depth: 1 }],
      ["budget unbudgeted", "budget", { unbudgeted: "add", now: fixedNow, flat: true }],
      ["budget only unbudgeted", "budget", { unbudgeted: "only", patterns: ["Expenses"] }],
    ];
    const printRequests = [
      ["print", "print", {}],
      ["print period", "print", { period: span, raw: true }],
      [
        "print begin and end",
        "print",
        { begin: "2024-03", end: "2025", patterns: ["Expenses"], payees: ["a"] },
      ],
    ];
    expect(reportRequests({ ...set, budgets: "all" })).toEqual([
      ...budgetRequests,
      ...printRequests,
    ]);
    expect(reportRequests({ ...set, budgets: "unbudgeted" })).toEqual([
      ...budgetRequests.slice(2),
      ...printRequests,
    ]);
    expect(reportRequests(set)).toEqual(printRequests);
    expect(reportRequests({ ...set, budgets: "json" })).toEqual(printRequests);
    const methods = orchestratorCalls({ ...set, budgets: "all" }).map(([, method]) => method);
    const firstWrite = methods.indexOf("assignUuids");
    expect(methods.lastIndexOf("budget")).toBeLessThan(firstWrite);
    expect(methods.lastIndexOf("print")).toBeLessThan(firstWrite);
  });

  it("runs the top-level help and the plugin listing once per revision, reading no journal", () => {
    expect(listingCommands).toEqual([
      ["plugins", ["plugins"]],
      ["--help", ["--help"]],
    ]);
  });

  it("gives a journal with a periodic transaction every budget case, and a fixture without one the unbudgeted ones", () => {
    const budget = "~ monthly\n    Expenses:Food  USD 10.00\n    Assets:Bank:Checking\n";
    const spent = "2024-01-05 Grocer\n    Expenses:Food  USD 8.00\n    Assets:Bank:Checking\n";
    expect(budgetsOf(`${spent}\n${budget}`, "unbudgeted")).toEqual({ budgets: "all" });
    expect(budgetsOf(budget.replaceAll("\n", "\r\n"), "none")).toEqual({ budgets: "all" });
    expect(budgetsOf(spent, "unbudgeted")).toEqual({ budgets: "unbudgeted" });
    expect(budgetsOf(spent, "none")).toEqual({});
    expect(budgetsOf("; ~ monthly is a comment here\n", "none")).toEqual({});
  });
});

describe("the corpus's bench and fixture inputs", () => {
  const block = [
    "~ monthly",
    "    Expenses:Food:Groceries               USD 400.00",
    "    Expenses:Housing:Rent                 USD 1,000.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");

  it("appends the bench budget after a journal's last line", () => {
    expect(withBenchBudget("2010-01-01 Shop\n    Expenses:Food  USD 1.00\n    Assets:Cash\n")).toBe(
      `2010-01-01 Shop\n    Expenses:Food  USD 1.00\n    Assets:Cash\n\n${block}`,
    );
  });

  it("writes each bench seed with the budget, read alone with every budget case and with its prices with one", () => {
    const { files, inputs } = benchInputs(7);
    expect(Object.keys(files).toSorted()).toEqual([
      "bench/7/alone.journal",
      "bench/7/main.journal",
      "bench/7/prices.journal",
    ]);
    expect(String(files["bench/7/alone.journal"]).endsWith(`\n\n${block}`)).toBe(true);
    expect(String(files["bench/7/main.journal"]).endsWith(`\n\n${block}`)).toBe(true);
    expect(files["bench/7/main.journal"]).toMatch(/^#ledgerlib option prices from \["market"\]\n/u);
    expect(files["bench/7/alone.journal"]).not.toContain("#ledgerlib");
    expect(inputs).toEqual([
      { id: "bench 7", main: "bench/7/alone.journal", bin: false, budgets: "all" },
      {
        id: "bench 7 set",
        main: "bench/7/main.journal",
        market: "bench/7/prices.journal",
        bin: false,
        budgets: "json",
      },
    ]);
  });

  it("gives a fixture without a budget the unbudgeted cases, and its unmarked twin none", () => {
    const plain = "2024-01-05 Grocer\n    Expenses:Food  USD 8.00\n    Assets:Bank:Checking\n";
    const budgeted = `~ monthly\n    Expenses:Food  USD 10.00\n    Assets:Bank:Checking\n\n${plain}`;
    expect(fixtureInputs("a/plain.journal", Buffer.from(plain)).inputs).toEqual([
      {
        id: "fixture a/plain.journal",
        main: "fixtures/a/plain.journal",
        bin: true,
        budgets: "unbudgeted",
      },
    ]);
    expect(fixtureInputs("a/budgeted.journal", Buffer.from(budgeted)).inputs).toEqual([
      {
        id: "fixture a/budgeted.journal",
        main: "fixtures/a/budgeted.journal",
        bin: true,
        budgets: "all",
      },
    ]);
    const twinned = fixtureInputs("a/marked.journal", withByteOrderMark(plain));
    expect(twinned.inputs).toEqual([
      {
        id: "fixture a/marked.journal",
        main: "fixtures/a/marked.journal",
        bin: true,
        budgets: "unbudgeted",
      },
      { id: "twin a/marked.journal", main: "twin/fixtures/a/marked.journal", bin: true },
    ]);
    expect(twinned.files["twin/fixtures/a/marked.journal"]).toBe(plain);
    expect(twinned.files["fixtures/a/marked.journal"]).toEqual(withByteOrderMark(plain));
    expect(fixtureInputs("a/both.journal", withByteOrderMark(budgeted)).inputs[1]).toEqual({
      id: "twin a/both.journal",
      main: "twin/fixtures/a/both.journal",
      bin: true,
      budgets: "all",
    });
  });
});

describe("the bench journals' budget", () => {
  const journals = [{ name: "main", address: "main.journal" }] as const;
  const reportsOf = async (source: string) => {
    const orchestrator = createOrchestrator({
      store: createMemoryStore({ "main.journal": source }),
      config: builtinConfig,
      now: () => new Date(2026, 11, 31),
      newUuid: () => "00000000-0000-4000-8000-000000000001",
    });
    const answers = await Promise.all([
      orchestrator.balance({ journals }),
      orchestrator.register({ journals }),
      orchestrator.print({ journals }),
      orchestrator.budget({ journals }),
    ]);
    return answers.map((answer) => ("output" in answer ? answer.output : answer));
  };

  it("adds budgets to a bench journal and leaves its balance, register and print as they are", async () => {
    const alone = withoutFrontmatter(generateJournals(100, 1).main);
    const budgeted = withBenchBudget(alone);
    expect(budgeted.startsWith(alone)).toBe(true);
    const [before, after] = await Promise.all([reportsOf(alone), reportsOf(budgeted)]);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(before[3]).toBe("");
    expect(after[3]).toContain("Food:Groceries");
    expect(after[3]).toContain("Housing:Rent");
  });
});

const fakeMemoryStore = (): undefined => undefined;
const fakeFactory = (): Record<string, never> => ({});
const fakeConfig = { plugins: [] };

describe("orchestratorModuleOf", () => {
  it("reads the factory and the built-in config from the orchestrator and the memory store from the store", () => {
    const module = orchestratorModuleOf(
      { createOrchestrator: fakeFactory, builtinConfig: fakeConfig },
      { createMemoryStore: fakeMemoryStore },
    );
    expect(module.createOrchestrator).toBe(fakeFactory);
    expect(module.builtinConfig).toBe(fakeConfig);
    expect(module.createMemoryStore).toBe(fakeMemoryStore);
  });
});

describe("runShard", () => {
  it("runs the listings in-process and in the tool's own process, and each input's budget cases", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ledgerlib-shard-"));
    try {
      const spent = "2024-01-05 Grocer\n    Expenses:Food  USD 8.00\n    Assets:Bank:Checking\n";
      writeFileSync(
        join(directory, "budgeted.journal"),
        `~ monthly\n    Expenses:Food  USD 10.00\n    Assets:Bank:Checking\n\n${spent}`,
      );
      writeFileSync(join(directory, "plain.journal"), spent);
      const corpus: Corpus = {
        inputs: [
          { id: "budgeted", main: "budgeted.journal", bin: false, budgets: "all" },
          { id: "plain", main: "plain.journal", bin: false, budgets: "unbudgeted" },
        ],
      };
      writeFileSync(join(directory, "corpus.json"), JSON.stringify(corpus));
      const out = join(directory, "out.json");
      await runShard([repositoryRoot, directory, "0", "1", out]);
      const result = JSON.parse(readFileSync(out, "utf8")) as ShardResult;
      const keys = Object.keys(result.hashes);
      const startingWith = (prefix: string) =>
        keys.filter((key) => key.startsWith(prefix)).toSorted();
      expect(startingWith("listings\t")).toEqual([
        "listings\tbin\t--help",
        "listings\tbin\tplugins",
        "listings\tcli\t--help",
        "listings\tcli\tplugins",
        "listings\torchestrator\tplugins",
        "listings\torchestrator\trules",
      ]);
      expect(result.succeeded["cli\t--help"]).toBe(1);
      expect(result.succeeded["bin\t--help"]).toBe(1);
      expect(startingWith("budgeted\tcli\tbudget")).toHaveLength(9);
      expect(startingWith("budgeted\torchestrator\tbudget")).toHaveLength(4);
      expect(startingWith("plain\tcli\tbudget")).toEqual([
        "plain\tcli\tbudget --add-budget",
        "plain\tcli\tbudget --unbudgeted",
      ]);
      expect(startingWith("plain\torchestrator\tbudget")).toEqual([
        "plain\torchestrator\tbudget only unbudgeted",
        "plain\torchestrator\tbudget unbudgeted",
      ]);
      expect(startingWith("plain\tbin\t")).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
