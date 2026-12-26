import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  detectLedger,
  runCommand,
  runProcess,
  warnLedgerAbsent,
} from "../../core/conformance/ledger-runner.js";
import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import { builtinConfig, createOrchestrator } from "../src/index.js";
import type { Response, TransactionFields } from "../src/index.js";
import { lineIssuesOf, requestIssuesOf } from "../src/diagnostics.js";

// Writes across parts, each changing one part, then read by ledger 3.4.1 from the files
// they leave: ledger must read every part with --pedantic and see each transaction in the part, at
// the line and with the uuid ledgerlib's transactions rows give it.

const detection = detectLedger(runCommand);

warnLedgerAbsent(detection, "journal");

const uuid = (last: string): string => `00000000-0000-4000-8000-0000000000${last}`;

const starting: Readonly<Record<string, string>> = {
  "main.journal": [
    "commodity SGD",
    "account Assets:Bank:Checking",
    "account Equity:Opening",
    "account Expenses:Food",
    "tag UUID",
    "",
    "include accounts.journal",
    "",
    "2024-01-02 Opening",
    `    ; UUID: ${uuid("a1")}`,
    "    Assets:Bank:Checking  100.00 SGD",
    "    Equity:Opening",
    "",
    // No final line ending, so an append with no part must end the include line first.
    "include parts/*.journal",
  ].join("\n"),
  // No final line ending, so a write must end the last line before adding one of its own.
  "accounts.journal": "account Expenses:Cafe",
  "parts/2024.journal": [
    "2024-02-01 Example Grocer",
    `    ; UUID: ${uuid("a2")}`,
    "    Expenses:Food  10.00 SGD",
    "    Assets:Bank:Checking",
    "",
    "2024-02-03 Example Grocer",
    `    ; UUID: ${uuid("a3")}`,
    "    Expenses:Food  12.00 SGD",
    "    Assets:Bank:Checking",
  ].join("\n"),
  "parts/2023.journal": [
    "2023-12-30 Example Grocer",
    "    Expenses:Food  9.00 SGD",
    "    Assets:Bank:Checking",
    "",
  ].join("\n"),
};

function lunch(date: string, account: string): TransactionFields {
  return {
    date,
    payee: "Example Cafe",
    postings: [
      { account, amount: { quantity: "15.00", commodity: "SGD" } },
      { account: "Assets:Bank:Checking" },
    ],
  };
}

const main = [{ name: "main", address: "main.journal" }] as const;

function expectWritten(response: Response, address: string): void {
  expect({
    issues: requestIssuesOf(response.diagnostics),
    errors: lineIssuesOf(response.diagnostics).filter(({ severity }) => severity === "error"),
    written: response.written?.address,
  }).toEqual({ issues: [], errors: [], written: address });
}

/** Runs one write of each kind across the parts, and answers the store holding what they wrote. */
async function written(): Promise<JournalStore> {
  const store = createMemoryStore(starting);
  let next = 0;
  const orchestrator = createOrchestrator({
    store,
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
    newUuid: () => uuid(`b${(next += 1)}`),
  });
  expectWritten(
    await orchestrator.declareAccount({
      journals: [{ name: "accounts", address: "accounts.journal" }, ...main],
      account: "Expenses:Rent",
    }),
    "accounts.journal",
  );
  expectWritten(
    await orchestrator.replaceTransaction({
      journals: main,
      uuid: uuid("a3"),
      transaction: lunch("2024-02-03", "Expenses:Cafe"),
    }),
    "parts/2024.journal",
  );
  expectWritten(
    await orchestrator.appendTransaction({
      journals: main,
      part: "parts/2024.journal",
      transaction: lunch("2024-02-09", "Expenses:Rent"),
    }),
    "parts/2024.journal",
  );
  expectWritten(
    await orchestrator.appendTransaction({
      journals: main,
      part: "parts/2025.journal",
      transaction: lunch("2025-01-04", "Expenses:Food"),
    }),
    "parts/2025.journal",
  );
  expectWritten(
    await orchestrator.appendTransaction({
      journals: main,
      transaction: lunch("2025-02-01", "Expenses:Food"),
    }),
    "main.journal",
  );
  expectWritten(
    await orchestrator.declareAccount({
      journals: main,
      part: "parts/2025.journal",
      account: "Expenses:Travel",
    }),
    "parts/2025.journal",
  );
  expectWritten(await orchestrator.assignUuids({ journals: main }), "parts/2023.journal");
  return store;
}

