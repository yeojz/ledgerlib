import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, journalTablesKey, locate, parse } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { journalSetOf } from "../../core/test-support/journal-set.js";
import {
  accountTreeKey,
  accountsPlugin,
  assignUuids,
  balancedAmountsKey,
  balancePlugin,
  balancingPlugin,
  commoditiesPlugin,
  journalReferencesKey,
  journalReferencesPlugin,
  lotsPlugin,
  pricesPlugin,
  summariseBalances,
  balanceQuery,
  tagsPlugin,
  transactionUuidsKey,
  uuidPlugin,
} from "../src/index.js";
import { instrumentsPlugin } from "../src/instruments/instruments.js";
import { compareBalances } from "./compare-balances.js";
import { readLedgerBalances, totalOfLedgerBalances } from "./ledger-balance.js";

const uuidDirectory = join(import.meta.dirname, "fixtures/uuid");
const taggedPath = join(uuidDirectory, "tagged.journal");
const untaggedPath = join(uuidDirectory, "untagged.journal");
const typedPath = join(uuidDirectory, "typed.journal");
const uuidLine = /^[ \t]+; uuid:.*\n/im;
const uuidNote = /[ \t]+; uuid:[^\n]*$/im;
const tagDeclaration = /^tag uuid\n/im;
// ledger's `xact.beg_line` (the transaction's first line) is used because `beg_line` alone gives the posting's line.
const uuidByTransactionLine = '%(xact.beg_line) %(tag("uuid"))\n';
const reportCommands = ["bal", "reg"] as const;

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

// The orchestrator's built-in list lives above this package, so the same plugins are listed here.
const host = createHost({
  plugins: [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    journalReferencesPlugin,
    pricesPlugin,
    balancePlugin,
    lotsPlugin,
    instrumentsPlugin,
    tagsPlugin,
    uuidPlugin,
  ],
});

function withoutUuids(source: string): string {
  return source
    .replaceAll(new RegExp(uuidLine, "gim"), "")
    .replaceAll(new RegExp(uuidNote, "gim"), "");
}

