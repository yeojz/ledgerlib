import { describe, expect, it } from "vitest";
import { createFdWriter } from "./fd-writer.js";
import type { FdWriteSync } from "./fd-writer.js";

type Errno = Error & { code: string };

function errno(code: string): Errno {
  return Object.assign(new Error(code), { code });
}

/** A descriptor that takes what each step says: a byte count, at most what is offered, or an error code. */
function scripted(steps: readonly (number | string)[]) {
  const written: number[] = [];
  const calls: number[] = [];
  const waits: number[] = [];
  let step = 0;
  const writeSync: FdWriteSync = (_fd, bytes, offset, length) => {
    calls.push(length);
    const next = steps[step] ?? Number.POSITIVE_INFINITY;
    step += 1;
    if (typeof next === "string") {
      throw errno(next);
    }
    const taken = Math.min(next, length);
    for (const byte of bytes.subarray(offset, offset + taken)) {
      written.push(byte);
    }
    return taken;
  };
  return {
    writeSync,
    wait: (milliseconds: number) => {
      waits.push(milliseconds);
    },
    text: () => new TextDecoder().decode(new Uint8Array(written)),
    bytes: () => new Uint8Array(written),
    calls,
    waits,
  };
}

describe("createFdWriter", () => {
  it("writes a short text with one write of all its bytes", () => {
    const fd = scripted([]);
    const writer = createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait });
    writer.write("héllo\n");
    expect(fd.text()).toBe("héllo\n");
    expect(fd.calls).toEqual([7]);
    expect(writer.stopped()).toBeUndefined();
  });

  it("writes nothing for an empty text", () => {
    const fd = scripted([]);
    createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait }).write("");
    expect(fd.calls).toEqual([]);
  });

  it("writes the rest of a partial write", () => {
    const fd = scripted([2, 1, 0, 100]);
    createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait }).write("abcdefgh");
    expect(fd.text()).toBe("abcdefgh");
    expect(fd.calls).toEqual([8, 6, 5, 5]);
  });

  it("waits and tries again on EAGAIN, waiting longer each time up to a limit, and not after a write", () => {
    const busy = Array.from({ length: 10 }, () => "EAGAIN");
    const fd = scripted([...busy, 3, "EAGAIN", 100]);
    createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait }).write("abcdef");
    expect(fd.text()).toBe("abcdef");
    expect(fd.waits).toEqual([1, 2, 4, 8, 16, 32, 50, 50, 50, 50, 1]);
  });

  for (const code of ["EPIPE", "ECONNRESET", "ENOTCONN"]) {
    it(`stops at ${code}, drops the rest and every later text, and says the reader closed`, () => {
      const fd = scripted([3, code]);
      const writer = createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait });
      writer.write("abcdef");
      writer.write("more");
      expect(fd.text()).toBe("abc");
      expect(fd.calls).toEqual([6, 3]);
      expect(writer.stopped()).toEqual({ kind: "closed" });
    });
  }

  it("stops at any other error without throwing, keeps it, and drops every later text", () => {
    const fd = scripted([2, "ENOSPC"]);
    const writer = createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait });
    writer.write("abc");
    writer.write("more");
    expect(fd.text()).toBe("ab");
    expect(fd.calls).toEqual([3, 1]);
    const stopped = writer.stopped();
    expect(stopped?.kind).toBe("failed");
    expect(stopped?.kind === "failed" ? (stopped.error as { code?: string }).code : "").toBe(
      "ENOSPC",
    );
  });

  it("encodes a mebibyte of text at a time by default", () => {
    const fd = scripted([]);
    const text = "x".repeat(3 * 1024 * 1024 + 5);
    createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait }).write(text);
    expect(fd.calls).toEqual([1 << 20, 1 << 20, 1 << 20, 5]);
  });

  it("keeps a lone high surrogate and the pair after it whole at a piece length of 1", () => {
    const text = "\ud83d\ud83d\ude00\ud83dx\ude00";
    const fd = scripted([]);
    createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait, pieceLength: 1 }).write(text);
    expect(fd.bytes()).toEqual(new TextEncoder().encode(text));
  });

  it("encodes a long text a slice at a time, never cutting a surrogate pair", () => {
    const pair = "😀";
    for (let lead = 0; lead < 4; lead += 1) {
      const text = `${"a".repeat(lead)}${pair.repeat(30)}é`;
      for (const pieceLength of [1, 2, 3, 5]) {
        const fd = scripted([]);
        createFdWriter({ fd: 1, writeSync: fd.writeSync, wait: fd.wait, pieceLength }).write(text);
        expect(fd.text()).toBe(text);
        expect(Math.max(...fd.calls)).toBeLessThanOrEqual(4 * (pieceLength + 1));
      }
    }
  });
});
