import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import {
  JournalStoreError,
  createMemoryStore,
  versionOfText,
  type IncludeResolution,
  type JournalStore,
} from "@ledgerlib/store";
import type { Response, LoadedConfig, ReadOrchestratorDependencies } from "./types.js";
import { lineIssuesOf, requestIssuesOf } from "./diagnostics.js";

// The orchestrator follows include lines. Each part's entries join the journal at
// the include line that reads them, and every diagnostic is located in its own part.
const fixedClock = new Date(2025, 0, 2, 3, 4, 5);

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";
const grocer = (date: string): string =>
  `${date} Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n`;

const topPart = `${opening}\ninclude parts/2024.journal\n`;
const part = grocer("2024-02-01");

type Recorded = { store: JournalStore; reads: string[]; resolved: string[] };

function recordingStore(journals: Readonly<Record<string, string>>): Recorded {
  const inner = createMemoryStore(journals);
  const reads: string[] = [];
  const resolved: string[] = [];
  return {
    reads,
    resolved,
    store: {
      ...inner,
      read(address) {
        reads.push(address);
        return inner.read(address);
      },
      resolveInclude(include) {
        resolved.push(`${include.from} ${include.path}`);
        return inner.resolveInclude(include);
      },
    },
  };
}

function orchestratorOver(
  store: JournalStore,
  more: Partial<Pick<ReadOrchestratorDependencies, "includeLimits" | "config">> = {},
) {
  return createOrchestrator({
    store,
    config: builtinConfig,
    now: () => fixedClock,
    newUuid: () => "00000000-0000-4000-8000-000000000001",
    ...more,
  });
}

const household = [{ name: "household", address: "household.journal" }] as const;

function located(response: Response) {
  return lineIssuesOf(response.diagnostics).map(
    ({ code, severity, address, line, column, includedFrom }) => ({
      code,
      severity,
      address,
      line,
      column,
      ...(includedFrom === undefined ? {} : { includedFrom }),
    }),
  );
}

function configWith(rules: Readonly<Record<string, "error" | "warning" | "off">>): LoadedConfig {
  return { ...builtinConfig, config: { ...builtinConfig.config, rules } };
}

