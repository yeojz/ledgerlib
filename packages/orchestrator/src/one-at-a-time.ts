/** Runs tasks one after another, so a task that starts has seen the effects of every task before it. */
export type OneAtATime = <Result>(task: () => Promise<Result>) => Promise<Result>;

export function createOneAtATime(): OneAtATime {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    // A failed task must not stop the tasks queued behind it; its caller still sees the rejection.
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
