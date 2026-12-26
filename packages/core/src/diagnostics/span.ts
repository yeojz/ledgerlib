/** Half-open range of UTF-16 code-unit offsets into the journal source. */
export type Span = {
  readonly start: number;
  readonly end: number;
};
