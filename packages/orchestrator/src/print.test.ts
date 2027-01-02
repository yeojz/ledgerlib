import { describe, expect, it } from "vitest";
import { builtinConfig } from "./config/builtin-plugins.js";
import { createOrchestrator } from "./create-orchestrator.js";
import { createMemoryStore } from "@ledgerlib/store";
import type { JournalInput, PrintRequest } from "./types.js";
import { requestIssuesOf } from "./diagnostics.js";

const fixedClock = new Date(2025, 0, 2, 3, 4, 5);

function orchestratorOver(journals: Readonly<Record<string, string>>) {
  return createOrchestrator({
    store: createMemoryStore(journals),
    config: builtinConfig,
    now: () => fixedClock,
  });
}

const grocer =
  "2024-01-05 Example Grocer\n    Expenses:Food    USD 20.00\n    Assets:Bank:Checking\n";
const cafe = "2024-01-20 Example Cafe\n    Expenses:Food  USD 3.50\n    Assets:Bank:Checking\n";
const rail =
  "2024-02-10 Example Rail\n    Expenses:Transport  USD 5.00\n    Assets:Bank:Checking\n";

const parted = {
  "household.journal": [
    "#ledgerlib plugin uses accounts",
    "; Example household journal",
    "account Assets:Bank:Checking",
    "",
    grocer,
    "include parts/2024-01.journal",
    "",
    rail,
  ].join("\n"),
  "parts/2024-01.journal": `; January\n\n${cafe}`,
};

const household: readonly [JournalInput] = [{ name: "household", address: "household.journal" }];

