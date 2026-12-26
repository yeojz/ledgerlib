import { definePlugin } from "@ledgerlib/core";
import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@ledgerlib/store";
import {
  builtinConfig,
  createOrchestrator,
  type JournalInput,
  type ReadOrchestrator,
  type RegisterRequest,
} from "@ledgerlib/orchestrator";
import { requestIssue } from "@ledgerlib/orchestrator/internal";
import type { CliIo } from "./cli-io.js";
import { printRegister, registerPageRows } from "./print-register.js";
import { renderResponseAsJson, renderResponseAsText } from "./render-response.js";

type Printed = { readonly status: number; readonly stdout: string; readonly stderr: string };

/** The io the printers write through; nothing else of it is read. */
function printingIo(): { io: CliIo; stdout: () => string; stderr: () => string } {
  let stdout = "";
  let stderr = "";
  const io = {
    writeStdout: (text: string) => {
      stdout += text;
    },
    writeStderr: (text: string) => {
      stderr += text;
    },
  } as unknown as CliIo;
  return { io, stdout: () => stdout, stderr: () => stderr };
}

async function printed(print: (io: CliIo) => Promise<number> | number): Promise<Printed> {
  const { io, stdout, stderr } = printingIo();
  const status = await print(io);
  return { status, stdout: stdout(), stderr: stderr() };
}

const accounts = ["Expenses:Food", "Expenses:Transport", "Expenses:Home", "Income:Salary"];
const payees = ["Example Grocer", "Example Rail", "Example Landlord", "Example Employer"];

/** Forty transactions over four months, some in a second commodity priced in the first. */
const household = [
  "P 2024-01-01 ABC 2.00 USD",
  "P 2024-03-01 ABC 3.00 USD",
  ...Array.from({ length: 40 }, (_, index) => {
    const month = String(1 + Math.floor(index / 10)).padStart(2, "0");
    const day = String(1 + (index % 10) * 2).padStart(2, "0");
    const kind = index % 4;
    const amount = kind === 1 ? `${String(index + 1)} ABC` : `${String((index + 1) * 10)}.00 USD`;
    return `2024-${month}-${day} ${payees[kind] ?? ""}\n    ${accounts[kind] ?? ""}  ${amount}\n    Assets:Bank:Checking\n`;
  }),
].join("\n");

const journals: readonly [JournalInput] = [{ name: "household", address: "household.journal" }];

function orchestratorOver(text = household): ReadOrchestrator {
  return createOrchestrator({
    store: createMemoryStore({ "household.journal": text }),
    config: builtinConfig,
    now: () => new Date(2025, 0, 2),
  });
}

/** The orchestrator with the offset of each register request recorded, -1 for one without a page. */
function counting(reader: ReadOrchestrator): {
  orchestrator: ReadOrchestrator;
  offsets: () => readonly number[];
  limits: () => readonly (number | undefined)[];
} {
  const offsets: number[] = [];
  const limits: (number | undefined)[] = [];
  return {
    orchestrator: {
      ...reader,
      register: (request) => {
        offsets.push(request.offset ?? -1);
        limits.push(request.limit);
        return reader.register(request);
      },
    },
    offsets: () => offsets,
    limits: () => limits,
  };
}

/** What the tool printed for the register before it paged: the answer to one request, rendered whole. */
async function wholeOf(request: RegisterRequest, json: boolean): Promise<Printed> {
  const response = await orchestratorOver().register(request);
  return printed((io) =>
    json ? renderResponseAsJson(response, io) : renderResponseAsText(response, io),
  );
}

const requests: readonly { readonly name: string; readonly request: RegisterRequest }[] = [
  { name: "every posting", request: { journals } },
  { name: "an account pattern", request: { journals, patterns: ["Expenses"] } },
  { name: "a payee pattern", request: { journals, payees: ["Grocer", "Rail"] } },
  { name: "a period", request: { journals, begin: "2024-02", end: "2024-04" } },
  { name: "a depth", request: { journals, depth: 1 } },
  { name: "sorted by amount", request: { journals, sort: "-amount" } },
  { name: "sorted by payee then date", request: { journals, sort: "payee, date" } },
  { name: "by month", request: { journals, interval: "monthly" } },
  { name: "by week, sorted by amount", request: { journals, interval: "weekly", sort: "amount" } },
  { name: "valued", request: { journals, market: true, now: "2025-01-01" } },
  {
    name: "valued by month",
    request: { journals, market: true, interval: "monthly", now: "2025-01-01" },
  },
  { name: "at cost", request: { journals, basis: true } },
  { name: "nothing selected", request: { journals, patterns: ["Nothing:Here"] } },
];

