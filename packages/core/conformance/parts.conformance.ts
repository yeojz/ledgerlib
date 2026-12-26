import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readIncludeLines } from "../src/parser/include-lines.js";
import { parseParts, type Part } from "../src/parser/parse-parts.js";
import { createHost } from "../src/plugin/host.js";
import { parseCsv } from "./ledger-csv.js";
import { detectLedger, runCommand, runProcess } from "./ledger-runner.js";
import { ledgerErrorLines } from "./recovery.js";

/**
 * The boundaries of an included part, each read by ledger 3.4.1 from files in a temporary folder
 * and by `parseParts` from the same texts. Where ledger accepts a case and ledgerlib does too,
 * both read the same transactions from the same lines of the same files; where either refuses
 * it, the case says which, and ledgerlib never accepts what ledger refuses.
 */
type PartsCase = {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  /** What ledgerlib does with the case: read it as ledger does, or refuse it where ledger reads it. */
  readonly ours: "agrees" | "refuses";
};

const opening = "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\n";
const grocer =
  "2024-02-01 Example Grocer\n    Expenses:Food  10.00 SGD\n    Assets:Bank:Checking\n";

const cases: readonly PartsCase[] = [
  {
    name: "a part read at its include line, between two transactions",
    files: {
      "main.journal": `${opening}include p.journal\n${grocer}`,
      "p.journal": opening.replace("Opening\n", "Middle\n"),
    },
    ours: "agrees",
  },
  {
    name: "a part starting with an indented line, which is no posting of the transaction above",
    files: {
      "main.journal":
        "2024-01-02 Opening\n    Assets:Bank:Checking  100.00 SGD\n    Equity:Opening\ninclude p.journal\n",
      "p.journal": "    Expenses:Food  1.00 SGD\n",
    },
    ours: "agrees",
  },
  {
    name: "a part without a final line ending, the top part going on",
    files: { "main.journal": `include p.journal\n${grocer}`, "p.journal": opening.trimEnd() },
    ours: "agrees",
  },
  {
    name: "a part with CRLF line endings and none at its end",
    files: {
      "main.journal": `include p.journal\n${grocer}`,
      "p.journal": opening.trimEnd().replaceAll("\n", "\r\n"),
    },
    ours: "agrees",
  },
  {
    name: "a comment block left open in a part",
    files: {
      "main.journal": `include p.journal\n${grocer}`,
      "p.journal": `${opening}comment\nhidden\n`,
    },
    ours: "agrees",
  },
  {
    name: "a test block left open in a part without a final line ending",
    files: { "main.journal": `include p.journal\n${grocer}`, "p.journal": "test\nhidden" },
    ours: "agrees",
  },
  {
    name: "an empty part",
    files: { "main.journal": `${opening}include p.journal\n${grocer}`, "p.journal": "" },
    ours: "agrees",
  },
  {
    name: "the same part read twice",
    files: { "main.journal": "include p.journal\ninclude p.journal\n", "p.journal": grocer },
    ours: "agrees",
  },
  {
    name: "include lines as last lines without line endings, three levels deep",
    files: {
      "main.journal": "include p.journal",
      "p.journal": `${opening}include q.journal`,
      "q.journal": "include r.journal",
      "r.journal": grocer.trimEnd(),
    },
    ours: "agrees",
  },
  {
    name: "an include line inside a comment block",
    files: { "main.journal": `comment\ninclude missing.journal\nend comment\n${grocer}` },
    ours: "agrees",
  },
  {
    name: "an include line with no path",
    files: { "main.journal": `${opening}include\n` },
    ours: "agrees",
  },
  {
    name: "an include line followed by an indented line",
    files: { "main.journal": "include p.journal\n    ; note\n", "p.journal": grocer },
    ours: "agrees",
  },
  {
    name: "a byte order mark at the start of a part, before a transaction",
    files: { "main.journal": "include p.journal\n", "p.journal": `﻿${grocer}` },
    ours: "agrees",
  },
  {
    name: "a byte order mark at the start of a part, before a line ledger ignores with it",
    files: { "main.journal": `include p.journal\n${grocer}`, "p.journal": "﻿; note\n" },
    ours: "refuses",
  },
  {
    name: "!include, which ledger reads as include",
    files: { "main.journal": "!include p.journal\n", "p.journal": grocer },
    ours: "refuses",
  },
  {
    // ledgerlib refuses any year directive while no plugin claims it, so this records ledger's side only.
    name: "year set in a part, carrying on after it, recorded for ledger's side only",
    files: {
      "main.journal":
        "include p.journal\n01/02 Opening\n    Assets:Bank:Checking  1.00 SGD\n    Equity:Opening\n",
      "p.journal": "year 2020\n",
    },
    ours: "refuses",
  },
];

