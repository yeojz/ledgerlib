export type SequenceEnd = "front" | "back";

/** Items kept in the order `compare` gives, cheap to change at either end and to insert into anywhere. */
export type SortedSequence<Item> = {
  readonly size: () => number;
  /** Places the item after every item that compares equal to it, so equal items keep insertion order. */
  readonly insert: (item: Item) => void;
  readonly peek: (end: SequenceEnd) => Item | undefined;
  /** Swaps the item at an end for one that sorts in the same place. */
  readonly replace: (end: SequenceEnd, item: Item) => void;
  readonly remove: (end: SequenceEnd) => void;
  readonly toArray: () => Item[];
  /** Replaces every item with these, which must already be in order. */
  readonly replaceAll: (items: readonly Item[]) => void;
};

// Blocks keep each insertion to a short splice, and the block list short enough to splice too.
const blockCapacity = 512;

/** The first index in [0, length) whose `isPast` holds, or `length`; `isPast` must hold for every later index. */
export function partitionPoint(length: number, isPast: (index: number) => boolean): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (isPast(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

function concatenated<Item>(blocks: readonly (readonly Item[])[]): Item[] {
  const items: Item[] = [];
  for (const block of blocks) {
    for (const item of block) {
      items.push(item);
    }
  }
  return items;
}

function chunked<Item>(items: readonly Item[], size: number): Item[][] {
  const blocks: Item[][] = [];
  for (let start = 0; start < items.length; start += size) {
    blocks.push(items.slice(start, start + size));
  }
  return blocks;
}

/** Told how many items each change copies or shifts, so a test can count work instead of timing it. */
export type CountMoves = (moved: number) => void;

export function createSortedSequence<Item>(
  compare: (left: Item, right: Item) => number,
  countMoves?: CountMoves,
): SortedSequence<Item> {
  let blocks: Item[][] = [];
  let size = 0;

  const sortsAfter = (item: Item, other: Item | undefined): boolean =>
    other === undefined || compare(other, item) > 0;

  const endBlock = (end: SequenceEnd): Item[] | undefined =>
    end === "front" ? blocks[0] : blocks[blocks.length - 1];

  const insert = (item: Item): void => {
    size += 1;
    const pastItem = partitionPoint(blocks.length, (index) =>
      sortsAfter(item, blocks[index]?.at(-1)),
    );
    const blockIndex = Math.min(pastItem, blocks.length - 1);
    const block = blocks[blockIndex];
    if (block === undefined) {
      blocks.push([item]);
      return;
    }
    const position = partitionPoint(block.length, (index) => sortsAfter(item, block[index]));
    countMoves?.(block.length - position);
    block.splice(position, 0, item);
    if (block.length > blockCapacity) {
      countMoves?.(blockCapacity / 2 + blocks.length - blockIndex);
      blocks.splice(blockIndex + 1, 0, block.splice(blockCapacity / 2));
    }
  };

  const replace = (end: SequenceEnd, item: Item): void => {
    const block = endBlock(end);
    if (block !== undefined) {
      block[end === "front" ? 0 : block.length - 1] = item;
    }
  };

  const remove = (end: SequenceEnd): void => {
    const block = endBlock(end);
    if (block === undefined) {
      return;
    }
    size -= 1;
    if (end === "front") {
      countMoves?.(block.length);
      block.shift();
    } else {
      block.pop();
    }
    if (block.length === 0) {
      if (end === "front") {
        countMoves?.(blocks.length);
        blocks.shift();
      } else {
        blocks.pop();
      }
    }
  };

  return {
    size: () => size,
    insert,
    peek: (end) => endBlock(end)?.at(end === "front" ? 0 : -1),
    replace,
    remove,
    toArray: () => {
      countMoves?.(size);
      return concatenated(blocks);
    },
    replaceAll: (items) => {
      countMoves?.(items.length);
      blocks = chunked(items, blockCapacity / 2);
      size = items.length;
    },
  };
}
