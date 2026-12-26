import type {
  IncludeRequest,
  IncludeResolution,
  JournalSource,
  StoredJournal,
} from "@ledgerlib/store";

function includeKeyOf({ from, path, assumePresent }: IncludeRequest): string {
  return JSON.stringify([from, path, assumePresent ?? null]);
}

/**
 * The store one command reads through: each address is read once and each include line resolved
 * once, and every later request of the command is answered with what that first read gave. A
 * register printed a page at a time asks the orchestrator once a page, so every page reads the same
 * journals, as a register asked whole reads them once, and a file changed while it prints changes
 * nothing it prints. Reading afresh for each page read and hashed the journals again every time:
 * at 1,000,000 transactions three quarters of the command's time.
 */
export function readingOnce(source: JournalSource): JournalSource {
  const reads = new Map<string, Promise<StoredJournal>>();
  const includes = new Map<string, Promise<IncludeResolution>>();
  return {
    list: () => source.list(),
    read: (address) => {
      let read = reads.get(address);
      if (read === undefined) {
        read = source.read(address);
        reads.set(address, read);
      }
      return read;
    },
    resolveInclude: (include) => {
      const key = includeKeyOf(include);
      let resolution = includes.get(key);
      if (resolution === undefined) {
        resolution = source.resolveInclude(include);
        includes.set(key, resolution);
      }
      return resolution;
    },
  };
}
