const sleeper = new Int32Array(new SharedArrayBuffer(4));

/** Blocks this thread for `milliseconds` without using the processor, as a busy descriptor drains. */
export function blockingSleep(milliseconds: number): void {
  Atomics.wait(sleeper, 0, 0, milliseconds);
}