describe("following an include line", () => {
  it("reads the part's entries into the journal, with no diagnostic", async () => {
    const { store, reads, resolved } = recordingStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const orchestrator = orchestratorOver(store);
    const checked = await orchestrator.validate({ journals: household });
    expect(checked.diagnostics).toEqual([]);
    expect(reads).toEqual(["household.journal", "parts/2024.journal"]);
    expect(resolved).toEqual(["household.journal parts/2024.journal"]);
    const balance = await orchestrator.balance({
      journals: household,
      patterns: ["Expenses"],
    });
    expect(balance.output).toContain("Expenses:Food");
  });

  it("follows the include lines a part has now, once its text has changed between reads", async () => {
    const inner = createMemoryStore({
      "household.journal": topPart,
      "parts/2024.journal": `${part}\ninclude 2025.journal\n`,
      "parts/2025.journal": grocer("2025-02-01"),
      "parts/other.journal": grocer("2026-02-01"),
    });
    const orchestrator = orchestratorOver(inner);
    const dates = async (): Promise<readonly string[]> =>
      ((await orchestrator.register({ journals: household })).rows ?? []).flatMap((row) =>
        row.kind === "posting" && row.account === "Expenses:Food" ? [String(row.date)] : [],
      );
    expect(await dates()).toEqual(["2024-02-01", "2025-02-01"]);
    const { version: top } = await inner.read("household.journal");
    await inner.write({
      address: "household.journal",
      text: `${opening}\ninclude parts/other.journal\n`,
      expectedVersion: top,
    });
    expect(await dates()).toEqual(["2026-02-01"]);
    const { version: nested } = await inner.read("parts/other.journal");
    await inner.write({
      address: "parts/other.journal",
      text: `${grocer("2026-02-01")}\ninclude 2024.journal\n`,
      expectedVersion: nested,
    });
    expect(await dates()).toEqual(["2026-02-01", "2024-02-01", "2025-02-01"]);
  });

  it("trusts a part's version: a store answering one version with other include lines is followed by the lines found at it", async () => {
    const inner = createMemoryStore({
      "household.journal": `${opening}\ninclude parts/a.journal\n`,
      "parts/a.journal": grocer("2024-02-01"),
      "parts/b.journal": grocer("2025-02-01"),
    });
    // Breaks the store contract on purpose: the version stays while the text changes.
    const pinned: JournalStore = {
      ...inner,
      read: async (address) => ({ ...(await inner.read(address)), version: "pinned" }),
    };
    const orchestrator = orchestratorOver(pinned);
    const dates = async (): Promise<readonly string[]> =>
      ((await orchestrator.register({ journals: household })).rows ?? []).flatMap((row) =>
        row.kind === "posting" && row.account === "Expenses:Food" ? [String(row.date)] : [],
      );
    expect(await dates()).toEqual(["2024-02-01"]);
    const { version } = await inner.read("household.journal");
    await inner.write({
      address: "household.journal",
      text: `${opening}\ninclude parts/b.journal\n`,
      expectedVersion: version,
    });
    expect(await dates()).toEqual(["2024-02-01"]);
  });

  it("keeps file order across parts, a part read in the middle of its holder", async () => {
    const { store } = recordingStore({
      "household.journal": `${grocer("2024-03-01")}\ninclude parts/a.journal\n\n${grocer("2024-01-01")}`,
      "parts/a.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store).register({ journals: household });
    const dates = (response.rows ?? [])
      .filter((row) => row.kind === "posting" && row.account === "Expenses:Food")
      .map((row) => (row.kind === "posting" ? row.date : ""));
    expect(dates).toEqual(["2024-03-01", "2024-02-01", "2024-01-01"]);
  });

  it("reads a wildcard's matches in order, and nested parts depth first", async () => {
    const { store, reads } = recordingStore({
      "household.journal": "include parts/*.journal\n",
      "parts/b.journal": `${grocer("2024-02-01")}include nested/c.journal\n`,
      "parts/a.journal": grocer("2024-01-01"),
      "parts/nested/c.journal": grocer("2024-03-01"),
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(response.diagnostics).toEqual([]);
    expect(reads).toEqual([
      "household.journal",
      "parts/a.journal",
      "parts/b.journal",
      "parts/nested/c.journal",
    ]);
  });

  it("locates a diagnostic in its part, with the include chain nearest first", async () => {
    const { store } = recordingStore({
      "household.journal": `${opening}\ninclude parts/a.journal\n`,
      "parts/a.journal": "; a\ninclude b.journal\n",
      "parts/b.journal":
        "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking  -5.00 SGD\n",
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "balancing/unbalanced",
        severity: "error",
        address: "parts/b.journal",
        line: 1,
        column: 1,
        includedFrom: [
          { address: "parts/a.journal", line: 2, column: 1 },
          { address: "household.journal", line: 5, column: 1 },
        ],
      },
    ]);
  });

  it("leaves includedFrom out of a diagnostic in the top part", async () => {
    const { store } = recordingStore({
      "household.journal": `${topPart}\n2024-03-01 Unbalanced\n    Expenses:Food  1.00 SGD\n    Assets:Bank:Checking  -2.00 SGD\n`,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(response.diagnostics).toHaveLength(1);
    expect(response.diagnostics[0]).not.toHaveProperty("includedFrom");
    expect(response.diagnostics[0]).toMatchObject({
      address: "household.journal",
      line: 7,
    });
  });

  it("follows no include line inside a comment block", async () => {
    const { store, reads } = recordingStore({
      "household.journal": `comment\ninclude parts/2024.journal\nend comment\n${opening}`,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(response.diagnostics).toEqual([]);
    expect(reads).toEqual(["household.journal"]);
  });

  it("leaves a line-shape issue to the core and asks the store nothing for it", async () => {
    const { store, resolved } = recordingStore({
      "household.journal": "!include x.journal\n",
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(response.diagnostics.map(({ code }) => code)).toEqual(["core/include-other-spelling"]);
    expect(resolved).toEqual([]);
  });
});

describe("an include line ledgerlib refuses", () => {
  it("is the store's refusal at the include line, as written, and the rest is read", async () => {
    const { store } = recordingStore({
      "household.journal": `include parts/missing.journal\n${opening}`,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "include/missing",
        severity: "error",
        address: "household.journal",
        line: 1,
        column: 1,
      },
    ]);
    expect(response.diagnostics[0]?.message).toBe(
      "include parts/missing.journal names a folder that holds nothing.",
    );
    const balance = await orchestratorOver(store).balance({ journals: household });
    expect(requestIssuesOf(balance.diagnostics).map(({ code }) => code)).toEqual([
      "journal/has-errors",
    ]);
  });

  it("reports a folder as not-allowed and a path above the store as not-allowed", async () => {
    const { store } = recordingStore({
      "household.journal": "include parts\ninclude ../outside.journal\n",
      "parts/a.journal": part,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(lineIssuesOf(response.diagnostics).map(({ code, line }) => `${code}:${line}`)).toEqual([
      "include/not-allowed:1",
      "include/not-allowed:2",
    ]);
  });

  it("reports an include line in a journal given as text, reading nothing", async () => {
    const { store, reads, resolved } = recordingStore({
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).validate({
      journals: [{ name: "household", source: topPart }],
    });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, line, message }) => ({
        code,
        line,
        message,
      })),
    ).toEqual([
      {
        code: "include/not-allowed",
        line: 5,
        message:
          "This journal was given as text and has no address, so its include lines cannot be resolved. Read the journal by its address instead.",
      },
    ]);
    expect(reads).toEqual([]);
    expect(resolved).toEqual([]);
  });

  it("reports a cycle at the line that closes it", async () => {
    const { store } = recordingStore({
      "household.journal": "include parts/a.journal\n",
      "parts/a.journal": "include b.journal\n",
      "parts/b.journal": "include a.journal\n",
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "include/cycle",
        severity: "error",
        address: "parts/b.journal",
        line: 1,
        column: 1,
        includedFrom: [
          { address: "parts/a.journal", line: 1, column: 1 },
          { address: "household.journal", line: 1, column: 1 },
        ],
      },
    ]);
    expect(response.diagnostics[0]?.message).toBe(
      "This include line reads parts/a.journal, which is already being read: it leads back to this part. Remove one include line of the loop.",
    );
  });

  it("reports a cycle back to the top part under its canonical address", async () => {
    const inner = createMemoryStore({
      "household.journal": "include parts/a.journal\n",
      "parts/a.journal": "include ../household.journal\n",
    });
    // A store whose top part the request names as ./household.journal, which reads as household.journal.
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        inner.read(address === "./household.journal" ? "household.journal" : address),
      resolveInclude: ({ from, path }) =>
        inner.resolveInclude({
          from: from === "./household.journal" ? "household.journal" : from,
          path,
        }),
    };
    const response = await orchestratorOver(store).validate({
      journals: [{ name: "household", address: "./household.journal" }],
    });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address }) => `${code} ${address}`),
    ).toEqual(["include/cycle parts/a.journal"]);
  });

  it("skips only the match that closes a cycle, and reads the line's other matches", async () => {
    const { store, reads } = recordingStore({
      "household.journal": "include parts/a.journal\n",
      "parts/a.journal": "include ../*.journal\n",
      "other.journal": grocer("2024-01-01"),
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address }) => `${code} ${address}`),
    ).toEqual(["include/cycle parts/a.journal"]);
    expect(reads).toEqual(["household.journal", "parts/a.journal", "other.journal"]);
  });

  it("reports a cycle back to the top part under the spelling the request gave it", async () => {
    const inner = createMemoryStore({
      "household.journal": "include parts/a.journal\n",
      "parts/a.journal": "include ../household.journal\n",
    });
    // A store that reads ./household.journal as household.journal, and resolves the part's line to ./household.journal.
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        inner.read(address === "./household.journal" ? "household.journal" : address),
      resolveInclude: async ({ from, path }) =>
        from === "parts/a.journal"
          ? { kind: "parts", addresses: ["./household.journal"] }
          : inner.resolveInclude({
              from: from === "./household.journal" ? "household.journal" : from,
              path,
            }),
    };
    const response = await orchestratorOver(store).validate({
      journals: [{ name: "household", address: "./household.journal" }],
    });
    expect(response.diagnostics.map(({ code }) => code)).toEqual(["include/cycle"]);
  });

  it("warns once at the outermost line of a part read twice, and counts its entries twice", async () => {
    const { store } = recordingStore({
      "household.journal": "include parts/a.journal\ninclude parts/a.journal\n",
      "parts/a.journal": `${grocer("2024-02-01")}include b.journal\n`,
      "parts/b.journal": grocer("2024-03-01"),
    });
    const orchestrator = orchestratorOver(store);
    const response = await orchestrator.validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "include/repeated",
        severity: "warning",
        address: "household.journal",
        line: 2,
        column: 1,
      },
    ]);
    expect(response.diagnostics[0]?.message).toBe(
      "This include line reads parts/a.journal again, so its entries are counted again, as ledger counts them.",
    );
    const balance = await orchestrator.balance({
      journals: household,
      patterns: ["Expenses"],
    });
    expect(balance.output).toContain("40.00 SGD");
  });

  it("refuses the line that passes the limit of part reads, with the limit set, and follows nothing after it", async () => {
    const { store, reads } = recordingStore({
      "household.journal": "include parts/*.journal\ninclude later.journal\n",
      "parts/a.journal": grocer("2024-01-01"),
      "parts/b.journal": grocer("2024-02-01"),
      "parts/c.journal": grocer("2024-03-01"),
      "later.journal": grocer("2024-04-01"),
    });
    const response = await orchestratorOver(store, {
      includeLimits: { partReads: 2 },
    }).validate({
      journals: household,
    });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, line, message }) => ({
        code,
        line,
        message,
      })),
    ).toEqual([
      {
        code: "include/limit",
        line: 1,
        message:
          "This include line would take this journal past 2 part reads, counting each part read again, so it reads only the parts within that limit and no include line after it is followed. Split the journal or include fewer parts.",
      },
    ]);
    expect(reads).toEqual(["household.journal", "parts/a.journal", "parts/b.journal"]);
  });

  it("refuses an include line nested past the depth limit, and reads on", async () => {
    const { store } = recordingStore({
      "household.journal": "include a.journal\n",
      "a.journal": "include b.journal\n",
      "b.journal": `include c.journal\n${grocer("2024-01-01")}`,
      "c.journal": grocer("2024-02-01"),
    });
    const response = await orchestratorOver(store, {
      includeLimits: { depth: 2 },
    }).validate({
      journals: household,
    });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address, message }) => ({
        code,
        address,
        message,
      })),
    ).toEqual([
      {
        code: "include/limit",
        address: "b.journal",
        message:
          "This include line would nest include lines more than 2 deep. Include the parts from a part nearer the top.",
      },
    ]);
  });

  it("writes the limits with a comma between groups of three digits", async () => {
    const { store } = recordingStore({
      "household.journal": "include a.journal\n",
      "a.journal": "include household.journal\n",
    });
    const deep = await orchestratorOver(store, { includeLimits: { depth: 0 } }).validate({
      journals: household,
    });
    expect(deep.diagnostics[0]?.message).toContain("more than 0 deep");
    const many = await orchestratorOver(store, {
      includeLimits: { partReads: 0, depth: 1234 },
    }).validate({
      journals: household,
    });
    expect(many.diagnostics[0]?.message).toContain("past 0 part reads");
  });

  it("refuses a limit that is not a whole number of zero or more, and reads an undefined one as the default", async () => {
    const { store } = recordingStore({
      "household.journal": "include a.journal\n",
      "a.journal": "",
    });
    for (const bad of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => orchestratorOver(store, { includeLimits: { partReads: bad } })).toThrow(
        `includeLimits.partReads must be a whole number of zero or more, not ${String(bad)}`,
      );
      expect(() => orchestratorOver(store, { includeLimits: { depth: bad } })).toThrow(
        `includeLimits.depth must be a whole number of zero or more, not ${String(bad)}`,
      );
    }
    expect(() =>
      orchestratorOver(store, {
        includeLimits: null as unknown as Record<string, number>,
      }),
    ).toThrow("includeLimits must be an object of whole numbers of zero or more, not null");
    expect(() =>
      orchestratorOver(store, {
        includeLimits: { partReads: null as unknown as number },
      }),
    ).toThrow("includeLimits.partReads must be a whole number of zero or more, not null");
    const response = await orchestratorOver(store, {
      includeLimits: { partReads: undefined, depth: undefined },
    }).validate({ journals: household });
    expect(response.diagnostics).toEqual([]);
  });

  it("reads the default limits as 1,000 part reads and 32 include lines deep", async () => {
    const chain = Object.fromEntries(
      Array.from({ length: 34 }, (_, index) => [
        `p${index}.journal`,
        `include p${index + 1}.journal\n`,
      ]),
    );
    const { store } = recordingStore({
      ...chain,
      "household.journal": "include p0.journal\n",
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, address, message }) => ({
        code,
        address,
        message,
      })),
    ).toEqual([
      {
        code: "include/limit",
        address: "p31.journal",
        message:
          "This include line would nest include lines more than 32 deep. Include the parts from a part nearer the top.",
      },
    ]);
  });

  it("warns at a part's ledgerlib lines, which are ignored", async () => {
    const block = "#ledgerlib rule include/repeated error\n";
    const { store } = recordingStore({
      "household.journal": "include parts/a.journal\ninclude parts/a.journal\n",
      "parts/a.journal": `; part\n${block}`,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "include/frontmatter",
        severity: "warning",
        address: "parts/a.journal",
        line: 2,
        column: 1,
        includedFrom: [{ address: "household.journal", line: 1, column: 1 }],
      },
      {
        code: "include/repeated",
        severity: "warning",
        address: "household.journal",
        line: 2,
        column: 1,
      },
      {
        code: "include/frontmatter",
        severity: "warning",
        address: "parts/a.journal",
        line: 2,
        column: 1,
        includedFrom: [{ address: "household.journal", line: 2, column: 1 }],
      },
    ]);
    expect(response.diagnostics[0]?.message).toBe(
      "This part's ledgerlib lines are ignored; only household.journal's count. Move them there, or put settings that several journals share in the config file.",
    );
  });

  it("warns at a part's full-stop line once, as an ignored ledgerlib line, and reads no mark from it", async () => {
    const { store } = recordingStore({
      "household.journal":
        "--decimal-comma\ninclude parts/a.journal\n2024-01-02 Grocer\n    Expenses:Food  1.000,50 EUR\n    Assets:Bank:Checking\n",
      "parts/a.journal": "#ledgerlib config decimal-mark full-stop\n",
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(located(response)).toEqual([
      {
        code: "include/frontmatter",
        severity: "warning",
        address: "parts/a.journal",
        line: 1,
        column: 1,
        includedFrom: [{ address: "household.journal", line: 2, column: 1 }],
      },
    ]);
  });

  it("warns at a part whose only ledgerlib line is a bare one, whatever ends it", async () => {
    for (const ending of ["\n", "\t\n", "\r\n", ""]) {
      const { store } = recordingStore({
        "household.journal": "include parts/a.journal\n",
        "parts/a.journal": `; part\n#ledgerlib${ending}`,
      });
      const response = await orchestratorOver(store).validate({ journals: household });
      expect(
        lineIssuesOf(response.diagnostics).map(
          ({ code, address, line }) => `${code}:${address}:${line}`,
        ),
        JSON.stringify(ending),
      ).toEqual(["include/frontmatter:parts/a.journal:2"]);
    }
  });

  it("warns once for a reading that holds two ledgerlib lines", async () => {
    const block = "#ledgerlib plugin uses accounts\n";
    const { store } = recordingStore({
      "household.journal": "include parts/a.journal\n",
      "parts/a.journal": `${block}${block}`,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(lineIssuesOf(response.diagnostics).map(({ code, line }) => `${code}:${line}`)).toEqual([
      "include/frontmatter:1",
    ]);
  });

  it("takes the config's and the top part's frontmatter settings for its rules", async () => {
    const { store, reads } = recordingStore({
      "household.journal": `#ledgerlib rule include/repeated error\ninclude a.journal\ninclude a.journal\ninclude missing.journal\n`,
      "a.journal": grocer("2024-01-01"),
    });
    const response = await orchestratorOver(store, {
      config: configWith({ "include/missing": "off" }),
    }).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, severity }) => `${code}:${severity}`),
    ).toEqual(["include/repeated:error"]);
    // Off changes what is reported only: the refused line still reads nothing.
    expect(reads).toEqual(["household.journal", "a.journal"]);
  });
});

