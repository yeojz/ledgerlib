// ledger 3.4.1's observed column widths, which differ from UAX #11: emoji and spacing marks take
// one column, while nonspacing marks, enclosing marks, format characters and Hangul medial and
// final jamo take none. The register layout has to pad exactly as ledger does, so these are copied.
const wideRanges: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

const zeroWidthCategory = /^[\p{Mn}\p{Me}\p{Cf}]$/u;
const asciiLimit = 0x80;
const softHyphen = 0xad;
const hangulJamoTail: readonly [number, number] = [0x1160, 0x11ff];

function isZeroWidth(codePoint: number): boolean {
  if (codePoint === softHyphen) {
    return false;
  }
  const [first, last] = hangulJamoTail;
  return (
    (codePoint >= first && codePoint <= last) ||
    zeroWidthCategory.test(String.fromCodePoint(codePoint))
  );
}

function isWide(codePoint: number): boolean {
  return wideRanges.some(([first, last]) => codePoint >= first && codePoint <= last);
}

// Every code point below 0x80 is one column, control characters included: none is a mark, a
// format character or wide. Answering it here keeps the common case free of the slower checks.
function codePointWidth(codePoint: number): number {
  if (codePoint < asciiLimit) {
    return 1;
  }
  if (isZeroWidth(codePoint)) {
    return 0;
  }
  return isWide(codePoint) ? 2 : 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (let index = 0; index < text.length; index += 1) {
    const codePoint = text.codePointAt(index) ?? 0;
    width += codePointWidth(codePoint);
    if (codePoint > 0xffff) {
      index += 1;
    }
  }
  return width;
}

// The longest prefix of at most `columns` columns, topped up with dots to exactly `columns`.
// Stopping once the limit is reached drops a following zero-width mark, as ledger does.
export function keepLeadingColumns(text: string, columns: number): string {
  let kept = "";
  let keptWidth = 0;
  for (const character of text) {
    const width = codePointWidth(character.codePointAt(0) ?? 0);
    if (keptWidth >= columns || keptWidth + width > columns) {
      break;
    }
    kept += character;
    keptWidth += width;
  }
  return kept + ".".repeat(columns - keptWidth);
}

// The longest suffix of at most `columns` columns, with dots on the left up to exactly `columns`.
// A zero-width code point at the limit is still admitted, as ledger does.
export function keepTrailingColumns(text: string, columns: number): string {
  const characters = Array.from(text);
  let start = characters.length;
  let keptWidth = 0;
  while (start > 0) {
    const width = codePointWidth(characters[start - 1]?.codePointAt(0) ?? 0);
    if (keptWidth + width > columns) {
      break;
    }
    start -= 1;
    keptWidth += width;
  }
  return ".".repeat(columns - keptWidth) + characters.slice(start).join("");
}

export function padEndToWidth(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - displayWidth(text)));
}

export function padStartToWidth(text: string, width: number): string {
  return " ".repeat(Math.max(0, width - displayWidth(text))) + text;
}