function withTemporaryJournal(source: string, body: (path: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "ledgerlib-uuid-"));
  try {
    const path = join(directory, "journal.journal");
    writeFileSync(path, source);
    body(path);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

type UuidByLine = ReadonlyMap<number, string>;

function ledgerUuids(path: string): UuidByLine {
  const output = runCommand("ledger", ["-f", path, "reg", "--format", uuidByTransactionLine]);
  const uuids = new Map<number, string>();
  for (const row of output.split("\n")) {
    const separator = row.indexOf(" ");
    if (separator > 0) {
      uuids.set(Number(row.slice(0, separator)), row.slice(separator + 1));
    }
  }
  return uuids;
}

async function ledgerlibRun(source: string) {
  return { result: await host.run(journalSetOf(parse(source))) };
}

async function ledgerlibUuids(source: string): Promise<UuidByLine> {
  const { result } = await ledgerlibRun(source);
  const { uuidOf } = result.use(transactionUuidsKey);
  const uuids = new Map<number, string>();
  for (const transaction of result.use(journalTablesKey).transactions) {
    const uuid = uuidOf(transaction);
    if (uuid !== undefined) {
      uuids.set(locate(source, transaction.start).line, uuid);
    }
  }
  return uuids;
}

async function uuidDiagnostics(source: string): Promise<readonly string[]> {
  const { result } = await ledgerlibRun(source);
  return result.diagnostics
    .filter((diagnostic) => diagnostic.code.startsWith("uuid/"))
    .map((diagnostic) => `${diagnostic.code} ${diagnostic.severity}`);
}

function ledgerBalanceOf(path: string, account: string): string {
  return runCommand("ledger", [
    "-f",
    path,
    "bal",
    account,
    "--format",
    "%(display_total)\n",
  ]).trim();
}

function expectSameReports(first: string, second: string): void {
  for (const command of reportCommands) {
    expect(runCommand("ledger", ["-f", first, command])).toBe(
      runCommand("ledger", ["-f", second, command]),
    );
  }
}

function sequenceOfUuids(): () => string {
  const uuids = [
    "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b",
    "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
    "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9",
    "7c6b5a49-3827-4165-a4b3-c2d1e0f9a8b7",
  ];
  let next = 0;
  return () => {
    const uuid = uuids[next];
    next += 1;
    if (uuid === undefined) {
      throw new Error("more uuids were asked for than the test supplied");
    }
    return uuid;
  };
}

describe("uuid fixtures", () => {
  it("carry uuid tags on the tagged journal and none on the untagged one", () => {
    expect(readFileSync(taggedPath, "utf8")).toMatch(uuidLine);
    expect(readFileSync(taggedPath, "utf8")).toMatch(uuidNote);
    expect(readFileSync(untaggedPath, "utf8")).not.toMatch(/uuid:/i);
  });
});

describe.skipIf(detection.status === "absent")("uuid tags against ledger", () => {
  it.each([taggedPath, untaggedPath, typedPath])("passes ledger --pedantic for %s", (path) => {
    const { status, stderr } = runProcess("ledger", ["--pedantic", "-f", path, "print"]);
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  });

  it("refuses an undeclared uuid tag under --pedantic and warns about it under --strict", () => {
    const source = readFileSync(taggedPath, "utf8");
    expect(source).toMatch(tagDeclaration);
    withTemporaryJournal(source.replace(tagDeclaration, ""), (undeclared) => {
      const pedantic = runProcess("ledger", ["--pedantic", "-f", undeclared, "print"]);
      expect(pedantic.status).not.toBe(0);
      expect(pedantic.stderr).toContain("Unknown metadata tag 'uuid'");

      const strict = runProcess("ledger", ["--strict", "-f", undeclared, "print"]);
      expect(strict.status).toBe(0);
      expect(strict.stderr).toContain("Unknown metadata tag 'uuid'");
    });
  });

  it("gives ledger the same bal and reg with and without the uuid tags", () => {
    withTemporaryJournal(withoutUuids(readFileSync(taggedPath, "utf8")), (stripped) => {
      expectSameReports(stripped, taggedPath);
    });
  });

  it("shows the same balances as ledger on the tagged journal, with no diagnostics", async () => {
    const parsed = parse(readFileSync(taggedPath, "utf8"));
    const { diagnostics } = parsed;
    const result = await host.run(journalSetOf(parsed));
    expect([...diagnostics, ...result.diagnostics]).toEqual([]);
    const summary = summariseBalances(
      result.use(journalTablesKey),
      {
        tree: result.use(accountTreeKey),
        balanced: result.use(balancedAmountsKey),
        postings: result.use(journalReferencesKey),
      },
      balanceQuery(),
    );
    const ledgerBalances = readLedgerBalances(runCommand, taggedPath);
    expect(
      compareBalances(
        summary.accounts.map((line) => ({ account: line.account, amounts: line.amounts })),
        ledgerBalances,
      ),
    ).toEqual([]);
    expect(
      compareBalances(
        [{ account: "Total", amounts: summary.total }],
        [{ account: "Total", amounts: totalOfLedgerBalances(ledgerBalances) }],
      ),
    ).toEqual([]);
  });

  it("keeps a journal ledger-transparent when uuids are assigned, and assigns nothing twice", () => {
    const assigned = assignUuids(
      parse(readFileSync(untaggedPath, "utf8")).tables,
      sequenceOfUuids(),
    );
    expect(assigned).toMatch(uuidLine);
    expect(assignUuids(parse(assigned).tables, sequenceOfUuids())).toBe(assigned);
    withTemporaryJournal(assigned, (assignedPath) => {
      const { status, stderr } = runProcess("ledger", ["--pedantic", "-f", assignedPath, "print"]);
      expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
      expectSameReports(untaggedPath, assignedPath);
    });
  });

  it.each([
    ["tagged.journal", taggedPath],
    ["typed.journal", typedPath],
    ["the assignUuids output of untagged.journal", untaggedPath],
  ])("reads the same uuid on the same transaction as ledger in %s", async (_name, path) => {
    const source =
      path === untaggedPath
        ? assignUuids(parse(readFileSync(path, "utf8")).tables, sequenceOfUuids())
        : readFileSync(path, "utf8");
    const expected = await ledgerlibUuids(source);
    expect(expected.size).toBeGreaterThan(0);
    withTemporaryJournal(source, (journalPath) => {
      expect(ledgerUuids(journalPath)).toEqual(expected);
    });
  });

  it.each([taggedPath, typedPath])("gives ledgerlib no diagnostics on %s", async (path) => {
    expect(await uuidDiagnostics(readFileSync(path, "utf8"))).toEqual([]);
  });
});

function transactionsSharingUuid(
  firstTag: string,
  secondTag: string,
  secondAmount: string,
): string {
  return [
    "2026-02-01 Example Grocer",
    `    ; ${firstTag}: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3`,
    "    Expenses:Food                 SGD 10.00",
    "    Assets:Bank:Checking",
    "",
    "2026-02-02 Example Cafe",
    `    ; ${secondTag}: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3`,
    `    Expenses:Food                 SGD ${secondAmount}`,
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

describe.skipIf(detection.status === "absent")("repeated uuids against ledger", () => {
  it.each([
    ["the same key", "uuid", "uuid"],
    ["different key casing", "UUID", "uuid"],
  ])("refuses a duplicate with different postings, with %s", async (_name, first, second) => {
    const source = transactionsSharingUuid(first, second, "20.00");
    withTemporaryJournal(source, (path) => {
      const { status, stderr } = runProcess("ledger", ["-f", path, "bal"]);
      expect(status).toBe(1);
      expect(stderr).toContain("Transactions with the same UUID must have equivalent postings");
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/duplicate-uuid error"]);
  });

  it("counts a duplicate with equivalent postings once in ledger and flags it in ledgerlib", async () => {
    const source = transactionsSharingUuid("uuid", "uuid", "10.00");
    withTemporaryJournal(source, (path) => {
      expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 10.00");
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/duplicate-uuid error"]);
  });

  it("reads the last of two uuid tags on one transaction, and flags the repeat in ledgerlib", async () => {
    const source = [
      "2026-02-01 Example Grocer",
      "    ; uuid: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    ; uuid: 2a1b0c9d-8e7f-4605-9a4b-3c2d1e0f9a8b",
      "    Expenses:Food                 SGD 10.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect([...ledgerUuids(path).values()]).toEqual(["2a1b0c9d-8e7f-4605-9a4b-3c2d1e0f9a8b"]);
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/repeated-uuid-tag error"]);
  });

  it("does not treat a posting's uuid as an identity", async () => {
    const source = [
      "2026-02-01 Example Grocer",
      "    Expenses:Food                 SGD 10.00",
      "    ; UUID: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    Assets:Bank:Checking",
      "",
      "2026-02-02 Example Cafe",
      "    Expenses:Food                 SGD 20.00",
      "    ; UUID: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 30.00");
    });
    expect(await uuidDiagnostics(source)).toEqual([
      "uuid/posting-uuid warning",
      "uuid/posting-uuid warning",
    ]);
  });

  it("treats values that differ only in letter case as different identities", async () => {
    const source = [
      "2026-02-01 Example Grocer",
      "    ; uuid: ABCDEF01-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    Expenses:Food                 SGD 10.00",
      "    Assets:Bank:Checking",
      "",
      "2026-02-02 Example Cafe",
      "    ; uuid: abcdef01-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    Expenses:Food                 SGD 20.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 30.00");
    });
    expect(await uuidDiagnostics(source)).toEqual([]);
  });

  it("treats a value with a trailing no-break space as a different identity", async () => {
    const source = [
      "2026-02-01 Example Grocer",
      "    ; UUID: cccc-1",
      "    Expenses:Food                 SGD 10.00",
      "    Assets:Bank:Checking",
      "",
      "2026-02-02 Example Cafe",
      "    ; UUID: cccc-1\u00a0",
      "    Expenses:Food                 SGD 20.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 30.00");
    });
    expect(await uuidDiagnostics(source)).toEqual([]);
  });

  describe("the last tag is the identity", () => {
    const firstValue = "a1111111-4a39-4281-b0a9-f8e7d6c5b4a3";
    const lastValue = "b2222222-4a39-4281-b0a9-f8e7d6c5b4a3";

    function withTwoTagsThenOther(otherValue: string): string {
      return [
        "2026-02-01 Example Grocer",
        `    ; UUID: ${firstValue}`,
        `    ; UUID: ${lastValue}`,
        "    Expenses:Food                 SGD 10.00",
        "    Assets:Bank:Checking",
        "",
        "2026-02-02 Example Cafe",
        `    ; UUID: ${otherValue}`,
        "    Expenses:Food                 SGD 20.00",
        "    Assets:Bank:Checking",
        "",
      ].join("\n");
    }

    it("makes a later transaction with the last value a duplicate, in ledger and ledgerlib", async () => {
      const source = withTwoTagsThenOther(lastValue);
      withTemporaryJournal(source, (path) => {
        const { status, stderr } = runProcess("ledger", ["-f", path, "bal"]);
        expect(status).toBe(1);
        expect(stderr).toContain("Transactions with the same UUID must have equivalent postings");
      });
      expect(await uuidDiagnostics(source)).toContain("uuid/duplicate-uuid error");
    });

    it("lets a later transaction use the first value, in ledger and ledgerlib", async () => {
      const source = withTwoTagsThenOther(firstValue);
      withTemporaryJournal(source, (path) => {
        expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 30.00");
      });
      expect(await uuidDiagnostics(source)).not.toContain("uuid/duplicate-uuid error");
    });

    it("flags the repeat on the first tag line", async () => {
      const source = withTwoTagsThenOther(firstValue);
      const { result } = await ledgerlibRun(source);
      const repeated = result.diagnostics.filter(
        (diagnostic) => diagnostic.code === "uuid/repeated-uuid-tag",
      );
      expect(repeated.map((diagnostic) => locate(source, diagnostic.span.start).line)).toEqual([2]);
    });
  });
});

function withTag(line: string): string {
  return [
    "2026-02-01 Example Grocer",
    `    ${line}`,
    "    Expenses:Food                 SGD 10.00",
    "    Assets:Bank:Checking",
    "",
  ].join("\n");
}

// ledger 3.4.1 may die from a signal here, which runProcess reports by throwing, so the status is read directly: a signal leaves it null.
function ledgerStops(path: string): boolean {
  const { status } = spawnSync("ledger", ["-f", path, "bal"], { stdio: "ignore" });
  return status !== 0;
}

describe.skipIf(detection.status === "absent")("unread uuid tags against ledger", () => {
  const unreadTag = "uuid/unread-uuid-tag error";

  it.each([
    "; :uuid:",
    "; :UUID:",
    "; :trip:uuid:",
    "; tag :uuid: abc",
    "; note :uuid: x",
    "; uuid:",
    "; uuid::",
    '; uuid:: ""',
    "; :uuid: :a:",
  ])("stops ledger on %s and flags it in ledgerlib", async (line) => {
    const source = withTag(line);
    withTemporaryJournal(source, (path) => {
      expect(ledgerStops(path)).toBe(true);
    });
    expect(await uuidDiagnostics(source)).toEqual([unreadTag]);
  });

  it.each(["; :trip:", "; note uuid: x", "; myuuid:: 1", "; :a: :uuid:"])(
    "lets ledger read %s, which ledgerlib does not flag",
    async (line) => {
      const source = withTag(line);
      withTemporaryJournal(source, (path) => {
        expect(ledgerStops(path)).toBe(false);
      });
      expect(await uuidDiagnostics(source)).toEqual([]);
    },
  );
});

describe.skipIf(detection.status === "absent")("typed uuid tags against ledger", () => {
  it.each([
    ['"typed-0042"', "typed-0042"],
    ["'typed-0042'", "typed-0042"],
    ['"a\\"b"', 'a"b'],
    ["'it\"s'", 'it"s'],
    ['"a\\tb"', "a\tb"],
    ['"a\\qb"', "aqb"],
    ['"  a b  "', "  a b  "],
  ])("has ledger and ledgerlib read uuid:: %s as %j", async (expression, uuid) => {
    const source = withTag(`; uuid:: ${expression}`);
    withTemporaryJournal(source, (path) => {
      expect([...ledgerUuids(path).values()]).toEqual([uuid]);
    });
    expect([...(await ledgerlibUuids(source)).values()]).toEqual([uuid]);
    expect(await uuidDiagnostics(source)).toEqual([]);
  });

  // ledger evaluates an unquoted value, so a uuid written bare is read as something else entirely.
  it.each([
    ["typed-0042", "typed-42"],
    ["3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b", "3f"],
    ["42", "42"],
    ["4.50", "4.5"],
    ['"a" + "b"', "ab"],
    ['"abc" x', "abc"],
  ])("has ledger read uuid:: %s as %j, which ledgerlib reports", async (expression, uuid) => {
    const source = withTag(`; uuid:: ${expression}`);
    withTemporaryJournal(source, (path) => {
      expect([...ledgerUuids(path).values()]).toEqual([uuid]);
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/unread-uuid-tag error"]);
    expect((await ledgerlibUuids(source)).size).toBe(0);
  });

  it.each([
    ["abc", "Unknown identifier 'abc'"],
    ['"abc', "Missing '\"'"],
    ['"a";x', "Unknown identifier 'x'"],
  ])("has ledger refuse uuid:: %s, which ledgerlib reports", async (expression, error) => {
    const source = withTag(`; uuid:: ${expression}`);
    withTemporaryJournal(source, (path) => {
      const { status, stderr } = runProcess("ledger", ["-f", path, "bal"]);
      expect(status).toBe(1);
      expect(stderr).toContain(error);
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/unread-uuid-tag error"]);
  });

  it("refuses a typed and a value tag with one uuid and different postings, in ledger and ledgerlib", async () => {
    const source = [
      withTag('; uuid:: "8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3"'),
      "2026-02-02 Example Cafe",
      "    ; UUID: 8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3",
      "    Expenses:Food                 SGD 20.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      const { status, stderr } = runProcess("ledger", ["-f", path, "bal"]);
      expect(status).toBe(1);
      expect(stderr).toContain("Transactions with the same UUID must have equivalent postings");
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/duplicate-uuid error"]);
  });

  it.each([
    ["a value tag then a typed tag", "; uuid: first-0001", '; uuid:: "last-0002"'],
    ["a typed tag then a value tag", '; uuid:: "first-0001"', "; uuid: last-0002"],
  ])("reads the last of %s, and flags the repeat in ledgerlib", async (_name, earlier, later) => {
    const source = [
      "2026-02-01 Example Grocer",
      `    ${earlier}`,
      `    ${later}`,
      "    Expenses:Food                 SGD 10.00",
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect([...ledgerUuids(path).values()]).toEqual(["last-0002"]);
    });
    expect(await uuidDiagnostics(source)).toEqual(["uuid/repeated-uuid-tag error"]);
  });

  it("ignores a typed uuid on a posting in ledger, and warns in ledgerlib", async () => {
    const source = [
      "2026-02-01 Example Grocer",
      "    Expenses:Food                 SGD 10.00",
      '    ; uuid:: "8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3"',
      "    Assets:Bank:Checking",
      "",
      "2026-02-02 Example Cafe",
      "    Expenses:Food                 SGD 20.00",
      '    ; uuid:: "8e7d6c5b-4a39-4281-b0a9-f8e7d6c5b4a3"',
      "    Assets:Bank:Checking",
      "",
    ].join("\n");
    withTemporaryJournal(source, (path) => {
      expect(ledgerBalanceOf(path, "Expenses:Food")).toBe("SGD 30.00");
    });
    expect(await uuidDiagnostics(source)).toEqual([
      "uuid/posting-uuid warning",
      "uuid/posting-uuid warning",
    ]);
  });
});