describe("a store that cannot answer", () => {
  it("stops the request when resolveInclude rejects, listing every journal it names", async () => {
    const inner = createMemoryStore({
      "household.journal": topPart,
      "other.journal": opening,
    });
    const store: JournalStore = {
      ...inner,
      resolveInclude: () =>
        Promise.reject(new JournalStoreError("store/failed", "The example store is down.")),
    };
    const response = await orchestratorOver(store).validate({
      journals: [...household, { name: "other", address: "other.journal" }],
    });
    expect(response.ok).toBe(false);
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "store",
        code: "store/failed",
        subject: "household.journal",
        message: "The example store is down.",
      },
    ]);
    expect(response.journals.map(({ name }) => name)).toEqual(["household", "other"]);
  });

  it("stops the request when a part's read fails for the store's own reason", async () => {
    const inner = createMemoryStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        address === "parts/2024.journal"
          ? Promise.reject(new Error("disk on fire"))
          : inner.read(address),
    };
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      requestIssuesOf(response.diagnostics).map(({ code, subject, message }) => ({
        code,
        subject,
        message,
      })),
    ).toEqual([
      {
        code: "store/failed",
        subject: "parts/2024.journal",
        message:
          "Cannot read parts/2024.journal, which household.journal includes. Check that the journal store can read it, then try again.",
      },
    ]);
  });

  it("reports a part gone between resolving and reading at the line, and reads on", async () => {
    const inner = createMemoryStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const reasons = {
      "journal/missing": "include/missing",
      "journal/unreadable": "include/unreadable",
      "journal/address-refused": "include/not-allowed",
    } as const;
    for (const [storeCode, includeCode] of Object.entries(reasons)) {
      const store: JournalStore = {
        ...inner,
        read: (address) =>
          address === "parts/2024.journal"
            ? Promise.reject(new JournalStoreError(storeCode as keyof typeof reasons, "Gone."))
            : inner.read(address),
      };
      const response = await orchestratorOver(store).validate({ journals: household });
      expect(requestIssuesOf(response.diagnostics)).toEqual([]);
      expect(
        lineIssuesOf(response.diagnostics).map(
          ({ code, line, message }) => `${code}:${line}:${message}`,
        ),
      ).toEqual([`${includeCode}:5:Gone.`]);
    }
  });

  it("reports a resolution with no part as a missing part at the line", async () => {
    const inner = createMemoryStore({ "household.journal": topPart });
    const store: JournalStore = {
      ...inner,
      resolveInclude: () => Promise.resolve({ kind: "parts", addresses: [] }),
    };
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, line, message }) => ({
        code,
        line,
        message,
      })),
    ).toEqual([
      {
        code: "include/missing",
        line: 5,
        message: "The journal store resolved include parts/2024.journal to no part.",
      },
    ]);
  });

  it("stops the request when the store refuses a line for a reason ledgerlib does not know", async () => {
    const inner = createMemoryStore({ "household.journal": topPart });
    const store: JournalStore = {
      ...inner,
      resolveInclude: () =>
        Promise.resolve({
          kind: "refused",
          reason: "elsewhere",
          message: "Not here.",
        } as unknown as IncludeResolution),
    };
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "store",
        code: "store/failed",
        subject: "household.journal",
        message:
          'The journal store refused include parts/2024.journal for a reason ledgerlib does not know, "elsewhere". Check the journal store, then try again.',
      },
    ]);
  });

  it("reports a part that reads as another address than it resolved to as changed while read", async () => {
    const inner = createMemoryStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
      "parts/other.journal": grocer("2024-09-09"),
    });
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        inner.read(address === "parts/2024.journal" ? "parts/other.journal" : address),
    };
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, line, message }) => ({
        code,
        line,
        message,
      })),
    ).toEqual([
      {
        code: "include/unreadable",
        line: 5,
        message:
          "parts/2024.journal changed while it was being read, so this include line read nothing. Run the command again.",
      },
    ]);
  });
});

