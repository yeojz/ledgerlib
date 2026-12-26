import { createHost, journalTablesKey, parse } from "@ledgerlib/core";
import type { SpanIssue, Plugin, TransactionView } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { accountTreeKey, accountsPlugin } from "./accounts.js";
import type { AccountTree } from "./accounts.js";
import { journalSetOf } from "../../../core/test-support/journal-set.js";

type RuleSettings = Parameters<typeof createHost>[0]["rules"];

function run(source: string, rules?: RuleSettings) {
  const parsed = parse(source);
  const host = createHost({ plugins: [accountsPlugin], ...(rules ? { rules } : {}) });
  return host.run(journalSetOf(parsed));
}

async function treeOf(source: string): Promise<AccountTree> {
  return (await run(source)).use(accountTreeKey);
}

function postings(...accounts: readonly string[]): string {
  const lines = accounts.map((account) => `    ${account}  1 USD`);
  return ["2024-01-01 Example", ...lines, ""].join("\n");
}

const undeclaredMessage = (account: string): string =>
  `The account "${account}" is used but never declared. Add "account ${account}" above its first use, or check the account name for a typo.`;

const declaredBelowMessage = (account: string): string =>
  `The account "${account}" is used before its declaration. Move "account ${account}" above its first use: ledger reads a declaration only for what follows it.`;

const walkNames = (tree: AccountTree): readonly string[] =>
  tree.walk().map((treeAccount) => treeAccount.fullName);

const byCode = (diagnostics: readonly SpanIssue[]) =>
  diagnostics.filter((found) => found.code === "accounts/undeclared-account");

describe("account tree structure", () => {
  it("creates intermediate parents for a deep account", async () => {
    const tree = await treeOf(postings("Assets:Bank:Checking"));
    expect(walkNames(tree)).toEqual(["Assets", "Assets:Bank", "Assets:Bank:Checking"]);
  });

  it("links parents and children and names the root with empty strings", async () => {
    const tree = await treeOf(postings("Assets:Bank:Checking"));
    expect(tree.root.name).toBe("");
    expect(tree.root.fullName).toBe("");
    expect(tree.root.parent).toBeUndefined();
    const bank = tree.find("Assets:Bank");
    expect(bank?.name).toBe("Bank");
    expect(bank?.parent).toBe(tree.find("Assets"));
    expect(bank?.children.map((child) => child.name)).toEqual(["Checking"]);
    expect(tree.find("Assets")?.parent).toBe(tree.root);
  });

  it("returns undefined for an unknown account", async () => {
    const tree = await treeOf(postings("Assets:Bank"));
    expect(tree.find("Assets:Cash")).toBeUndefined();
    expect(tree.find("")).toBe(tree.root);
  });

  it("includes accounts that appear only in a declaration", async () => {
    const tree = await treeOf("account Expenses:Food\n\n" + postings("Assets:Bank"));
    expect(walkNames(tree)).toEqual(["Assets", "Assets:Bank", "Expenses", "Expenses:Food"]);
  });

  it("adds one tree account per account however many postings use it", async () => {
    const tree = await treeOf(postings("Assets:Bank", "Assets:Bank") + postings("Assets:Bank"));
    expect(walkNames(tree)).toEqual(["Assets", "Assets:Bank"]);
  });
});

