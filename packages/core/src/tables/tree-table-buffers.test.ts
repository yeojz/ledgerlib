import { afterEach, describe, expect, it, vi } from "vitest";
import { readTreeTable } from "./tree-table.js";

/*
 * The tree writer sizes its columns for the most rows a journal can have. When the tree is read,
 * each column is moved into one of exactly the rows written, and the writer's column is freed at
 * that moment rather than at the next collection, so a large journal never holds every writer
 * column and every tree column at once.
 */

const source = [
  "2024-01-10 Example payee",
  "    Assets:Bank:Checking  USD 100.00",
  "    Income:Salary",
  "",
  "P 2024-01-11 ACME USD 5.00",
  "",
].join("\n");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the tree table's buffers", () => {
  it("holds each column in a fixed buffer of exactly the rows written", () => {
    const { tree } = readTreeTable(source);
    for (const column of [tree.kind, tree.start, tree.end, tree.next]) {
      expect(column.buffer).toBeInstanceOf(ArrayBuffer);
      expect((column.buffer as ArrayBuffer).resizable).toBe(false);
      expect(column.byteOffset).toBe(0);
      expect(column.length).toBe(tree.count);
      expect(column.buffer.byteLength).toBe(tree.count * column.BYTES_PER_ELEMENT);
    }
  });

  it("frees each of the writer's columns as it moves it into the tree", () => {
    const transfer = vi.spyOn(ArrayBuffer.prototype, "transfer");
    const { tree } = readTreeTable(source);
    expect(transfer).toHaveBeenCalledTimes(4);
    const columns = [tree.kind, tree.start, tree.end, tree.next];
    for (const [index, call] of transfer.mock.calls.entries()) {
      const writerColumn = transfer.mock.contexts[index] as ArrayBuffer;
      const column = columns[index];
      expect(writerColumn.detached).toBe(true);
      expect(call).toEqual([tree.count * (column?.BYTES_PER_ELEMENT ?? 0)]);
      expect(transfer.mock.results[index]?.value).toBe(column?.buffer);
    }
  });
});