describe("the run result cache with parts", () => {
  it("answers again from the cache while nothing changed, and reads again when a part changes", async () => {
    const { store, reads } = recordingStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const orchestrator = orchestratorOver(store);
    const first = await orchestrator.balance({ journals: household });
    const again = await orchestrator.balance({ journals: household });
    expect(again.output).toBe(first.output);
    // Resolution and reading are redone on every request; only the run is reused.
    expect(reads.filter((address) => address === "parts/2024.journal")).toHaveLength(2);
    await store.write?.({
      address: "parts/2024.journal",
      text: grocer("2024-02-01").replace("10.00", "20.00"),
      expectedVersion: (await store.read("parts/2024.journal")).version,
    });
    const changed = await orchestrator.balance({
      journals: household,
      patterns: ["Expenses"],
    });
    expect(changed.output).toContain("20.00 SGD");
  });

  it("sees a new file a wildcard matches though no version changed", async () => {
    const { store } = recordingStore({
      "household.journal": "include parts/*.journal\n",
      "parts/a.journal": grocer("2024-01-01"),
    });
    const orchestrator = orchestratorOver(store);
    const before = await orchestrator.balance({
      journals: household,
      patterns: ["Expenses"],
    });
    expect(before.output).toContain("10.00 SGD");
    await store.write?.({
      address: "parts/b.journal",
      text: grocer("2024-02-01"),
      expectedVersion: null,
    });
    const after = await orchestrator.balance({
      journals: household,
      patterns: ["Expenses"],
    });
    expect(after.output).toContain("20.00 SGD");
  });

  it("sees a part's read refused for another reason though no version changed", async () => {
    const codes: ("journal/missing" | "journal/unreadable")[] = [
      "journal/missing",
      "journal/unreadable",
    ];
    const inner = createMemoryStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        address === "parts/2024.journal"
          ? Promise.reject(new JournalStoreError(codes.shift() ?? "journal/missing", "Gone."))
          : inner.read(address),
    };
    const orchestrator = orchestratorOver(store);
    const first = await orchestrator.validate({ journals: household });
    const second = await orchestrator.validate({ journals: household });
    expect(first.diagnostics.map(({ code }) => code)).toEqual(["include/missing"]);
    expect(second.diagnostics.map(({ code }) => code)).toEqual(["include/unreadable"]);
  });

  it("sees an include line refused for another reason though no part changed", async () => {
    const answers = ["first refusal", "second refusal"];
    const inner = createMemoryStore({
      "household.journal": "include x.journal\n",
    });
    const store: JournalStore = {
      ...inner,
      resolveInclude: () =>
        Promise.resolve({
          kind: "refused",
          reason: "missing",
          message: answers.shift() ?? "",
        }),
    };
    const orchestrator = orchestratorOver(store);
    const first = await orchestrator.validate({ journals: household });
    const second = await orchestrator.validate({ journals: household });
    expect(first.diagnostics[0]?.message).toBe("first refusal");
    expect(second.diagnostics[0]?.message).toBe("second refusal");
  });
});