describe("account tree declarations", () => {
  it("attaches the declaration to the account it names exactly", async () => {
    const tree = await treeOf("account Assets:Bank\n\n" + postings("Assets:Bank:Checking"));
    expect(tree.find("Assets:Bank")?.declaration?.keyword).toBe("account");
    expect(tree.find("Assets:Bank")?.declaration?.argument).toBe("Assets:Bank");
    expect(tree.find("Assets")?.declaration).toBeUndefined();
    expect(tree.find("Assets:Bank:Checking")?.declaration).toBeUndefined();
  });

  it("keeps the first declaration when an account is declared twice", async () => {
    const source = "account Assets:Bank\n  note first\n\naccount Assets:Bank\n  note second\n";
    const parsed = parse(source);
    const { tables } = parsed;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    const tree = result.use(accountTreeKey);
    const [first] = result.use(journalTablesKey).directives("account");
    // A declaration is a view, made anew on each read, so it is the first directive by row.
    expect(tree.find("Assets:Bank")?.declaration?.row).toBe(first?.row);
    expect(tree.find("Assets:Bank")?.declaration?.start).toBe(tables.entries[0]?.start);
    expect(tree.find("Assets:Bank")?.declaration?.end).toBe(tables.entries[0]?.end);
  });

  it("keeps the first declaration of each name and skips an empty name", async () => {
    const source = [
      "account Assets:Bank:Checking  ; first",
      "account",
      "account Assets:Bank:Checking  ; second",
      "account :Deposits",
      "",
    ].join("\n");
    const tree = await treeOf(source);
    const declared = tree
      .walk()
      .flatMap((treeAccount) => (treeAccount.declaration ? [treeAccount.fullName] : []));
    expect(declared).toEqual([":Deposits", "Assets:Bank:Checking"]);
    const first = tree.find("Assets:Bank:Checking")?.declaration;
    expect(first?.comments.map((comment) => comment.body)).toEqual(["first"]);
    expect(tree.find("")?.declaration).toBeUndefined();
  });

  it("declares an account whose directive carries a trailing comment", async () => {
    const tree = await treeOf("account Assets:Bank  ; note\n");
    expect(tree.find("Assets:Bank")?.declaration?.argument).toBe("Assets:Bank");
  });

  it("does not report core/unclaimed-directive for account directives", async () => {
    expect((await run("account Assets:Bank\n")).diagnostics).toEqual([]);
  });
});

describe("account tree ordering", () => {
  it("orders siblings by code unit as ledger balance does", async () => {
    const tree = await treeOf(
      postings(
        "Zed",
        "apple",
        "Expenses:ab",
        "Expenses:a",
        "Expenses:a-b",
        "Expenses:_x",
        "Expenses:B",
        "Expenses:2",
        "Expenses:10",
        "Assets:bank",
        "Assets:Bank Fees",
        "Assets:Bank:Z",
        "Assets:Bank",
      ),
    );
    expect(walkNames(tree)).toEqual([
      "Assets",
      "Assets:Bank",
      "Assets:Bank:Z",
      "Assets:Bank Fees",
      "Assets:bank",
      "Expenses",
      "Expenses:10",
      "Expenses:2",
      "Expenses:B",
      "Expenses:_x",
      "Expenses:a",
      "Expenses:a-b",
      "Expenses:ab",
      "Zed",
      "apple",
    ]);
  });

  it("walks depth first in pre-order and excludes the root", async () => {
    const tree = await treeOf(postings("B:Child", "A:Child:Leaf", "A:Other"));
    expect(walkNames(tree)).toEqual(["A", "A:Child", "A:Child:Leaf", "A:Other", "B", "B:Child"]);
    expect(tree.root.children.map((child) => child.name)).toEqual(["A", "B"]);
  });
});