/** The part tree of a case, following every include line the reader lets the orchestrator follow. */
function partOf(files: PartsCase["files"], address: string, depth = 0): Part {
  const text = files[address] ?? "";
  if (depth > 8) {
    throw new Error(`the case nests deeper than its files: ${address}`);
  }
  const includes = new Map<number, Part[]>();
  for (const line of readIncludeLines(text)) {
    if (!line.inCommentBlock && line.code === undefined && files[line.path] !== undefined) {
      includes.set(line.span.start, [partOf(files, line.path, depth + 1)]);
    }
  }
  return { address, text, includes };
}

type Read = {
  readonly accepted: boolean;
  /** Each posting as `file:line payee`, its transaction's file and line, in reading order. */
  readonly transactions: readonly string[];
  /** Each error as `file:line`. */
  readonly errors: readonly string[];
};

async function readByUs(files: PartsCase["files"]): Promise<Read> {
  const { tables, diagnostics } = parseParts(partOf(files, "main.journal"));
  const run = await createHost({ plugins: [] }).run({
    focus: "main",
    journals: new Map([["main", tables]]),
  });
  const errors = [...diagnostics, ...run.diagnostics]
    .filter(({ severity }) => severity === "error")
    .map(({ span }) => {
      const { address, line } = tables.locate(span.start);
      return `${address ?? ""}:${line}`;
    });
  return {
    accepted: errors.length === 0,
    transactions: tables.transactions.flatMap((transaction) => {
      const { address, line } = tables.locate(transaction.start);
      return transaction.postings.map(() => `${address ?? ""}:${line} ${transaction.payee}`);
    }),
    errors,
  };
}

const csvFormat = "%(quoted_rfc(filename)),%(quoted_rfc(xact.beg_line)),%(quoted_rfc(payee))\\n";

function readByLedger(folder: string): Read {
  const main = join(folder, "main.journal");
  const { status, stderr } = runProcess("ledger", ["-f", main, "print"]);
  const errorFiles = [...stderr.matchAll(/While parsing file "([^"]+)", line (\d+):/gu)].map(
    ([, file, line]) => `${basename(file ?? "")}:${line ?? ""}`,
  );
  if (status !== 0 || stderr !== "") {
    expect(errorFiles.length, stderr).toBe(ledgerErrorLines(stderr).length);
    return { accepted: false, transactions: [], errors: errorFiles };
  }
  const rows = parseCsv(runCommand("ledger", ["-f", main, "csv", "--csv-format", csvFormat]));
  const transactions = rows.map(
    ([file, line, payee]) => `${basename(file ?? "")}:${line ?? ""} ${payee ?? ""}`,
  );
  return { accepted: true, transactions, errors: [] };
}

const detection = detectLedger(runCommand);
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-parts-"));

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

describe.skipIf(detection.status === "absent")("part boundaries agree with ledger", () => {
  describe.each(cases.map((partsCase, index) => [partsCase.name, partsCase, index] as const))(
    "%s",
    (_, { files, ours }, index) => {
      const folder = join(scratch, `case-${index}`);
      mkdirSync(folder);
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(folder, name), text);
      }

      const title =
        ours === "agrees" ? "reads as ledger reads it" : "is refused, where ledger reads it";
      it(`${title}`, async () => {
        const ledger = readByLedger(folder);
        const us = await readByUs(files);
        if (ours === "refuses") {
          expect(ledger.accepted).toBe(true);
          expect(us.accepted).toBe(false);
          return;
        }
        expect(us.accepted).toBe(ledger.accepted);
        if (ledger.accepted) {
          expect(us.transactions).toEqual(ledger.transactions);
        } else {
          // Each of our errors is at a line where ledger reports one, or ledger reports the next line of that entry.
          expect(us.errors.length).toBeGreaterThan(0);
          for (const error of us.errors) {
            const [file, line] = error.split(":");
            const near = ledger.errors.some((found) => {
              const [ledgerFile, ledgerLine] = found.split(":");
              const distance = Number(ledgerLine) - Number(line);
              return ledgerFile === file && distance >= 0 && distance <= 1;
            });
            expect(near, `${error} among ${ledger.errors.join(", ")}`).toBe(true);
          }
        }
      });
    },
  );
});