/** Each transaction ledger reads, in order, as the part's path below the folder, its first line and its uuid. */
function ledgerTransactions(folder: string): readonly string[] {
  const output = runCommand("ledger", [
    "-f",
    join(folder, "main.journal"),
    "reg",
    "--format",
    '%(filename)|%(xact.beg_line)|%(tag("uuid"))\n',
  ]);
  const rows = output
    .split("\n")
    .filter((row) => row !== "")
    .map((row) => row.replace(`${folder}/`, ""));
  // reg prints a row per posting, so a transaction's row repeats once per posting.
  return rows.filter((row, index) => row !== rows[index - 1]);
}

describe("writes across parts", () => {
  it("leave every part as the writes say, and nothing else", async () => {
    const store = await written();
    // With no part, the append goes to the end of the top part, its last include line ended first.
    expect((await store.read("main.journal")).text).toBe(
      `${starting["main.journal"] ?? ""}\n\n2025-02-01 Example Cafe\n    ; UUID: ${uuid("b3")}\n    Expenses:Food  15.00 SGD\n    Assets:Bank:Checking\n`,
    );
    expect((await store.read("accounts.journal")).text).toBe(
      "account Expenses:Cafe\naccount Expenses:Rent\n",
    );
    // A declaration in a named part goes above its first transaction.
    expect((await store.read("parts/2025.journal")).text).toBe(
      `account Expenses:Travel\n\n2025-01-04 Example Cafe\n    ; UUID: ${uuid("b2")}\n    Expenses:Food  15.00 SGD\n    Assets:Bank:Checking\n`,
    );
    // assign_uuids with no part writes the one part lacking a uuid.
    expect((await store.read("parts/2023.journal")).text).toBe(
      `2023-12-30 Example Grocer\n    ; UUID: ${uuid("b4")}\n    Expenses:Food  9.00 SGD\n    Assets:Bank:Checking\n`,
    );
  });
});