describe("undeclared-account rule", () => {
  const source = [
    "account Assets:Bank",
    "",
    "2024-01-01 First",
    "    Assets:Bank  -5 USD",
    "    Expenses:Food  5 USD",
    "",
    "2024-01-02 Second",
    "    Assets:Bank  -5 USD",
    "    Expenses:Food  5 USD",
    "",
  ].join("\n");

  it("is off by default", async () => {
    expect((await run(source)).diagnostics).toEqual([]);
  });

  it("reports at error severity when configured", async () => {
    const found = byCode(
      (await run(source, { "accounts/undeclared-account": "error" })).diagnostics,
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("error");
    expect(found[0]?.message).toBe(
      'The account "Expenses:Food" is used but never declared. Add "account Expenses:Food" above its first use, or check the account name for a typo.',
    );
  });

  it("reports at warning severity when configured", async () => {
    const found = byCode(
      (await run(source, { "accounts/undeclared-account": "warning" })).diagnostics,
    );
    expect(found.map((item) => item.severity)).toEqual(["warning"]);
  });

  it("points at the first posting that uses the account", async () => {
    const parsed = parse(source);
    const { tables } = parsed;
    const first = tables.entries.find(
      (entry): entry is TransactionView => entry.kind === "transaction",
    );
    const firstPosting = first?.postings.find((posting) => posting.account === "Expenses:Food");
    const result = await createHost({
      plugins: [accountsPlugin],
      rules: { "accounts/undeclared-account": "error" },
    }).run(journalSetOf(parsed));
    const found = byCode(result.diagnostics);
    expect(found[0]?.span).toEqual(
      firstPosting === undefined ? undefined : { start: firstPosting.start, end: firstPosting.end },
    );
  });

  it("reports each undeclared account once", async () => {
    const result = await run(postings("A:One", "B:Two", "A:One"), {
      "accounts/undeclared-account": "error",
    });
    const found = byCode(result.diagnostics);
    expect(found.map((item) => item.message)).toEqual([
      undeclaredMessage("A:One"),
      undeclaredMessage("B:Two"),
    ]);
  });

  it("reports a declaration that appears after the posting", async () => {
    const later = postings("Assets:Bank") + "\naccount Assets:Bank\n";
    const found = byCode(
      (await run(later, { "accounts/undeclared-account": "error" })).diagnostics,
    );
    expect(found.map((item) => item.message)).toEqual([declaredBelowMessage("Assets:Bank")]);
  });

  it("reports only the uses before a declaration placed between them", async () => {
    const between = [postings("Assets:Bank"), "account Assets:Bank", "", postings("Assets:Bank")];
    const parsed = parse(between.join("\n"));
    const { tables } = parsed;
    const [first] = tables.entries.filter(
      (entry): entry is TransactionView => entry.kind === "transaction",
    );
    const result = await createHost({
      plugins: [accountsPlugin],
      rules: { "accounts/undeclared-account": "error" },
    }).run(journalSetOf(parsed));
    const found = byCode(result.diagnostics);
    expect(found.map((item) => item.message)).toEqual([declaredBelowMessage("Assets:Bank")]);
    expect(found[0]?.span).toEqual({
      start: first?.postings[0]?.start,
      end: first?.postings[0]?.end,
    });
  });

  it("accepts every use below the first of several declarations", async () => {
    const twice = ["account Assets:Bank", "", postings("Assets:Bank"), "account Assets:Bank", ""];
    const result = await run(twice.join("\n"), { "accounts/undeclared-account": "error" });
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps the first declaration in the tree when it sits below the use", async () => {
    const later = postings("Assets:Bank") + "\naccount Assets:Bank\n";
    const tree = await treeOf(later);
    expect(tree.find("Assets:Bank")?.declaration?.argument).toBe("Assets:Bank");
  });

  it("does not check intermediate parents or accept a declaration of a parent", async () => {
    const result = await run("account Assets\n\n" + postings("Assets:Bank:Checking"), {
      "accounts/undeclared-account": "error",
    });
    const found = byCode(result.diagnostics);
    expect(found.map((item) => item.message)).toEqual([undeclaredMessage("Assets:Bank:Checking")]);
  });
});

describe("unrun-assert and unrun-check rules", () => {
  const source = ["account Expenses:Food", '    assert commodity == "USD"', ""].join("\n");

  it("refuses an assert line under an account declaration as an error", async () => {
    const parsed = parse(source);
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "accounts/unrun-assert",
        message:
          'This "assert" line is not run: ledgerlib does not evaluate it, while ledger refuses the journal when it is false. Check the journal with ledger, then turn off accounts/unrun-assert in the config file.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });

  it("warns on a check line and leaves other lines alone", async () => {
    const result = await run(
      ["account Expenses:Food", "    note groceries", '    check commodity == "USD"', ""].join(
        "\n",
      ),
    );
    expect(
      result.diagnostics.map(({ severity, code, message }) => [severity, code, message]),
    ).toEqual([
      [
        "warning",
        "accounts/unrun-check",
        'This "check" line is not run: ledgerlib does not evaluate it, while ledger warns when it is false. Check the journal with ledger, then turn off accounts/unrun-check in the config file.',
      ],
    ]);
  });

  it("turns check lines off without touching assert lines", async () => {
    const both = [
      "account Expenses:Food",
      '    check commodity == "USD"',
      '    assert commodity == "USD"',
      "",
    ];
    const result = await run(both.join("\n"), { "accounts/unrun-check": "off" });
    expect(result.diagnostics.map(({ severity, code }) => [severity, code])).toEqual([
      ["error", "accounts/unrun-assert"],
    ]);
  });

  it("can turn off assert lines through host rules", async () => {
    expect((await run(source, { "accounts/unrun-assert": "off" })).diagnostics).toEqual([]);
  });
});

describe("account-alias rule", () => {
  const source = ["account Assets:Bank:Checking", "    alias checking", ""].join("\n");

  it("refuses an alias line under an account declaration", async () => {
    const parsed = parse(source);
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "accounts/account-alias",
        message:
          'ledger reads a posting to "checking" as a posting to "Assets:Bank:Checking" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write "Assets:Bank:Checking" where postings write "checking", or declare "account checking" if it is an account of its own.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });

  it("adds no comment note to a payee pattern holding a ;", async () => {
    const result = await run(["account Expenses:Food", "    payee Shop;Cafe", ""].join("\n"));
    expect(result.diagnostics.map((found) => found.message)).toEqual([
      'ledger moves a posting to an account ending in "Unknown" to "Expenses:Food" because of this line, when its transaction\'s payee matches "Shop;Cafe", and ledgerlib does not apply payee lines, so the two would report different balances. Remove the line, then write "Expenses:Food" in place of the Unknown account.',
    ]);
  });

  it("quotes an alias with its comment, as ledger reads it", async () => {
    const result = await run(
      ["account Assets:Bank:Checking", "    alias checking  ; old name", ""].join("\n"),
    );
    expect(result.diagnostics.map((found) => found.message)).toEqual([
      'ledger reads a posting to "checking  ; old name" as a posting to "Assets:Bank:Checking" because of this line, and ledgerlib does not apply aliases, so the two would report different balances. Remove the line, then write "Assets:Bank:Checking" where postings write "checking  ; old name", or declare "account checking  ; old name" if it is an account of its own. ledger reads everything after "alias" on this line, comments included, as its argument, so move a comment to a line of its own.',
    ]);
  });

  it("leaves a note line alone", async () => {
    const result = await run(["account Assets:Bank:Checking", "    note savings", ""].join("\n"));
    expect(result.diagnostics).toEqual([]);
  });

  it("leaves ALIAS, Payee and VALUE lines alone, as ledger does not read them", async () => {
    const lines = ["    ALIAS checking", "    Payee Grocer", "    VALUE 5 USD", "    Value 5 USD"];
    const result = await run(["account Assets:Bank:Checking", ...lines, ""].join("\n"));
    expect(result.diagnostics).toEqual([]);
  });
});

describe("account-payee rule", () => {
  it("refuses a payee line under an account declaration", async () => {
    const parsed = parse(["account Expenses:Food", "    payee Grocer", ""].join("\n"));
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "accounts/account-payee",
        message:
          'ledger moves a posting to an account ending in "Unknown" to "Expenses:Food" because of this line, when its transaction\'s payee matches "Grocer", and ledgerlib does not apply payee lines, so the two would report different balances. Remove the line, then write "Expenses:Food" in place of the Unknown account.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });
});

describe("account-value rule", () => {
  it("refuses a value line under an account declaration", async () => {
    const parsed = parse(["account Assets:Brokerage", "    value 5 USD", ""].join("\n"));
    const { tables } = parsed;
    const directive = tables.entries[0];
    const line = directive?.kind === "directive" ? directive.body[0] : undefined;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "accounts/account-value",
        message:
          'ledger values every commodity posted to "Assets:Brokerage" by the expression "5 USD" per unit under -V and -X because of this line, instead of by prices, and ledgerlib values only by prices, so the two would report different values. Remove the line; the usual way to value a commodity in ledgerlib is a "P" line, which applies to every holding of it.',
        span: { start: line?.start, end: line?.end },
        journal: "main",
      },
    ]);
  });
});

describe("missing-account-name rule", () => {
  it.each(["account\n", "account ; comment\n"])("reports %j as an error", async (source) => {
    const parsed = parse(source);
    const { tables } = parsed;
    const result = await createHost({ plugins: [accountsPlugin] }).run(journalSetOf(parsed));
    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "accounts/missing-account-name",
        message: 'An "account" directive needs an account name. Write it as "account Assets:Bank".',
        span: { start: tables.entries[0]?.start, end: tables.entries[0]?.end },
        journal: "main",
      },
    ]);
  });

  it("leaves the root in place and adds no nameless account", async () => {
    const tree = await treeOf("account\n\n" + postings("Assets:Bank"));
    expect(tree.find("")).toBe(tree.root);
    expect(walkNames(tree)).toEqual(["Assets", "Assets:Bank"]);
  });
});

describe("account tree empty segments", () => {
  it("keeps a leading colon in the full name", async () => {
    const tree = await treeOf(postings(":A", "Equity"));
    expect(walkNames(tree)).toEqual(["", ":A", "Equity"]);
    expect(tree.find(":A")?.name).toBe("A");
    expect(tree.find(":A")?.parent?.name).toBe("");
    expect(tree.find("A")).toBeUndefined();
    expect(tree.find("")).toBe(tree.root);
  });

  it("keeps :A and A as separate accounts", async () => {
    const tree = await treeOf(postings(":A", "A", "Equity"));
    expect(walkNames(tree)).toEqual(["", ":A", "A", "Equity"]);
    expect(tree.find(":A")).not.toBe(tree.find("A"));
    expect(tree.find("A")?.parent).toBe(tree.root);
    expect(tree.find("")).toBe(tree.root);
  });

  it("keeps an empty middle segment", async () => {
    const tree = await treeOf(postings("A::B", "A:B"));
    expect(walkNames(tree)).toEqual(["A", "A:", "A::B", "A:B"]);
    expect(tree.find("A::B")?.name).toBe("B");
    expect(tree.find("A::B")?.parent).toBe(tree.find("A:"));
    expect(tree.find("A:B")?.parent).toBe(tree.find("A"));
    expect(tree.find("")).toBe(tree.root);
  });

  it("keeps a trailing colon", async () => {
    const tree = await treeOf(postings("A:"));
    expect(walkNames(tree)).toEqual(["A", "A:"]);
    expect(tree.find("A:")?.name).toBe("");
    expect(tree.find("")).toBe(tree.root);
  });
});

const reportedNameOf = async (account: string): Promise<string | undefined> =>
  (await treeOf(postings(account, "Equity"))).find(account)?.reportedName;

describe("account tree reported names", () => {
  it("is the full name when no segment is empty", async () => {
    expect(await reportedNameOf("Assets:Bank:Checking")).toBe("Assets:Bank:Checking");
  });

  it("drops an empty first segment", async () => {
    expect(await reportedNameOf(":Lead")).toBe("Lead");
  });

  it("drops empty middle segments", async () => {
    expect(await reportedNameOf("Aa:::Cc")).toBe("Aa:Cc");
  });

  it("keeps an empty last segment but drops the empty ones above it", async () => {
    expect(await reportedNameOf("Tail::")).toBe("Tail:");
  });

  it("is empty for an account made only of empty segments", async () => {
    expect(await reportedNameOf("::")).toBe("");
  });

  it("is empty for the root", async () => {
    expect((await treeOf(postings("Equity"))).root.reportedName).toBe("");
  });
});

describe("account tree depth", () => {
  it("builds and walks a tree 5000 levels deep", async () => {
    const depth = 5000;
    const segments = Array.from({ length: depth }, (_, level) => `L${level}`);
    const tree = await treeOf(postings(segments.join(":")));
    const walked = walkNames(tree);
    expect(walked).toHaveLength(depth);
    expect(walked[0]).toBe("L0");
    expect(walked[depth - 1]).toBe(segments.join(":"));
  });
});

describe("account tree breadth", () => {
  it("builds and walks 150000 sibling accounts", async () => {
    const count = 150_000;
    const names = Array.from({ length: count }, (_, position) => `S${position}`);
    const lines = names.map((name) => `    ${name}  1 USD`);
    const tree = await treeOf(["2024-01-01 Example", ...lines, ""].join("\n"));
    const walked = walkNames(tree);
    expect(walked).toHaveLength(count);
    expect(walked[0]).toBe("S0");
    expect(tree.find("S149999")?.name).toBe("S149999");
  }, 20_000);
});

// Counts the tree lookups validate makes, by wrapping the tree accounts provides.
function countingAccounts(): { readonly plugin: Plugin; readonly finds: () => number } {
  let finds = 0;
  const plugin: Plugin = {
    ...accountsPlugin,
    annotate: (context) =>
      accountsPlugin.annotate?.({
        ...context,
        provide: (key, value) => {
          const tree = value as AccountTree;
          context.provide(key, {
            ...tree,
            find: (fullName: string) => {
              finds += 1;
              return tree.find(fullName);
            },
          } as typeof value);
        },
      }),
  };
  return { plugin, finds: () => finds };
}

describe("undeclared-account rule's lookups", () => {
  it("looks each name up once, declared or not, with the same diagnostics", async () => {
    const source = [
      "account Assets:Bank:Checking",
      "",
      postings("Assets:Bank:Checking", "Expenses:Food"),
      postings("Assets:Bank:Checking", "Expenses:Food"),
      postings("Assets:Bank:Checking", "Expenses:Food"),
      "account Expenses:Food",
      "",
      postings("Assets:Bank:Checking", "Expenses:Food"),
    ].join("\n");
    const counting = countingAccounts();
    const rules = { "accounts/undeclared-account": "error" } as const;
    const parsed = parse(source);
    const result = await createHost({ plugins: [counting.plugin], rules }).run(
      journalSetOf(parsed),
    );
    expect(byCode(result.diagnostics)).toEqual(byCode((await run(source, rules)).diagnostics));
    expect(byCode(result.diagnostics).map((found) => found.message)).toEqual([
      declaredBelowMessage("Expenses:Food"),
    ]);
    // Two names, each looked up once, however many postings name it.
    expect(counting.finds()).toBe(2);
  });
});

// Observed on ledger 3.4.1: --pedantic refuses an undeclared account in a periodic posting as
// in a transaction's, and reads a declaration only for what follows it, whichever entry that is.
describe("undeclared-account rule over periodic transactions", () => {
  const strict = { "accounts/undeclared-account": "error" } as const;
  const budget = ["~ monthly", "    Expenses:Food  5 USD", "    Assets:Bank", ""];
  const spend = ["2024-01-02 Example", "    Expenses:Food  5 USD", "    Assets:Bank", ""];

  it("reports an account used only in a periodic transaction, at its posting", async () => {
    const source = ["account Assets:Bank", "", ...budget].join("\n");
    const found = byCode((await run(source, strict)).diagnostics);
    expect(found.map((item) => item.message)).toEqual([undeclaredMessage("Expenses:Food")]);
    expect(source.slice(found[0]?.span.start, found[0]?.span.end)).toBe(
      "    Expenses:Food  5 USD\n",
    );
  });

  it("reports an account first used in a periodic transaction above its declaration", async () => {
    const source = [
      "account Assets:Bank",
      "",
      ...budget,
      "account Expenses:Food",
      "",
      ...spend,
    ].join("\n");
    const found = byCode((await run(source, strict)).diagnostics);
    expect(found.map((item) => item.message)).toEqual([declaredBelowMessage("Expenses:Food")]);
    expect(source.slice(found[0]?.span.start, found[0]?.span.end)).toBe(
      "    Expenses:Food  5 USD\n",
    );
  });

  it("reports once, at the first use, when a transaction uses the account first", async () => {
    const source = ["account Assets:Bank", "", ...spend, ...budget].join("\n");
    const found = byCode((await run(source, strict)).diagnostics);
    expect(found).toHaveLength(1);
    expect(found[0]?.span.start).toBe(source.indexOf("    Expenses:Food"));
  });

  it("reports nothing when every account is declared above its periodic posting", async () => {
    const source = ["account Assets:Bank", "account Expenses:Food", "", ...budget].join("\n");
    expect(byCode((await run(source, strict)).diagnostics)).toEqual([]);
  });

  it("keeps an account used only in a periodic transaction out of the account tree", async () => {
    const tree = await treeOf(["account Assets:Bank", "", ...budget].join("\n"));
    expect(walkNames(tree)).toEqual(["Assets", "Assets:Bank"]);
  });
});
