import { createHash } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";
import {
  isJournalStoreError,
  JournalStoreError,
  type IncludeResolution,
  type JournalSource,
  type StoredJournal,
} from "@ledgerlib/store";
import { resolveIncludeInFolders, type DiskSpace } from "@ledgerlib/fs-node/internal";
import type { CliIo } from "./cli-io.js";
import { unreadableFileMessage } from "./unreadable-file.js";

/**
 * The token every store gives, the first 16 bytes of the SHA-256 of the text's UTF-8, as the orchestrator's
 * versionOfText computes it, here with node:crypto, many times faster on a large journal: the
 * command-line tool hashes every file it reads on every command.
 */
export function journalVersionOf(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

/**
 * The disk's own failure, or an io that threw, as the store's failure rather than a raw error. A
 * store refusal is passed on as it is, read by its shape, since one from another copy of the class
 * is not an instance of this one.
 */
function storeFailure(error: unknown): unknown {
  if (isJournalStoreError(error)) {
    return error;
  }
  const cause = error instanceof Error ? error.message : String(error);
  return new JournalStoreError(
    "store/failed",
    `Cannot resolve an include line: ${cause}. Try again once that is resolved.`,
  );
}

/**
 * The space of a run: the real folder of each journal named on the command line and everything below it, with
 * addresses relative to the working folder's real path, as the tool's diagnostics print paths.
 */
function spaceOf({ io, named }: { io: CliIo; named: readonly string[] }): DiskSpace {
  const cwd = io.realPath(io.cwd());
  const top = cwd.kind === "found" ? cwd.path : io.cwd();
  const folders = named.flatMap((address) => {
    const folder = io.realPath(dirname(resolve(io.cwd(), address)));
    return folder.kind === "found" ? [folder.path] : [];
  });
  return {
    folders,
    top,
    described: "the folders of the journals named on the command line",
  };
}

function canonicalAddressOf({ io, address }: { io: CliIo; address: string }): string {
  const cwd = io.realPath(io.cwd());
  const real = io.realPath(resolve(io.cwd(), address));
  if (cwd.kind !== "found" || real.kind !== "found") {
    return address;
  }
  return relative(cwd.path, real.path).split(sep).join("/");
}

/**
 * The command-line tool's store, built for one run knowing the journals named on its command line. An address is a path
 * relative to the working folder; its space is the folder of each named journal and everything below it, by real path.
 */
export function createCliStore({
  io,
  named,
}: {
  io: CliIo;
  named: readonly string[];
}): JournalSource {
  return {
    // The command-line tool names its journals and never lists a folder.
    list: () => Promise.resolve([]),
    // An address the command-line tool gives is the path of a file it reads.
    read: (address) =>
      new Promise<StoredJournal>((resolveRead) => {
        let text: string;
        try {
          text = io.readFile(address);
        } catch {
          throw new JournalStoreError(
            io.isFile(address) ? "journal/unreadable" : "journal/missing",
            unreadableFileMessage(address),
          );
        }
        resolveRead({
          address: canonicalAddressOf({ io, address }),
          text,
          version: journalVersionOf(text),
        });
      }),
    resolveInclude: (include) =>
      new Promise<IncludeResolution>((resolveInclude) => {
        try {
          resolveInclude(resolveIncludeInFolders({ io, space: spaceOf({ io, named }), include }));
        } catch (error) {
          throw storeFailure(error);
        }
      }),
  };
}