describe("the orchestrator's print", () => {
  it("prints the focus journal's transactions in spliced file order, without include lines or frontmatter", async () => {
    const response = await orchestratorOver(parted).print({ journals: household });
    expect(response).toMatchObject({ ok: true, command: "print", diagnostics: [] });
    expect(response.output).toBe([grocer, cafe, rail].join("\n"));
  });

  it("gives a printed transaction row for each transaction it prints, naming it by uuid alone", async () => {
    const response = await orchestratorOver(parted).print({
      journals: household,
      patterns: ["Food"],
    });
    expect(response.output).toBe([grocer, cafe].join("\n"));
    expect(response.rows).toEqual([
      {
        kind: "printed-transaction",
        uuid: null,
        date: "2024-01-05",
        payee: "Example Grocer",
        postings: [
          { account: "Expenses:Food", amount: { commodity: "USD", quantity: "20.00" } },
          { account: "Assets:Bank:Checking" },
        ],
        beyondFields: [],
        lostOnReplace: [],
      },
      {
        kind: "printed-transaction",
        uuid: null,
        date: "2024-01-20",
        payee: "Example Cafe",
        postings: [
          { account: "Expenses:Food", amount: { commodity: "USD", quantity: "3.50" } },
          { account: "Assets:Bank:Checking" },
        ],
        beyondFields: [],
        lostOnReplace: [],
      },
    ]);
  });

  it("gives the fields of the transactions listing's rows, whose place a program finds by uuid there", async () => {
    const orchestrator = orchestratorOver(parted);
    const listed = await orchestrator.transactions({ journals: household });
    const printed = await orchestrator.print({ journals: household });
    expect(listed.rows).toHaveLength(3);
    expect(printed.rows).toEqual(
      (listed.rows ?? []).map((row) => {
        const {
          kind: _kind,
          address: _address,
          line: _line,
          includedFrom: _includedFrom,
          ...fields
        } = row as Readonly<Record<string, unknown>>;
        return { kind: "printed-transaction", ...fields };
      }),
    );
  });

  it("selects by payee, by date and as written with raw", async () => {
    const orchestrator = orchestratorOver(parted);
    expect((await orchestrator.print({ journals: household, payees: ["Rail"] })).output).toBe(rail);
    expect(
      (await orchestrator.print({ journals: household, begin: "2024-01-06", end: "2024-02-10" }))
        .output,
    ).toBe(cafe);
    expect(
      (await orchestrator.print({ journals: household, period: "2024-02", raw: true })).output,
    ).toBe(rail);
  });

  it("lays out each transaction in the style the journal declares, and as written with raw", async () => {
    const styled = {
      "styled.journal": [
        "#ledgerlib option format indent 2",
        "",
        "2024-01-05 Example Grocer",
        "    Expenses:Food    USD 20.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
    };
    const journals: readonly [JournalInput] = [{ name: "styled", address: "styled.journal" }];
    const orchestrator = orchestratorOver(styled);
    expect((await orchestrator.print({ journals })).output).toBe(
      "2024-01-05 Example Grocer\n  Expenses:Food  USD 20.00\n  Assets:Bank:Checking\n",
    );
    expect((await orchestrator.print({ journals, raw: true })).output).toBe(
      "2024-01-05 Example Grocer\n    Expenses:Food    USD 20.00\n    Assets:Bank:Checking\n",
    );
  });

  it("names a journal posting's account as written, and matches patterns against it", async () => {
    const journals = {
      "personal.journal": [
        "#ledgerlib plugin uses journal-references",
        "",
        "account Assets:Shared:Household",
        "    ; journal: household",
        "",
        "2026-01-02 Contribution",
        "    Assets:Shared:Household  100 SGD",
        "    Assets:Bank:Checking",
        "",
      ].join("\n"),
      "household.journal": [
        "#ledgerlib plugin uses journal-references",
        "",
        "account Equity:Contributions:Personal",
        "    ; journal: personal",
        "",
        "2026-01-02 Contribution",
        "    Assets:Bank:Checking  100 SGD",
        "    Equity:Contributions:Personal",
        "",
      ].join("\n"),
    };
    const set: readonly [JournalInput, ...JournalInput[]] = [
      { name: "personal", address: "personal.journal" },
      { name: "household", address: "household.journal" },
    ];
    const orchestrator = orchestratorOver(journals);
    const contribution =
      "2026-01-02 Contribution\n    Assets:Shared:Household  100 SGD\n    Assets:Bank:Checking\n";
    expect(
      (await orchestrator.balance({ journals: set, patterns: ["Contributions"] })).output,
    ).toContain("Assets:Shared:Household:@:Equity:Contributions:Personal");
    expect((await orchestrator.print({ journals: set })).output).toBe(contribution);
    expect((await orchestrator.print({ journals: set, patterns: ["Household$"] })).output).toBe(
      contribution,
    );
    expect(
      (await orchestrator.print({ journals: set, patterns: ["Equity:Contributions"] })).output,
    ).toBe("");
  });

  it.each([
    [{ interval: "monthly" }, "The print report has no intervals"],
    [{ depth: 2 }, "it does not take --depth"],
    [{ sort: "date" }, "it does not take -S or --sort"],
    [{ market: true }, "it does not take -V, -X, -B or --now"],
    [{ flat: true }, 'The print report does not take "--flat"'],
  ])("refuses %j as a request issue", async (fields, message) => {
    const request = { journals: household, ...fields } as PrintRequest;
    const response = await orchestratorOver(parted).print(request);
    expect(response).toMatchObject({ ok: false, command: "print" });
    expect(requestIssuesOf(response.diagnostics)).toHaveLength(1);
    expect(requestIssuesOf(response.diagnostics)[0]).toMatchObject({
      code: "request/invalid",
      subject: "print",
    });
    expect(requestIssuesOf(response.diagnostics)[0]?.message).toContain(message);
  });

  it("refuses raw that is not true or false", async () => {
    const request = { journals: household, raw: "yes" } as unknown as PrintRequest;
    const response = await orchestratorOver(parted).print(request);
    expect(requestIssuesOf(response.diagnostics)).toMatchObject([
      { code: "request/invalid", message: "The raw option must be true or false." },
    ]);
  });

  it("answers with no output when the journal has an error", async () => {
    const response = await orchestratorOver({
      "bad.journal":
        "2024-01-05 Example Shop\n    Expenses:Food  USD 1.00\n    Assets:Cash  USD 2.00\n",
    }).print({ journals: [{ name: "bad", address: "bad.journal" }] });
    expect(response.ok).toBe(false);
    expect(response.output).toBeUndefined();
  });
});
