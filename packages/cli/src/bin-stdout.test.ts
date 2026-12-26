import { spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { usage } from "./usage.js";

// These tests run the built tool, so they need `pnpm build` first, as `pnpm check` runs it.
const bin = resolve(import.meta.dirname, "../dist/bin.js");
// /dev/full is a Linux device; where it is absent, as on macOS, the tests that write to it are skipped,
// and the failure it gives is covered by the writer's own tests with a scripted descriptor.
const hasDevFull = existsSync("/dev/full");

// A heap small enough that an answer held whole in memory does not fit, while one written as it is made does.
const heap = "--max-old-space-size=96";

const commodities = Array.from({ length: 26 }, (_, index) =>
  String.fromCodePoint(65 + index).repeat(3),
);

/** Invented holdings in every commodity, so each register row prints a running total 26 lines long. */
function holdings(transactions: number): string {
  const lines: string[] = [];
  for (let index = 0; index < transactions; index += 1) {
    const bought = commodities[index % 26] ?? "AAA";
    const paid = commodities[(index + 1) % 26] ?? "BBB";
    const day = String((index % 28) + 1).padStart(2, "0");
    lines.push(
      `2024-01-${day} Example broker ${String(index % 50)}`,
      `    Assets:Broker  ${String((index % 9) + 1)} ${bought} @ 2 ${paid}`,
      `    Equity:Opening  -${String(((index % 9) + 1) * 2)} ${paid}`,
      "",
    );
  }
  return lines.join("\n");
}

type Finished = { readonly code: number | null; readonly stdout: Buffer; readonly stderr: string };

function runTool(
  args: readonly string[],
  stdout: "pipe" | number,
  read: "fast" | "slow" | "first-chunk" | "gone" = "fast",
): Promise<Finished> {
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [heap, bin, ...args], {
      stdio: ["ignore", stdout, "pipe"],
    });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (text: string) => {
      stderr += text;
    });
    const out = child.stdout;
    if (out !== null && read === "gone") {
      // The reader is gone before the tool, which takes far longer to start, writes anything.
      out.destroy();
    } else if (out !== null) {
      out.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if (read === "first-chunk") {
          out.destroy();
        } else if (read === "slow") {
          out.pause();
          setTimeout(() => out.resume(), 1);
        }
      });
    }
    child.on("error", failed);
    child.on("close", (code) => done({ code, stdout: Buffer.concat(chunks), stderr }));
  });
}

let folder = "";
let journal = "";
let small = "";

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "ledgerlib-stdout-"));
  journal = join(folder, "holdings.journal");
  small = join(folder, "small.journal");
  writeFileSync(journal, holdings(3000));
  writeFileSync(small, holdings(2));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function toFile(args: readonly string[]): Promise<{ code: number | null; bytes: Buffer }> {
  const path = join(folder, `out-${String(Math.random()).slice(2)}`);
  const fd = openSync(path, "w");
  try {
    const { code } = await runTool(args, fd);
    return { code, bytes: readFileSync(path) };
  } finally {
    closeSync(fd);
  }
}