describe.skipIf(detection.status === "absent")("writes across parts, against ledger", () => {
  it("leave a journal ledger reads with --pedantic, each transaction in the part and at the line ledgerlib gives it", async () => {
    const store = await written();
    const folder = mkdtempSync(join(tmpdir(), "ledgerlib-write-parts-"));
    try {
      const addresses = [...Object.keys(starting), "parts/2025.journal"];
      expect((await store.read("main.journal")).text).toMatch(
        /include parts\/\*\.journal\n\n2025-02-01 /u,
      );
      for (const address of addresses) {
        const path = join(folder, address);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, (await store.read(address)).text);
      }
      for (const command of ["print", "bal", "reg"]) {
        const { status, stderr } = runProcess("ledger", [
          "--pedantic",
          "-f",
          join(folder, "main.journal"),
          command,
        ]);
        expect({ command, status, stderr }).toEqual({ command, status: 0, stderr: "" });
      }
      const orchestrator = createOrchestrator({
        store,
        config: builtinConfig,
        now: () => new Date(2025, 0, 2),
      });
      const listed = await orchestrator.transactions({ journals: main });
      const ours = (listed.rows ?? []).map(
        (row) => `${String(row["address"])}|${String(row["line"])}|${String(row["uuid"])}`,
      );
      expect(ours).toEqual(ledgerTransactions(folder));
      expect(ours).toEqual([
        `main.journal|9|${uuid("a1")}`,
        `parts/2023.journal|1|${uuid("b4")}`,
        `parts/2024.journal|1|${uuid("a2")}`,
        `parts/2024.journal|6|${uuid("a3")}`,
        `parts/2024.journal|11|${uuid("b1")}`,
        `parts/2025.journal|3|${uuid("b2")}`,
        `main.journal|16|${uuid("b3")}`,
      ]);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe.skipIf(detection.status === "absent")(
  "an append to a top part ending in an open comment block, against ledger",
  () => {
    const top = `${starting["main.journal"] ?? ""}\n\ncomment\nnotes for later\n`;

    it("is refused, since ledger would read the entry as part of the comment", async () => {
      const store = createMemoryStore({ ...starting, "main.journal": top });
      const orchestrator = createOrchestrator({
        store,
        config: builtinConfig,
        now: () => new Date(2025, 0, 2),
        newUuid: () => uuid("c1"),
      });
      const response = await orchestrator.appendTransaction({
        journals: main,
        transaction: lunch("2025-02-01", "Expenses:Food"),
      });
      expect(requestIssuesOf(response.diagnostics).map(({ code }) => code)).toEqual([
        "journal/entry-not-read",
      ]);
      expect((await store.read("main.journal")).text).toBe(top);
      const folder = mkdtempSync(join(tmpdir(), "ledgerlib-write-parts-"));
      try {
        for (const [address, text] of Object.entries(starting)) {
          const path = join(folder, address);
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, text);
        }
        // What the append would have written: ledger reads no transaction from it.
        writeFileSync(
          join(folder, "main.journal"),
          `${top}\n2025-02-01 Example Cafe\n    Expenses:Food  15.00 SGD\n    Assets:Bank:Checking\n`,
        );
        expect(ledgerTransactions(folder).some((row) => row.includes("main.journal|1"))).toBe(
          false,
        );
        const payees = runCommand("ledger", [
          "-f",
          join(folder, "main.journal"),
          "reg",
          "--format",
          "%(payee)\n",
        ]);
        expect(payees).not.toContain("Example Cafe");
      } finally {
        rmSync(folder, { recursive: true });
      }
    });
  },
);

// Every place a use and an earlier declaration of its kind can sit in a top part, a part it reads
// and a part that part reads, with each part named or none: a declaration the orchestrator writes must leave
// a journal ledger reads with --pedantic, and one it refuses must be a part read after the use.
describe.skipIf(detection.status === "absent")(
  "declarations in every slot of nested parts, against ledger",
  () => {
    const files = ["main.journal", "a.journal", "c.journal"] as const;
    type Slot = { readonly file: (typeof files)[number]; readonly before: boolean };
    const slots: readonly Slot[] = files.flatMap((file) => [
      { file, before: true },
      { file, before: false },
    ]);
    const use = "2024-01-02 Use\n    Expenses:New  1.00 SGD\n    Assets:Bank:Checking\n";
    const other = "account Expenses:Other\n";
    const include: Readonly<Record<string, string>> = {
      "main.journal": "include a.journal\n",
      "a.journal": "include c.journal\n",
      "c.journal": "",
    };

    function layout(useAt: Slot | undefined, declaredAt: Slot | undefined): Record<string, string> {
      const at = (slot: Slot | undefined, file: string, before: boolean, text: string): string =>
        slot !== undefined && slot.file === file && slot.before === before ? `${text}\n` : "";
      return Object.fromEntries(
        files.map((file) => {
          const head =
            file === "main.journal" ? "commodity SGD\naccount Assets:Bank:Checking\n\n" : "";
          const text =
            head +
            at(declaredAt, file, true, other) +
            at(useAt, file, true, use) +
            (include[file] === "" ? "" : `${include[file] ?? ""}\n`) +
            at(declaredAt, file, false, other) +
            at(useAt, file, false, use);
          return [file, text];
        }),
      );
    }

    it("leaves a journal ledger reads with --pedantic, or refuses a part read after the use", async () => {
      const failures: string[] = [];
      let landed = 0;
      for (const useAt of [undefined, ...slots]) {
        for (const declaredAt of [undefined, ...slots]) {
          for (const part of [undefined, ...files]) {
            const journals = layout(useAt, declaredAt);
            const store = createMemoryStore(journals);
            const orchestrator = createOrchestrator({
              store,
              config: builtinConfig,
              now: () => new Date(2025, 0, 2),
              newUuid: () => uuid("d1"),
            });
            const response = await orchestrator.declareAccount({
              journals: main,
              account: "Expenses:New",
              ...(part === undefined ? {} : { part }),
            });
            const label = `use ${JSON.stringify(useAt)} declared ${JSON.stringify(declaredAt)} part ${String(part)}`;
            if (!response.ok) {
              const codes = requestIssuesOf(response.diagnostics).map(({ code }) => code);
              if (part === undefined || codes.join() !== "request/part-after-use") {
                failures.push(`${label}: refused ${codes.join()}`);
              }
              continue;
            }
            landed += 1;
            const folder = mkdtempSync(join(tmpdir(), "ledgerlib-write-parts-"));
            try {
              for (const file of files) {
                writeFileSync(join(folder, file), (await store.read(file)).text);
              }
              const { status, stderr } = runProcess("ledger", [
                "--pedantic",
                "-f",
                join(folder, "main.journal"),
                "bal",
              ]);
              if (status !== 0) {
                failures.push(`${label}: ledger ${stderr.trim()}`);
              }
            } finally {
              rmSync(folder, { recursive: true });
            }
          }
        }
      }
      expect(failures).toEqual([]);
      expect(landed).toBeGreaterThan(100);
    });
  },
);
