export type SourceLocation = {
  readonly line: number;
  readonly column: number;
};

export function locate(source: string, offset: number): SourceLocation {
  if (offset < 0 || offset > source.length) {
    throw new RangeError(`Offset ${offset} is outside the source of length ${source.length}.`);
  }
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === "\n") {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}
