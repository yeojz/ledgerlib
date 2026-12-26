import { pieceEndOf } from "./text-pieces.js";

/** The shape of `fs.writeSync` the writer uses: how many bytes of `bytes` from `offset` the descriptor took. */
export type FdWriteSync = (fd: number, bytes: Uint8Array, offset: number, length: number) => number;

/** Why the writer stopped: the reader closed early, or the descriptor failed with `error`. */
export type FdStop =
  | { readonly kind: "closed" }
  | { readonly kind: "failed"; readonly error: unknown };

export type FdWriter = {
  /** Writes all of `text`, or as much as the descriptor takes before the writer stops. */
  readonly write: (text: string) => void;
  /** Why the writer stopped, after which every text is dropped; undefined while it writes. */
  readonly stopped: () => FdStop | undefined;
};

/** About a mebibyte of text encoded at a time, so a long answer is never copied whole into bytes. */
const defaultPieceLength = 1 << 20;
const firstWait = 1;
const longestWait = 50;
/**
 * A reader that went away: a pipe's (EPIPE) or a socket's (ECONNRESET, or ENOTCONN, which macOS
 * gives for a socket pair whose reader has closed, as a child process's piped output is there).
 */
const readerGone: ReadonlySet<unknown> = new Set(["EPIPE", "ECONNRESET", "ENOTCONN"]);

function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null
    ? (error as { code?: unknown }).code
    : undefined;
}

/**
 * Writes text to a descriptor and returns only once the descriptor has taken it, so nothing waits
 * in memory behind a slow reader. A descriptor that is busy (EAGAIN) is waited on, a little longer
 * each time up to a limit, rather than polled in a loop. A reader that closes early (EPIPE, or
 * ECONNRESET or ENOTCONN on a socket) ends the writing quietly: the rest is dropped, as a reader
 * such as head asks. Any other failure, such as a full disk, ends it too and is kept, not thrown,
 * so the caller says it once and chooses the exit status.
 */
export function createFdWriter({
  fd,
  writeSync,
  wait,
  pieceLength = defaultPieceLength,
}: {
  readonly fd: number;
  readonly writeSync: FdWriteSync;
  readonly wait: (milliseconds: number) => void;
  readonly pieceLength?: number;
}): FdWriter {
  let stop: FdStop | undefined;
  const encoder = new TextEncoder();

  /** Writes every byte, or says why it stopped. */
  const writeBytes = (bytes: Uint8Array): FdStop | undefined => {
    let offset = 0;
    let delay = firstWait;
    while (offset < bytes.length) {
      try {
        offset += writeSync(fd, bytes, offset, bytes.length - offset);
        delay = firstWait;
      } catch (error) {
        const code = codeOf(error);
        if (readerGone.has(code)) {
          return { kind: "closed" };
        }
        if (code !== "EAGAIN") {
          return { kind: "failed", error };
        }
        wait(delay);
        delay = Math.min(delay * 2, longestWait);
      }
    }
    return undefined;
  };

  return {
    write: (text) => {
      let start = 0;
      while (stop === undefined && start < text.length) {
        const end = pieceEndOf(text, start, pieceLength);
        stop = writeBytes(encoder.encode(text.slice(start, end)));
        start = end;
      }
    },
    stopped: () => stop,
  };
}
