/** Spreading into `push(...)` overflows the engine's argument limit on large inputs. */
export function appendAll<Item>(target: Item[], items: readonly Item[]): void {
  for (const item of items) {
    target.push(item);
  }
}