describe("the register printed a page at a time", () => {
  it("asks for pages of 1,000 rows", () => {
    expect(registerPageRows).toBe(1_000);
  });

  for (const { name, request } of requests) {
    for (const json of [false, true]) {
      it(`prints ${name}${json ? " as JSON" : ""} byte for byte as the whole register, at any page size`, async () => {
        const whole = await wholeOf(request, json);
        expect(whole.status).toBe(0);
        for (const pageRows of [1, 3, 7, 80, 81, 1_000]) {
          const paged = await printed((io) =>
            printRegister({ orchestrator: orchestratorOver(), request, json, io, pageRows }),
          );
          expect({ pageRows, ...paged }).toEqual({ pageRows, ...whole });
        }
      });
    }
  }

  it("asks each page once in text, and each page after the first twice in JSON, one walk for the text and one for the rows", async () => {
    // 80 rows: pages of 30 end within the last page, pages of 40 end on the last row.
    for (const [pageRows, json, expected] of [
      [30, false, [0, 30, 60]],
      [30, true, [0, 30, 60, 30, 60]],
      [40, false, [0, 40]],
      [40, true, [0, 40, 40]],
    ] as const) {
      const counted = counting(orchestratorOver());
      await printed((io) =>
        printRegister({
          orchestrator: counted.orchestrator,
          request: { journals },
          json,
          io,
          pageRows,
        }),
      );
      expect({ pageRows, json, offsets: counted.offsets() }).toEqual({
        pageRows,
        json,
        offsets: expected,
      });
      expect(counted.limits().every((limit) => limit === pageRows)).toBe(true);
    }
  });

  it("asks for every page while standard output's reader is still reading", async () => {
    for (const json of [false, true]) {
      const whole = await wholeOf({ journals }, json);
      const counted = counting(orchestratorOver());
      const paged = await printed((io) =>
        printRegister({
          orchestrator: counted.orchestrator,
          request: { journals },
          json,
          io: { ...io, stdoutStopped: () => false },
          pageRows: 7,
        }),
      );
      expect(paged).toEqual(whole);
      expect(counted.offsets()).toEqual(
        json
          ? [
              0, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70,
              77,
            ]
          : [0, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77],
      );
    }
  });

  it("asks for no page more once standard output's reader has gone, as head does after its lines", async () => {
    for (const json of [false, true]) {
      const counted = counting(orchestratorOver());
      const { io, stdout } = printingIo();
      // The reader goes once the first page is answered, before the next is asked for.
      const closing: CliIo = { ...io, stdoutStopped: () => counted.offsets().length > 0 };
      const status = await printRegister({
        orchestrator: counted.orchestrator,
        request: { journals },
        json,
        io: closing,
        pageRows: 7,
      });
      const first = await orchestratorOver().register({ journals, offset: 0, limit: 7 });
      expect(status).toBe(0);
      expect(counted.offsets()).toEqual([0]);
      expect(stdout()).toBe(json ? "" : first.output);
    }
  });

  it("prints a journal with errors as its answer to one request, with its diagnostics and exit status", async () => {
    const broken = `${household}\n2024-05-01 Unbalanced\n    Expenses:Food  1.00 USD\n    Assets:Bank:Checking  -2.00 USD\n`;
    for (const json of [false, true]) {
      const response = await orchestratorOver(broken).register({ journals });
      const whole = await printed((io) =>
        json ? renderResponseAsJson(response, io) : renderResponseAsText(response, io),
      );
      const paged = await printed((io) =>
        printRegister({
          orchestrator: orchestratorOver(broken),
          request: { journals },
          json,
          io,
          pageRows: 7,
        }),
      );
      expect(whole.status).toBe(1);
      expect(json ? whole.stdout : whole.stderr).toContain("balancing/unbalanced");
      expect(paged).toEqual(whole);
      const counted = counting(orchestratorOver(broken));
      await printed((io) =>
        printRegister({ orchestrator: counted.orchestrator, request: { journals }, json, io }),
      );
      expect(counted.offsets()).toEqual([0]);
    }
  });

  it("prints a warning once, before the pages, as its answer to one request does", async () => {
    const warned = `account Assets:Bank:Checking\n    ; journal: elsewhere\n\n${household}`;
    for (const json of [false, true]) {
      const response = await orchestratorOver(warned).register({ journals });
      const whole = await printed((io) =>
        json ? renderResponseAsJson(response, io) : renderResponseAsText(response, io),
      );
      const paged = await printed((io) =>
        printRegister({
          orchestrator: orchestratorOver(warned),
          request: { journals },
          json,
          io,
          pageRows: 7,
        }),
      );
      expect(whole.status).toBe(0);
      expect(json ? whole.stdout : whole.stderr).toContain("journal-references/unknown-journal");
      expect(paged).toEqual(whole);
    }
  });

  it("prints a refused request as its answer to one request does", async () => {
    const request: RegisterRequest = { journals, sort: "nonsense(" };
    for (const json of [false, true]) {
      const whole = await wholeOf(request, json);
      const paged = await printed((io) =>
        printRegister({ orchestrator: orchestratorOver(), request, json, io, pageRows: 7 }),
      );
      expect(whole.status).toBe(2);
      expect(paged).toEqual(whole);
    }
  });

  it("asks for the whole register when the config's register gives no row count, and prints it as one request's answer", async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ kind: "line", index }));
    const whole = definePlugin({
      name: "whole-register",
      reports: {
        register: () => ({
          text: rows.map(({ index }) => `row ${String(index)}\n`).join(""),
          rows,
        }),
      },
    });
    const reader = createOrchestrator({
      store: createMemoryStore({ "household.journal": household }),
      config: {
        source: { kind: "built-in" },
        config: {
          plugins: [
            ...builtinConfig.config.plugins.filter(({ name }) => name !== "register"),
            whole,
          ],
        },
      },
      now: () => new Date(2025, 0, 2),
    });
    for (const json of [false, true]) {
      const response = await reader.register({ journals });
      expect(response).toMatchObject({ ok: true, output: expect.stringContaining("row 29\n") });
      const expected = await printed((io) =>
        json ? renderResponseAsJson(response, io) : renderResponseAsText(response, io),
      );
      const counted = counting(reader);
      const paged = await printed((io) =>
        printRegister({
          orchestrator: counted.orchestrator,
          request: { journals },
          json,
          io,
          pageRows: 7,
        }),
      );
      expect(paged).toEqual(expected);
      expect(paged.status).toBe(0);
      expect(counted.offsets()).toEqual([0, -1]);
    }
  });

  it("asks once for a request the register refuses for any other reason", async () => {
    for (const json of [false, true]) {
      const counted = counting(orchestratorOver());
      const paged = await printed((io) =>
        printRegister({
          orchestrator: counted.orchestrator,
          request: { journals, sort: "nonsense(" },
          json,
          io,
        }),
      );
      expect(paged.status).toBe(2);
      expect(counted.offsets()).toEqual([0]);
    }
  });

  it("stops at a page that answers an issue, says so on standard error and fails, keeping the pages printed before it", async () => {
    const tooLong = requestIssue({
      code: "request/answer-too-long",
      subject: "register",
      message: "The page is too long.",
    });
    for (const json of [false, true]) {
      const reader = orchestratorOver();
      const failing: ReadOrchestrator = {
        ...reader,
        register: async (request) =>
          (request.offset ?? 0) >= 60
            ? { ok: false, command: "register", diagnostics: [tooLong], journals: [] }
            : reader.register(request),
      };
      const paged = await printed((io) =>
        printRegister({ orchestrator: failing, request: { journals }, json, io, pageRows: 30 }),
      );
      const firstTwo = await orchestratorOver().register({ journals, offset: 0, limit: 60 });
      expect(paged.status).toBe(1);
      expect(paged.stderr).toBe(
        "The register report is too long to print: its text would be longer than the longest piece of text JavaScript allows, however much memory there is, so running it again fails the same way. Print fewer rows with account patterns, a payee written @PATTERN, or a period with -b, -e or -p.\n",
      );
      if (json) {
        expect(
          paged.stdout.startsWith('{\n  "ok": true,\n  "command": "register",\n  "output": "'),
        ).toBe(true);
        expect(paged.stdout).not.toContain('"rows"');
      } else {
        expect(paged.stdout).toBe(firstTwo.output);
      }
    }
  });

  it("says any other issue of a later page as its message, and fails", async () => {
    const moved = requestIssue({
      code: "store/failed",
      subject: "household.journal",
      message: "The store failed.",
    });
    const reader = orchestratorOver();
    const failing: ReadOrchestrator = {
      ...reader,
      register: async (request) =>
        (request.offset ?? 0) > 0
          ? { ok: false, command: "register", diagnostics: [moved], journals: [] }
          : reader.register(request),
    };
    const paged = await printed((io) =>
      printRegister({
        orchestrator: failing,
        request: { journals },
        json: false,
        io,
        pageRows: 30,
      }),
    );
    expect(paged.status).toBe(1);
    expect(paged.stderr).toBe("The store failed.\n");
  });
});
