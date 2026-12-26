import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ownerRecordText } from "../test-support/owner-record.js";

// The writers run the built file store and the built store, so these tests need `pnpm build` first, as `pnpm check` runs it.
const packageFolder = resolve(import.meta.dirname, "..");
const writerProgram = join(packageFolder, "test-support/write-on-request.ts");
const builtPackages = ["fs-node", "store"].map((name) => join(packageFolder, "..", name));

const writerCount = 8;
const roundCount = 60;
const largeRoundCount = 20;
const staleRoundCount = 30;
const namespaceRoundCount = 30;

// A journal of about 3 MB, whose version check takes long enough for a writer that skipped the lock to slip between
// another's check and its rename; a journal of a few lines rarely shows that.
const largePadding = "; padding of an invented journal\n".repeat(96_000);
// About 500 KB, as the writers in other pid namespaces write.
const namespacePadding = "; padding of an invented journal\n".repeat(15_000);

function versionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

type Outcome =
  | { readonly written: true; readonly version: string }
  | { readonly written: false; readonly code: string; readonly message: string };

type Writer = {
  readonly send: (request: object) => Promise<Outcome>;
  readonly child: ChildProcessWithoutNullStreams;
};

/** Starts one writer process over `root`, through `launcher` when given, and resolves once it has built its store. */
function startWriter({
  root,
  launcher,
}: {
  root: string;
  launcher: readonly string[];
}): Promise<Writer> {
  const [command, ...prefix] = [...launcher, process.execPath];
  const child = spawn(command as string, [...prefix, writerProgram, root], { stdio: "pipe" });
  const waiting: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.resolve(line));
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    errors += chunk.toString("utf8");
  });
  child.once("exit", () => {
    for (const each of waiting.splice(0)) {
      each.reject(new Error(`A writer stopped: ${errors}`));
    }
  });
  const send = async (request: object): Promise<Outcome> => {
    const answered = new Promise<string>((resolveLine, reject) => {
      waiting.push({ resolve: resolveLine, reject });
    });
    child.stdin.write(`${JSON.stringify(request)}\n`);
    return JSON.parse(await answered) as Outcome;
  };
  const warmUp = { address: "warm-up.journal", seed: null, suffix: "", expectedVersion: null };
  return send(warmUp).then(() => ({ send, child }));
}

function refuseStaleBuild(): void {
  for (const folder of builtPackages) {
    const sources = readdirSync(join(folder, "src"), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => statSync(join(folder, "src", name)).mtimeMs);
    const built = join(folder, "dist/index.js");
    if (statSync(built).mtimeMs < Math.max(...sources)) {
      throw new Error(`${built} is older than its sources; run pnpm build first.`);
    }
  }
}

type Pool = { sandbox: string; root: string; writers: readonly Writer[] };

/** A folder and one writer process for each launcher, started before the tests of a block and stopped after them. */
function usePool(launchers: readonly (readonly string[])[]): Pool {
  const pool: Pool = { sandbox: "", root: "", writers: [] };
  beforeAll(async () => {
    refuseStaleBuild();
    pool.sandbox = mkdtempSync(join(tmpdir(), "ledgerlib-file-store-processes-"));
    pool.root = join(pool.sandbox, "books");
    mkdirSync(pool.root);
    pool.writers = await Promise.all(
      launchers.map((launcher) => startWriter({ root: pool.root, launcher })),
    );
  });
  afterAll(() => {
    for (const writer of pool.writers) {
      writer.child.stdin.end();
    }
    if (pool.sandbox !== "") {
      rmSync(pool.sandbox, { recursive: true, force: true });
    }
  });
  return pool;
}

type RoundFailure = {
  readonly round: number;
  readonly written: number;
  readonly refused: readonly string[];
  readonly keptEnd: string;
};

/**
 * Has every writer of the pool replace one journal at the same version at once, the journal holding `padding` after
 * its first line, and says how the round went wrong, if it did.
 */
async function contendedRound({
  pool,
  round,
  padding,
}: {
  pool: Pool;
  round: number;
  padding: string;
}): Promise<RoundFailure | null> {
  const file = join(pool.root, "main.journal");
  const seed = join(pool.sandbox, "seed.journal");
  const start = `; round ${round}\n${padding}`;
  writeFileSync(seed, start);
  writeFileSync(file, start);
  const outcomes = await Promise.all(
    pool.writers.map((writer, index) =>
      writer.send({
        address: "main.journal",
        seed,
        suffix: `; writer ${index}\n`,
        expectedVersion: versionOf(start),
      }),
    ),
  );
  const kept = readFileSync(file, "utf8");
  const winners = outcomes.flatMap((outcome, index) => (outcome.written ? [index] : []));
  const refusedOtherwise = outcomes.filter(
    (outcome) => !outcome.written && outcome.code !== "journal/moved",
  );
  if (
    winners.length === 1 &&
    kept === `${start}; writer ${winners[0]}\n` &&
    refusedOtherwise.length === 0
  ) {
    return null;
  }
  return {
    round,
    written: winners.length,
    refused: outcomes.flatMap((outcome) => (outcome.written ? [] : [outcome.code])),
    keptEnd: kept.slice(-24),
  };
}

