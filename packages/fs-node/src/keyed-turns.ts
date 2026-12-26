/** Runs a task once every task given before it for the same key has settled; `keys` counts the keys with a task not yet settled. */
export type KeyedTurns = {
  <Result>(key: string, task: () => Promise<Result>): Promise<Result>;
  readonly keys: () => number;
};

/**
 * Builds turns, so two writes to one journal in this process never interleave:
 * the second starts its version check only after the first has put its text in place. A key's
 * entry is dropped once its last task settles, so the map holds only journals being written.
 */
export function createKeyedTurns(): KeyedTurns {
  const tails = new Map<string, Promise<void>>();
  const inTurn = <Result>(key: string, task: () => Promise<Result>): Promise<Result> => {
    const previous = tails.get(key) ?? Promise.resolve();
    const result = previous.then(task);
    // A failed write must not stop the writes queued behind it; its caller still sees the rejection.
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) {
        tails.delete(key);
      }
    });
    return result;
  };
  return Object.assign(inTurn, { keys: () => tails.size });
}