describe("one address both a journal of the set and a part of another", () => {
  it("is read once per request, and is a part only where an include line reads it", async () => {
    const { store, reads } = recordingStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).validate({
      journals: [...household, { name: "year", address: "parts/2024.journal" }],
    });
    expect(response.diagnostics).toEqual([]);
    expect(reads).toEqual(["household.journal", "parts/2024.journal"]);
  });
});

describe("the response's journals with parts", () => {
  it("lists a journal's other parts once each, in the order first read, and none for a journal without parts", async () => {
    const parts = {
      "household.journal":
        "include parts/b.journal\ninclude parts/a.journal\ninclude parts/b.journal\n",
      "parts/a.journal": grocer("2024-01-01"),
      "parts/b.journal": grocer("2024-02-01"),
      "other.journal": opening,
    };
    const { store } = recordingStore(parts);
    const response = await orchestratorOver(store).validate({
      journals: [
        ...household,
        { name: "other", address: "other.journal" },
        { name: "text", source: opening },
      ],
    });
    expect(response.journals).toEqual([
      {
        name: "household",
        address: "household.journal",
        version: versionOfText(parts["household.journal"]),
        parts: [
          {
            address: "parts/b.journal",
            version: versionOfText(parts["parts/b.journal"]),
          },
          {
            address: "parts/a.journal",
            version: versionOfText(parts["parts/a.journal"]),
          },
        ],
      },
      {
        name: "other",
        address: "other.journal",
        version: versionOfText(opening),
      },
      { name: "text" },
    ]);
  });

  it("lists the parts read before a store failure stopped the request, and every journal the request names", async () => {
    const inner = createMemoryStore({
      "household.journal": "include parts/a.journal\ninclude parts/b.journal\n",
      "parts/a.journal": grocer("2024-01-01"),
      "parts/b.journal": grocer("2024-02-01"),
      "other.journal": opening,
    });
    const store: JournalStore = {
      ...inner,
      read: (address) =>
        address === "parts/b.journal"
          ? Promise.reject(new JournalStoreError("store/failed", "The example store is down."))
          : inner.read(address),
    };
    const response = await orchestratorOver(store).validate({
      journals: [...household, { name: "other", address: "other.journal" }],
    });
    expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual(["store/failed"]);
    expect(response.journals).toEqual([
      {
        name: "household",
        address: "household.journal",
        version: versionOfText("include parts/a.journal\ninclude parts/b.journal\n"),
        parts: [
          {
            address: "parts/a.journal",
            version: versionOfText(grocer("2024-01-01")),
          },
        ],
      },
      { name: "other", address: "other.journal" },
    ]);
  });
});