describe("the tool's standard output", () => {
  for (const json of [true, false]) {
    const args = json ? ["register", "--json"] : ["register"];
    const label = json ? "register --json" : "register";

    it(`writes ${label} through a pipe, read fast or slowly, as it writes it to a file`, async () => {
      const file = await toFile([...args, journal]);
      expect(file.code).toBe(0);
      expect(file.bytes.length).toBeGreaterThan(json ? 20_000_000 : 10_000_000);
      for (const read of ["fast", "slow"] as const) {
        const piped = await runTool([...args, journal], "pipe", read);
        expect(piped.stderr).toBe("");
        expect(piped.code).toBe(0);
        expect(piped.stdout.equals(file.bytes)).toBe(true);
      }
    }, 120_000);

    // Status 0 says the result was printed, so a result cut short is status 1. This is ledgerlib's own
    // rule: ledger 3.4.1 exits 1 when the reader of a long register closes, and 0 for other output.
    it(`stops quietly with status 1 when the reader of ${label} closes early`, async () => {
      const closed = await runTool([...args, journal], "pipe", "first-chunk");
      expect(closed.stderr).toBe("");
      expect(closed.code).toBe(1);
    }, 120_000);

    it(`stops quietly with status 1 when the reader of a short ${label} is gone before it writes`, async () => {
      const gone = await runTool([...args, small], "pipe", "gone");
      expect(gone.stderr).toBe("");
      expect(gone.code).toBe(1);
    }, 120_000);

    it.skipIf(!hasDevFull)(
      `says once that ${label} could not be written, and exits 1, when the disk is full`,
      async () => {
        for (const file of [journal, small]) {
          const fd = openSync("/dev/full", "w");
          try {
            const full = await runTool([...args, file], fd);
            expect(full.stderr).toBe(
              "Cannot write to standard output: no space left on device (ENOSPC).\n",
            );
            expect(full.code).toBe(1);
          } finally {
            closeSync(fd);
          }
        }
      },
      120_000,
    );
  }

  it("keeps a failed command's own status when its reader closes early", async () => {
    const broken = join(folder, "broken.journal");
    writeFileSync(
      broken,
      "2024-01-01 Unbalanced\n    Assets:Bank  10 AAA\n    Equity:Opening  -5 AAA\n",
    );
    const closed = await runTool(["register", broken], "pipe", "first-chunk");
    expect(closed.code).toBe(1);
  }, 120_000);

  it("keeps status 2 for a --json answer that refuses its request, when its reader is gone", async () => {
    const gone = await runTool(["register", "--json", "-S", "bogus", small], "pipe", "gone");
    expect(gone.stderr).toBe("");
    expect(gone.code).toBe(2);
  }, 120_000);

  it.skipIf(!hasDevFull)(
    "keeps status 2 for a --json answer that refuses its request, when it cannot be written",
    async () => {
      const fd = openSync("/dev/full", "w");
      try {
        const refused = await runTool(["register", "--json", "-S", "bogus", small], fd);
        expect(refused.stderr).toBe(
          "Cannot write to standard output: no space left on device (ENOSPC).\n",
        );
        expect(refused.code).toBe(2);
      } finally {
        closeSync(fd);
      }
    },
    120_000,
  );

  it("writes to /dev/null", async () => {
    const fd = openSync("/dev/null", "w");
    try {
      expect((await runTool(["register", "--json", journal], fd)).code).toBe(0);
    } finally {
      closeSync(fd);
    }
  }, 120_000);

  it("writes a small answer through a pipe as to a file", async () => {
    for (const args of [["register"], ["register", "--json"], ["balance"]]) {
      const file = await toFile([...args, small]);
      const piped = await runTool([...args, small], "pipe");
      expect(piped.code).toBe(0);
      expect(piped.stdout.equals(file.bytes)).toBe(true);
    }
  }, 120_000);
});

// The built tool answers help and usage errors from its words before it loads any package, and
// otherwise runs the command; these run it as a person would, through its own standard output.
describe("help and usage errors from the built tool", () => {
  const cases: readonly {
    readonly args: readonly string[];
    readonly stdout: string;
    readonly stderr: string;
    readonly code: number;
  }[] = [
    { args: ["--help"], stdout: usage, stderr: "", code: 0 },
    { args: ["nosuch"], stdout: "", stderr: `Unknown command "nosuch".\n\n${usage}`, code: 2 },
    // A valuation flag leaves the words to the command's own reading, which gives the same help.
    { args: ["balance", "-V", "--help"], stdout: usage, stderr: "", code: 0 },
    // A flag after -- is a pattern, so the words are answered before anything loads.
    { args: ["--help", "--", "-V"], stdout: usage, stderr: "", code: 0 },
    // Every word is read: the fourth asks for help, which wins over the unknown command.
    { args: ["nosuch", "a.journal", "b.journal", "--help"], stdout: usage, stderr: "", code: 0 },
  ];

  for (const { args, stdout, stderr, code } of cases) {
    it(`answers ${args.join(" ")} with status ${String(code)}`, async () => {
      const run = await runTool(args, "pipe");
      expect(run.stdout.toString("utf8")).toBe(stdout);
      expect(run.stderr).toBe(stderr);
      expect(run.code).toBe(code);
    });
  }

  it("writes help through its own writer, stopping quietly with status 1 when the reader is gone", async () => {
    const gone = await runTool(["--help"], "pipe", "gone");
    expect(gone.stderr).toBe("");
    expect(gone.code).toBe(1);
  });
});