async function failedRounds({
  pool,
  rounds,
  padding,
  before = () => undefined,
}: {
  pool: Pool;
  rounds: number;
  padding: string;
  before?: () => void;
}): Promise<readonly RoundFailure[]> {
  const failures: RoundFailure[] = [];
  for (let round = 0; round < rounds; round += 1) {
    before();
    const failure = await contendedRound({ pool, round, padding });
    if (failure !== null) {
      failures.push(failure);
    }
  }
  return failures;
}

/** A lock on main.journal as a writer of this machine that has since ended leaves it, which every writer may take over. */
function leaveStaleLock(root: string): void {
  const ended = spawnSync(process.execPath, ["-e", ""]).pid;
  if (ended === undefined) {
    throw new Error("A process to end could not be started.");
  }
  writeFileSync(join(root, ".main.journal.lock"), ownerRecordText({ pid: ended }));
}

describe("createFileStore written by several processes at once", () => {
  const pool = usePool(Array.from({ length: writerCount }, () => []));

  it(`lets exactly one of ${writerCount} processes replace a journal at one version, keeping its text, in each of ${roundCount} rounds`, async () => {
    expect(await failedRounds({ pool, rounds: roundCount, padding: "" })).toEqual([]);
  });

  it(`does so for a journal of about 3 MB, in each of ${largeRoundCount} rounds`, async () => {
    expect(await failedRounds({ pool, rounds: largeRoundCount, padding: largePadding })).toEqual(
      [],
    );
  });

  it(`lets exactly one of ${writerCount} processes take over a lock left by an ended writer, in each of ${staleRoundCount} rounds`, async () => {
    const failures = await failedRounds({
      pool,
      rounds: staleRoundCount,
      padding: "",
      before: () => leaveStaleLock(pool.root),
    });
    expect(failures).toEqual([]);
    expect(readdirSync(pool.root).filter((name) => name.startsWith("."))).toEqual([]);
  });
});

// Each writer under unshare runs in a user and pid namespace of its own, as in a container, on the same host name, so
// the pid in its lock names nothing, or another process, in the namespace of the writers outside. A user namespace
// lets it run without root where the system allows unprivileged user namespaces; elsewhere these tests are skipped.
const inNamespace = ["unshare", "--user", "--map-root-user", "--mount", "--pid", "--fork"];

const canUnshare =
  process.platform === "linux" &&
  spawnSync(inNamespace[0] as string, [...inNamespace.slice(1), "true"]).status === 0;

const half = writerCount / 2;

describe.runIf(canUnshare)("createFileStore written from several pid namespaces at once", () => {
  const pool = usePool([
    ...Array.from({ length: half }, () => []),
    ...Array.from({ length: half }, () => inNamespace),
  ]);

  it(`lets exactly one of ${half} processes here and ${half} in namespaces of their own replace a journal of about 500 KB, in each of ${namespaceRoundCount} rounds`, async () => {
    expect(
      await failedRounds({ pool, rounds: namespaceRoundCount, padding: namespacePadding }),
    ).toEqual([]);
  });
});

// The writers in namespaces see another boot id, bound over the system's, as writers on another machine of the same
// host name would on a shared disk, so a lock they hold is not taken for one left before the system started again.
const fakeBootId = join(tmpdir(), "ledgerlib-file-store-processes-boot-id");
const onAnotherBoot = [
  ...inNamespace,
  "sh",
  "-c",
  'mount --bind "$0" /proc/sys/kernel/random/boot_id && exec "$@"',
  fakeBootId,
];

describe.runIf(canUnshare)("createFileStore written from machines of one host name at once", () => {
  beforeAll(() => {
    writeFileSync(fakeBootId, "00000000-0000-4000-8000-000000000000\n");
  });
  afterAll(() => {
    rmSync(fakeBootId, { force: true });
  });
  const pool = usePool([
    ...Array.from({ length: half }, () => []),
    ...Array.from({ length: half }, () => onAnotherBoot),
  ]);

  it(`lets exactly one of ${half} processes here and ${half} with another boot id replace a journal of about 500 KB, in each of ${namespaceRoundCount} rounds`, async () => {
    expect(
      await failedRounds({ pool, rounds: namespaceRoundCount, padding: namespacePadding }),
    ).toEqual([]);
  });
});