describe("one journal named two ways in one request", () => {
  it("is read once, under the canonical address the store answers", async () => {
    const inner = createMemoryStore({
      "household.journal": "include year.journal\n",
      "year.journal": part,
    });
    const reads: string[] = [];
    // A store that reads ./year.journal as the journal whose canonical address is year.journal.
    const store: JournalStore = {
      ...inner,
      read(address) {
        reads.push(address);
        return inner.read(address === "./year.journal" ? "year.journal" : address);
      },
    };
    const response = await orchestratorOver(store).validate({
      journals: [{ name: "year", address: "./year.journal" }, ...household],
    });
    expect(response.diagnostics).toEqual([]);
    expect(reads).toEqual(["./year.journal", "household.journal"]);
  });
});

describe("a write to a journal with include lines", () => {
  const lunch = {
    date: "2024-03-01",
    payee: "Example Cafe",
    postings: [
      {
        account: "Expenses:Food",
        amount: { quantity: "15.00", commodity: "SGD" },
      },
      { account: "Assets:Bank:Checking" },
    ],
  } as const;

  // With no part, an append writes the top part, a declaration goes where ledger
  // --pedantic needs it in whichever part that is, and assign_uuids writes the one part missing
  // uuids, refusing when several are.
  it("is written by every write method that names no part, in the part each one's rule chooses", async () => {
    const writes = {
      appendTransaction: { transaction: lunch },
      declareAccount: { account: "Expenses:Cafe" },
      declareCommodity: { commodity: "EUR" },
    } as const;
    for (const [method, fields] of Object.entries(writes)) {
      const { store } = recordingStore({
        "household.journal": topPart,
        "parts/2024.journal": part,
      });
      const write = orchestratorOver(store)[method as keyof typeof writes] as (
        request: object,
      ) => Promise<Response>;
      const response = await write({ journals: household, ...fields });
      expect({
        method,
        issues: requestIssuesOf(response.diagnostics),
        address: response.written?.address,
      }).toEqual({
        method,
        issues: [],
        address: "household.journal",
      });
      expect((await store.read("parts/2024.journal")).text).toBe(part);
    }
  });

  it("refuses assign_uuids with no part when several parts lack uuids, naming each", async () => {
    const { store } = recordingStore({
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).assignUuids({ journals: household });
    expect(requestIssuesOf(response.diagnostics)).toEqual([
      {
        on: "request",
        kind: "request",
        code: "request/part-required",
        subject: "assign_uuids",
        message:
          "Transactions without a uuid are in more than one part of household.journal: household.journal and parts/2024.journal. A write changes one part, so send assign_uuids once for each, naming it with part.",
      },
    ]);
    expect((await store.read("household.journal")).text).toBe(topPart);
  });

  it.each([
    {
      held: "as a part",
      second: { name: "main", address: "main.journal" },
    },
    {
      held: "as its top part at the same address",
      second: { name: "f2", address: "f.journal" },
    },
    {
      held: "as its top part by another spelling",
      second: { name: "f2", address: "./f.journal" },
    },
  ])(
    "is written by every write method, and checked with the change, when another journal of the request holds the focus journal $held",
    async ({ second }) => {
      const uuid = "00000000-0000-4000-8000-000000000007";
      const focusText = opening.replace("\n", `\n    ; UUID: ${uuid}\n`);
      const writes = {
        appendTransaction: { transaction: lunch },
        replaceTransaction: { uuid, transaction: lunch },
        declareAccount: { account: "Expenses:Cafe" },
        declareCommodity: { commodity: "EUR" },
        assignUuids: {},
      } as const;
      for (const [method, fields] of Object.entries(writes)) {
        const inner = createMemoryStore({
          "f.journal": focusText,
          "main.journal": "include f.journal\n",
        });
        // A store that reads ./f.journal as the journal whose canonical address is f.journal.
        const store: JournalStore = {
          ...inner,
          read: (address) => inner.read(address === "./f.journal" ? "f.journal" : address),
        };
        const write = orchestratorOver(store)[method as keyof typeof writes] as (
          request: object,
        ) => Promise<Response>;
        const response = await write({
          journals: [{ name: "f", address: "f.journal" }, second],
          ...fields,
        });
        expect({ method, issues: requestIssuesOf(response.diagnostics) }).toEqual({
          method,
          issues: [],
        });
        expect(response.written?.address).toBe("f.journal");
        expect(response.written?.changed).toBe(method !== "assignUuids");
      }
    },
  );

  it("is written when another journal reads the focus journal under the store's own spelling of its address", async () => {
    const inner = createMemoryStore({
      "f.journal": opening,
      "main.journal": "include f.journal\n",
    });
    const store: JournalStore = {
      ...inner,
      read: (address) => inner.read(address === "./f.journal" ? "f.journal" : address),
      write: (write) =>
        inner.write(write.address === "./f.journal" ? { ...write, address: "f.journal" } : write),
    };
    const response = await orchestratorOver(store).appendTransaction({
      journals: [
        { name: "f", address: "./f.journal" },
        { name: "main", address: "main.journal" },
      ],
      transaction: lunch,
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written?.address).toBe("./f.journal");
    expect((await store.read("f.journal")).text).toContain("Example Cafe");
  });

  it("answers a replayed append whose uuid is already in the journal as done", async () => {
    const uuid = "00000000-0000-4000-8000-000000000007";
    const written = `${opening.replace("\n", `\n    ; UUID: ${uuid}\n`)}\ninclude parts/2024.journal\n`;
    const { store } = recordingStore({
      "household.journal": written,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      uuid,
      transaction: {
        date: "2024-01-02",
        payee: "Opening",
        postings: [
          {
            account: "Assets:Bank:Checking",
            amount: { quantity: "100.00", commodity: "SGD" },
          },
          { account: "Equity:Opening" },
        ],
      },
    });
    expect(requestIssuesOf(response.diagnostics)).toEqual([]);
    expect(response.written).toEqual({
      address: "household.journal",
      version: versionOfText(written),
      changed: false,
    });
  });

  it.each([["!include parts/2024.journal"], ["include"]])(
    "refuses a journal whose only include line is %s, which is not followed, over its error",
    async (line) => {
      const { store } = recordingStore({
        "household.journal": `${opening}\n${line}\n`,
      });
      const response = await orchestratorOver(store).appendTransaction({
        journals: household,
        transaction: lunch,
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "journal/has-errors",
      ]);
    },
  );

  it("still writes a journal whose only include line sits in a comment block", async () => {
    const commented = `${opening}\ncomment\ninclude parts/2024.journal\nend comment\n`;
    const { store } = recordingStore({ "household.journal": commented });
    const response = await orchestratorOver(store).appendTransaction({
      journals: household,
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
  });

  // A write that creates its focus journal checks another journal of the request with the new part
  // its wildcard would read; the answer lists that journal's parts as they were read, before it.
  it("checks another journal of the request with the part a create adds to its wildcard", async () => {
    const { store, resolved } = recordingStore({
      "household.journal": `${opening}\ninclude parts/*.journal\n`,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: [{ name: "next", address: "parts/2025.journal" }, ...household],
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    expect(response.written?.address).toBe("parts/2025.journal");
    expect(response.journals[1]).toEqual({
      name: "household",
      address: "household.journal",
      version: versionOfText(`${opening}\ninclude parts/*.journal\n`),
      parts: [{ address: "parts/2024.journal", version: versionOfText(part) }],
    });
    // The other journal's include line is resolved again with the new part assumed present.
    expect(resolved).toEqual([
      "household.journal parts/*.journal",
      "household.journal parts/*.journal",
    ]);
    const after = await orchestratorOver(store).validate({ journals: household });
    expect(after.journals[0]?.parts?.map(({ address }) => address)).toEqual([
      "parts/2024.journal",
      "parts/2025.journal",
    ]);
  });

  it("reads another journal of a write's set with its parts", async () => {
    const { store, reads } = recordingStore({
      "focus.journal": opening,
      "household.journal": topPart,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).appendTransaction({
      journals: [{ name: "focus", address: "focus.journal" }, ...household],
      transaction: lunch,
    });
    expect(response.ok).toBe(true);
    expect(reads).toContain("parts/2024.journal");
  });
});

// A directive ledger reads as changing the entries after it, around or inside a part, must stop a
// write by default, or an entry written into a part could read in ledger under another account,
// year or name while the orchestrator's read-back passes. Each is an unclaimed directive, an error unless the
// config or the frontmatter sets the rule otherwise.
describe("directives that change how later entries read, around an include line", () => {
  it.each([
    ["year 2023", ["year"]],
    ["Y 2023", ["Y"]],
    ["alias Food=Expenses:Food", ["alias"]],
    ["A Assets:Bank:Checking", ["A"]],
    ["bucket Assets:Bank:Checking", ["bucket"]],
    ["apply account Personal", ["apply", "end"]],
    ["apply year 2023", ["apply", "end"]],
  ])("reads %s as an unclaimed directive, an error by default", async (line, keywords) => {
    const closing = line.startsWith("apply") ? "end apply\n" : "";
    const { store } = recordingStore({
      "household.journal": `${line}\n${opening}\ninclude parts/2024.journal\n${closing}`,
      "parts/2024.journal": part,
    });
    const response = await orchestratorOver(store).validate({ journals: household });
    expect(
      lineIssuesOf(response.diagnostics).map(({ code, severity, message }) => ({
        code,
        severity,
        message,
      })),
    ).toEqual(
      keywords.map((keyword) => ({
        code: "core/unclaimed-directive",
        severity: "error",
        message: `No plugin claims the directive "${keyword}"`,
      })),
    );
  });
});
