import type { ConfigIo, FolderIo } from "@ledgerlib/fs-node/internal";

export type CliIo = ConfigIo &
  FolderIo & {
    cwd(): string;
    writeStdout(text: string): void;
    writeStderr(text: string): void;
    /**
     * Whether standard output has stopped taking text, its reader closed early or the descriptor
     * failed, so a command printing in pieces asks for no more. Absent where output never stops.
     */
    stdoutStopped?(): boolean;
    now(): Date;
    newUuid(): string;
    /** A file's bytes as they are on the disk, so a command that prints the file back can refuse what it would change. */
    readFileBytes(path: string): Uint8Array;
  };
