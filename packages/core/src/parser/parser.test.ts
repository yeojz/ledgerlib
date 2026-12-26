import { describe, expect, it } from "vitest";
import { parse } from "./parser.js";
import {
  entryKindsOf,
  onlyTransaction,
  readChecked,
  reassembleEntries,
} from "../../test-support/read-checked.js";

const parseChecked = readChecked;

const codesOf = (source: string): string[] =>
  parseChecked(source).diagnostics.map((diagnostic) => diagnostic.code);

const SIMPLE = "2024-01-05 Corner Shop\n  Expenses:Groceries  $12.50\n  Assets:Bank:Checking\n";

describe("line diagnostic boundaries", () => {
  it.each([
    ["orphan posting", "; 𠀀\r\n  A  $5 \t", "syntax/orphan-line", "  A  $5 \t"],
    [
      "unmatched block closer",
      "; 𠀀\r\nend comment \t",
      "syntax/unmatched-comment-block-end",
      "end comment \t",
    ],
    [
      "unclosed block opener",
      "; 𠀀\r\ncomment x \t",
      "syntax/unclosed-comment-block",
      "comment x \t",
    ],
  ])("keeps the %s range exact across line endings", (_label, base, code, excerpt) => {
    for (const newline of ["", "\n", "\r\n"]) {
      const source = base + newline;
      const { diagnostics } = parseChecked(source);
      const diagnostic = diagnostics.find((item) => item.code === code);
      const start = source.indexOf(excerpt);
      expect(diagnostic).toBeDefined();
      expect(diagnostic?.span).toEqual({ start, end: start + excerpt.length });
      expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe(excerpt);
    }
  });
});

describe("line diagnostic boundaries without trailing whitespace", () => {
  it.each([
    ["orphan posting", "  A  $5", "syntax/orphan-line"],
    ["unmatched block closer", "end comment", "syntax/unmatched-comment-block-end"],
    ["unclosed block opener", "comment x", "syntax/unclosed-comment-block"],
  ])("ends the %s range at its final content token", (_label, excerpt, code) => {
    for (const newline of ["", "\n", "\r\n"]) {
      const source = `; 𠀀\r\n${excerpt}${newline}`;
      const { diagnostics } = parseChecked(source);
      const diagnostic = diagnostics.find((item) => item.code === code);
      const start = source.indexOf(excerpt);
      expect(diagnostic?.span).toEqual({ start, end: start + excerpt.length });
    }
  });
});

describe("parse structure", () => {
  it("returns an empty journal for an empty source", () => {
    const { tables, diagnostics } = parseChecked("");
    expect(tables.entries).toEqual([]);
    expect(diagnostics).toEqual([]);
  });

  it("reads a transaction with its postings", () => {
    const transaction = onlyTransaction(parseChecked(SIMPLE).tables);
    expect(transaction.date).toEqual({ year: 2024, month: 1, day: 5 });
    expect(transaction.status).toBe("uncleared");
    expect(transaction.payee).toBe("Corner Shop");
    expect(transaction.code).toBeUndefined();
    expect(transaction.postings.map((posting) => posting.account)).toEqual([
      "Expenses:Groceries",
      "Assets:Bank:Checking",
    ]);
    expect(transaction.postings[0]?.amount?.value.quantity).toBe(1250n);
    expect(transaction.postings[1]?.amount).toBeUndefined();
    expect(transaction.postings[1]?.text).toBe("  Assets:Bank:Checking\n");
  });

  it.each([
    ["", "uncleared"],
    ["* ", "cleared"],
    ["! ", "pending"],
  ])("maps status mark %j to %s", (mark, status) => {
    const transaction = onlyTransaction(
      parseChecked(`2024/01/05 ${mark}(A-1) Shop\n  A  1\n`).tables,
    );
    expect(transaction.status).toBe(status);
    expect(transaction.code).toBe("A-1");
  });

  it("keeps blank lines between entries out of the entries", () => {
    const source = `${SIMPLE}\n  \n${SIMPLE}`;
    const { tables } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(["transaction", "transaction"]);
    const [first, second] = tables.entries;
    expect(first?.text).toBe(SIMPLE);
    expect(second?.text).toBe(SIMPLE);
    expect(source.slice(first?.end, second?.start)).toBe("\n  \n");
  });

  it("ends an entry at the next unindented line without a blank line", () => {
    const { tables } = parseChecked(`${SIMPLE}; between\n${SIMPLE}`);
    expect(entryKindsOf(tables)).toEqual(["transaction", "comment", "transaction"]);
  });

  it("accepts a header with no postings and an empty payee", () => {
    const { tables, diagnostics } = parseChecked("2024-01-05\n");
    expect(diagnostics).toEqual([]);
    const transaction = onlyTransaction(tables);
    expect(transaction.payee).toBe("");
    expect(transaction.postings).toEqual([]);
  });

  it("does not treat a second elided amount as a syntax error", () => {
    expect(codesOf("2024-01-05 Shop\n  A\n  B\n")).toEqual([]);
  });

  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("preserves %s line endings", (_name, newline) => {
    const source = SIMPLE.replaceAll("\n", newline) + newline + "; end" + newline;
    const { tables, diagnostics } = parseChecked(source);
    expect(diagnostics).toEqual([]);
    expect(entryKindsOf(tables)).toEqual(["transaction", "comment"]);
    expect(tables.entries[1]?.text).toBe(`; end${newline}`);
  });

  it("accepts a source without a final newline", () => {
    const { tables, diagnostics } = parseChecked("2024-01-05 Shop\n  A  1\n  B");
    expect(diagnostics).toEqual([]);
    expect(onlyTransaction(tables).postings.map((posting) => posting.text)).toEqual([
      "  A  1\n",
      "  B",
    ]);
  });
});

describe("parse comments and metadata", () => {
  it("reads a byte order mark before a first comment line with a further word as part of that comment, as ledger ignores it, and refuses it before anything else", () => {
    for (const lead of [";", "#", "%", "|", "*"]) {
      const { tables, diagnostics } = parse(`\uFEFF${lead} note\n`);
      expect(diagnostics).toEqual([]);
      const [entry] = tables.entries;
      expect(entry?.kind).toBe("comment");
      expect(entry?.kind === "comment" ? [entry.marker, entry.body] : []).toEqual([lead, "note"]);
    }
    // Ledger reads a marked first line as a directive named by its first word, the mark
    // included, which it ignores when an argument follows and refuses when none does.
    for (const first of [
      "; two words",
      ";a\tb",
      "* Heading",
      "#ledgerlib plugin uses accounts",
      ";\t\tx",
      "; \fx",
      "; x\v",
      "; \v x",
    ]) {
      expect(parse(`\uFEFF${first}\n`).diagnostics, first).toEqual([]);
    }
    expect(parse("\uFEFF; x\r\n").diagnostics).toEqual([]);
    for (const first of [
      ";note",
      ";",
      "#",
      "*",
      "|x",
      "%",
      "#x ",
      "; ",
      "#\t",
      ";note\r",
      "#ledgerlib",
      " #ledgerlib plugin uses accounts",
      // Ledger trims the argument as C whitespace, so a form feed or vertical tab alone is none.
      "; \v",
      "; \f",
      ";x \v",
      "| \f",
      ";ledgerlib \f",
      "; \v\r",
      ";\vx",
    ]) {
      expect(
        parse(`\uFEFF${first}\n`).diagnostics.map(({ code }) => code),
        JSON.stringify(first),
      ).toEqual(["syntax/unexpected-text"]);
    }
    expect(parse("\uFEFF;note").diagnostics.map(({ code }) => code)).toEqual([
      "syntax/unexpected-text",
    ]);
    for (const first of ["account Assets:Bank:Checking", "2024-01-02 Shop", ""]) {
      expect(
        parse(`\uFEFF${first}\n`).diagnostics.map(({ code }) => code),
        first,
      ).toEqual(["syntax/unexpected-text"]);
    }
    expect(parse("; first\n\uFEFF; second\n").diagnostics.map(({ code }) => code)).toEqual([
      "syntax/unexpected-text",
    ]);
  });

  const source = [
    "2024-03-01 Shop  ; header note",
    "  ; receipt: R-1",
    "  Expenses:Groceries  $5.00  ; posting note",
    "    ; owner: household",
    "  Assets:Bank:Checking",
    "",
  ].join("\n");

  it("gives header comments to the transaction", () => {
    const transaction = onlyTransaction(parseChecked(source).tables);
    expect(transaction.comments.map((comment) => comment.body)).toEqual([
      "header note",
      "receipt: R-1",
    ]);
    expect(transaction.metadata.map((metadata) => metadata.key)).toEqual(["receipt"]);
  });

  it("gives the posting note and following comment lines to the posting", () => {
    const [first, second] = onlyTransaction(parseChecked(source).tables).postings;
    expect(first?.comments.map((comment) => comment.body)).toEqual([
      "posting note",
      "owner: household",
    ]);
    expect(first?.metadata.map((metadata) => metadata.key)).toEqual(["owner"]);
    expect(first?.text).toBe(
      "  Expenses:Groceries  $5.00  ; posting note\n    ; owner: household\n",
    );
    expect(second?.comments).toEqual([]);
  });

  it("keeps a comment-only transaction body on the transaction", () => {
    const transaction = onlyTransaction(
      parseChecked("2024-03-01 Shop\n  ; first: one\n  ; plain note\n").tables,
    );

    expect(transaction.postings).toEqual([]);
    expect(transaction.comments.map((comment) => comment.body)).toEqual([
      "first: one",
      "plain note",
    ]);
    expect(transaction.metadata.map((metadata) => metadata.key)).toEqual(["first"]);
    expect(transaction.metadata[0]).toEqual(transaction.comments[0]?.metadata);
    expect(transaction.text).toBe("2024-03-01 Shop\n  ; first: one\n  ; plain note\n");
  });

  it("keeps inline and following comments on an elided-amount posting", () => {
    const elidedSource = `2024-03-01 Shop
  Assets:Cash  ; inline: note
    ; following: note
`;
    const transaction = onlyTransaction(parseChecked(elidedSource).tables);
    const [posting] = transaction.postings;
    if (posting === undefined) {
      throw new Error("expected an elided-amount posting");
    }

    expect(posting.amount).toBeUndefined();
    expect(posting.comments.map((comment) => comment.body)).toEqual([
      "inline: note",
      "following: note",
    ]);
    expect(posting.metadata.map((metadata) => metadata.key)).toEqual(["inline", "following"]);
    expect(posting.metadata[0]).toEqual(posting.comments[0]?.metadata);
    expect(posting.metadata[1]).toEqual(posting.comments[1]?.metadata);
    expect(posting.text).toBe("  Assets:Cash  ; inline: note\n    ; following: note\n");
  });

  it("keeps transaction and posting metadata in comment order", () => {
    const transaction = onlyTransaction(
      parseChecked(
        "2024-03-01 Shop  ; first: one\n" +
          "  ; plain transaction comment\n" +
          "  ; second: two\n" +
          "  Assets:Cash  1\n" +
          "    ; posting-first: one\n" +
          "    ; plain posting comment\n" +
          "    ; posting-second: two\n" +
          "  Equity:Opening\n",
      ).tables,
    );
    const firstPosting = transaction.postings[0];
    if (firstPosting === undefined) {
      throw new Error("expected the first posting to exist");
    }
    expect(transaction.metadata.map((metadata) => metadata.key)).toEqual(["first", "second"]);
    expect(transaction.metadata[0]).toEqual(transaction.comments[0]?.metadata);
    expect(transaction.metadata[1]).toEqual(transaction.comments[2]?.metadata);
    expect(transaction.comments[1]?.metadata).toBeUndefined();
    expect(firstPosting.metadata.map((metadata) => metadata.key)).toEqual([
      "posting-first",
      "posting-second",
    ]);
    expect(firstPosting.metadata[0]).toEqual(firstPosting.comments[0]?.metadata);
    expect(firstPosting.metadata[1]).toEqual(firstPosting.comments[2]?.metadata);
    expect(firstPosting.comments[1]?.metadata).toBeUndefined();
  });

  it("keeps each run of comment lines with the posting before the next posting", () => {
    const transaction = onlyTransaction(
      parseChecked(
        "2024-03-01 Shop\n" +
          "  Assets:Cash  1\n" +
          "    ; first: one\n" +
          "    ; second: two\n" +
          "  Expenses:Food  1\n" +
          "  Equity:Opening\n",
      ).tables,
    );
    const [cash, food, equity] = transaction.postings;
    if (cash === undefined || food === undefined || equity === undefined) {
      throw new Error("expected three postings");
    }

    expect(cash.comments.map((comment) => comment.body)).toEqual(["first: one", "second: two"]);
    expect(cash.metadata.map((metadata) => metadata.key)).toEqual(["first", "second"]);
    expect(cash.metadata[0]).toEqual(cash.comments[0]?.metadata);
    expect(cash.text).toBe("  Assets:Cash  1\n    ; first: one\n    ; second: two\n");
    expect(food.comments).toEqual([]);
    expect(food.text).toBe("  Expenses:Food  1\n");
    expect(equity.comments).toEqual([]);
    expect(equity.text).toBe("  Equity:Opening\n");
  });

  it("reads a top-level comment as one entry including its newline", () => {
    const { tables } = parseChecked("# just a remark\n");
    const [entry] = tables.entries;
    expect(entry?.kind).toBe("comment");
    expect(entry?.text).toBe("# just a remark\n");
  });
});

describe("parse directives", () => {
  const source = "commodity EUR  ; euro\n  note Euro\n  ; remark\n  format 1,000.00 EUR\n";

  it("reads keyword, argument, comments and body lines", () => {
    const { tables, diagnostics } = parseChecked(source);
    expect(diagnostics).toEqual([]);
    const [entry] = tables.entries;
    if (entry?.kind !== "directive") {
      throw new Error("expected a directive");
    }
    expect(entry.keyword).toBe("commodity");
    expect(entry.argument).toBe("EUR");
    expect(entry.comments.map((comment) => comment.body)).toEqual(["euro", "remark"]);
    expect(entry.body.map((line) => [line.keyword, line.argument])).toEqual([
      ["note", "Euro"],
      ["format", "1,000.00 EUR"],
    ]);
    expect(entry.body[0]?.text).toBe("  note Euro\n");
  });

  it("uses an empty argument when none is written", () => {
    const [entry] = parseChecked("account\n").tables.entries;
    expect(entry?.kind === "directive" && entry.argument).toBe("");
  });
});

describe("parse recovery", () => {
  it("turns a bad date into an invalid entry and keeps the neighbours", () => {
    const source = `${SIMPLE}\n2024-02-30 Shop\n  A  1\n  B\n\n${SIMPLE}`;
    const { tables, diagnostics } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(["transaction", "invalid", "transaction"]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ severity: "error", code: "syntax/invalid-date" });
    expect(source.slice(diagnostics[0]?.span.start, diagnostics[0]?.span.end)).toBe("2024-02-30");
  });

  type Case = readonly [
    source: string,
    entryKinds: readonly string[],
    diagnostics: readonly (readonly [code: string, spanText: string])[],
  ];
  const T = "2024-01-05 Shop\n";
  it.each<Case>([
    ["2024-1-5 Shop\n  A  1\n", ["invalid"], [["syntax/invalid-date", "2024-1-5"]]],
    ["2024-01/05 Shop\n  A  1\n", ["invalid"], [["syntax/invalid-date", "2024-01/05"]]],
    ["2023/02/29 Shop\n  A  1\n", ["invalid"], [["syntax/invalid-date", "2023/02/29"]]],
    ["1399-12-31 Shop\n  A  1\n", ["invalid"], [["syntax/invalid-date", "1399-12-31"]]],
    ["10000-01-01 Shop\n  A  1\n", ["invalid"], [["syntax/invalid-date", "10000-01-01"]]],
    [`${T}  A  1,5, EUR\n  B\n`, ["invalid"], [["syntax/invalid-amount", "1,5,"]]],
    [`${T}  A  -$-5\n  B\n`, ["invalid"], [["syntax/invalid-amount", "-"]]],
    [`${T}  (A)  $5\n  B\n`, ["invalid"], [["syntax/unsupported", "(A)"]]],
    [`${T}  [A]  $5\n  B\n`, ["invalid"], [["syntax/unsupported", "[A]"]]],
    [`${T}  * A  $5\n  B\n`, ["invalid"], [["syntax/unsupported", "* A"]]],
    [`${T}  ! A  $5\n  B\n`, ["invalid"], [["syntax/unsupported", "! A"]]],
    [`${T}  *A  $1\n  B\n`, ["invalid"], [["syntax/unsupported", "*A"]]],
    [`${T}  !A  $1\n  B\n`, ["invalid"], [["syntax/unsupported", "!A"]]],
    [`${T}  A  10 ACME @ $5 $6\n  B\n`, ["invalid"], [["syntax/unexpected-text", "$6"]]],
    [`${T}  A  $5 = $9\n  B\n`, ["invalid"], [["syntax/unexpected-text", "= $9"]]],
    [`${T}  A  ten dollars\n  B\n`, ["invalid"], [["syntax/unexpected-text", "ten dollars"]]],
    ["?? junk\n", ["invalid"], [["syntax/unexpected-text", "?? junk"]]],
    ["  A  $5\n", ["invalid"], [["syntax/orphan-line", "  A  $5"]]],
    ["; remark\n  A  $5\n", ["comment", "invalid"], [["syntax/orphan-line", "  A  $5"]]],
    [`${T}  A  $5\n\n  B  $5\n`, ["transaction", "invalid"], [["syntax/orphan-line", "  B  $5"]]],
    ["~ Monthly\n  A  $5\n  B\n", ["periodic-transaction"], []],
    ["~ Monthly\n  A  $5..\n  B\n", ["invalid"], [["syntax/unexpected-text", ".."]]],
    [
      "= expr\n  A  $5\n\n2024-01-05 Shop\n  A  1\n",
      ["invalid", "transaction"],
      [["syntax/unexpected-text", "= expr"]],
    ],
  ])("reads %j as entries %j with diagnostics %j", (source, entryKinds, expected) => {
    const { tables, diagnostics } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(entryKinds);
    expect(
      diagnostics.map((diagnostic) => [
        diagnostic.code,
        source.slice(diagnostic.span.start, diagnostic.span.end),
      ]),
    ).toEqual(expected);
  });

  it("points at the exact span of the bad token", () => {
    const source = "2024-01-05 Shop\n  A  1,5, EUR\n  B\n";
    const [diagnostic] = parseChecked(source).diagnostics;
    expect(source.slice(diagnostic?.span.start, diagnostic?.span.end)).toBe("1,5,");
  });

  it("keeps UTF-16 offsets and lossless recovery after a supplementary character", () => {
    const source =
      "2024-01-05 \u{20000}\r\n  Assets:Food  1.50 EUR\r\n\r\n" +
      "2024-01-06 \u{20000}\r\n  Assets:Food  1,5, EUR\r\n  Assets:Cash\r\n";
    const { tables, diagnostics } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(["transaction", "invalid"]);
    expect(diagnostics).toHaveLength(1);
    expect(source.slice(diagnostics[0]?.span.start, diagnostics[0]?.span.end)).toBe("1,5,");
    const transaction = tables.entries[0];
    if (transaction === undefined) {
      throw new Error("expected the valid transaction to remain in the journal");
    }
    expect(transaction.text).toBe(source.slice(transaction.start, transaction.end));
    expect(transaction.text).toBe("2024-01-05 \u{20000}\r\n  Assets:Food  1.50 EUR\r\n");
    expect(tables.entries[1]?.start).toBe(source.indexOf("2024-01-06"));
    expect(tables.entries[1]?.end).toBe(source.length);
  });

  it("reports every error inside one entry", () => {
    const source = "2024-02-30 Shop\n  (A)  $5\n  B  1,5, EUR\n";
    const { tables, diagnostics } = parseChecked(source);
    expect(tables.entries).toHaveLength(1);
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "syntax/invalid-date",
      "syntax/unsupported",
      "syntax/invalid-amount",
    ]);
  });

  it("keeps failed posting diagnostics in source order across comments and recovers at the next transaction", () => {
    const source =
      "2024-01-05 Shop\n" +
      "  Assets:Cash  1,5, EUR\n" +
      "    ; follows the first posting\n" +
      "  Expenses:Food  2,5, EUR\n" +
      "    ; follows the second posting\n" +
      "\n" +
      "2024-01-06 Later\n" +
      "  Assets:Cash  1\n";
    const { tables, diagnostics } = parseChecked(source);

    expect(entryKindsOf(tables)).toEqual(["invalid", "transaction"]);
    expect(
      diagnostics.map((diagnostic) => source.slice(diagnostic.span.start, diagnostic.span.end)),
    ).toEqual(["1,5,", "2,5,"]);
  });

  it("reports unexpected tokens from multiple lines in the same invalid entry in source order", () => {
    const source = "2024-01-05 Shop\n  Assets:Cash  $\n  Expenses:Food  @\n";
    const { tables, diagnostics } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid"]);
    expect(
      diagnostics.map((diagnostic) => [
        diagnostic.code,
        source.slice(diagnostic.span.start, diagnostic.span.end),
      ]),
    ).toEqual([
      ["syntax/unexpected-text", "$"],
      ["syntax/unexpected-text", "@"],
    ]);
  });

  it("makes one invalid entry per orphan line", () => {
    const { tables } = parseChecked("  A  $5\n  B  $5\n");
    expect(entryKindsOf(tables)).toEqual(["invalid", "invalid"]);
  });

  it("recovers across CRLF sources", () => {
    const source = "2024-02-30 Shop\r\n  A  1\r\n\r\n2024-02-01 Shop\r\n  A  1\r\n";
    const { tables, diagnostics } = parseChecked(source);
    expect(entryKindsOf(tables)).toEqual(["invalid", "transaction"]);
    expect(diagnostics).toHaveLength(1);
  });
});

// These cases call parse() and not readChecked, as on main: a second read of 150,000 lines
// would only make them slower.
describe("parse very large entries", () => {
  const LINE_COUNT = 150000;

  it("reports every unsupported posting line of one malformed entry", () => {
    const source = "2024-01-01 Corner Shop\n" + "  (Assets:Cash)  $1\n".repeat(LINE_COUNT);
    const { tables, diagnostics } = parse(source);
    expect(entryKindsOf(tables)).toEqual(["invalid"]);
    expect(diagnostics).toHaveLength(LINE_COUNT);
    expect(reassembleEntries(tables, source)).toBe(source);
  });

  it("reads one transaction with a very large number of postings", () => {
    const source = "2024-01-01 Corner Shop\n" + "  Expenses:Groceries  $1\n".repeat(LINE_COUNT);
    const { tables, diagnostics } = parse(source);
    expect(diagnostics).toEqual([]);
    expect(onlyTransaction(tables).postings).toHaveLength(LINE_COUNT);
    expect(reassembleEntries(tables, source)).toBe(source);
  });

  it("reads one directive with a very large body", () => {
    const source = "commodity EUR\n" + "  note Euro\n  ; remark\n".repeat(LINE_COUNT / 2);
    const { tables, diagnostics } = parse(source);
    const [entry] = tables.entries;
    expect(diagnostics).toEqual([]);
    expect(entry?.kind === "directive" && entry.body).toHaveLength(LINE_COUNT / 2);
    expect(entry?.kind === "directive" && entry.comments).toHaveLength(LINE_COUNT / 2);
    expect(reassembleEntries(tables, source)).toBe(source);
  });

  it("keeps a very long run of blank lines", () => {
    const source = "\n".repeat(LINE_COUNT);
    const { tables, diagnostics } = parse(source);
    expect(tables.entries).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(reassembleEntries(tables, source)).toBe(source);
  });
});

function onlyBlock(source: string) {
  const result = parseChecked(source);
  const [entry] = result.tables.entries;
  if (entry?.kind !== "comment-block") {
    throw new Error(`expected a comment block, got ${entry?.kind}`);
  }
  return { block: entry, result };
}

describe("parse comment blocks", () => {
  it("reads a block without an argument", () => {
    const source = "comment\nignored\nend comment\n";
    const { block, result } = onlyBlock(source);
    expect(block.argument).toBe("");
    expect(block.body).toBe("ignored\n");
    expect(result.tables.entries).toHaveLength(1);
    expect(result.diagnostics).toEqual([]);
  });

  it("trims the argument and covers the body span exactly", () => {
    const source = 'comment  ledgerlib x  \n{\n  "a": 1\n}\nend comment\n';
    const { block } = onlyBlock(source);
    expect(block.argument).toBe("ledgerlib x");
    expect(source.slice(block.bodySpan.start, block.bodySpan.end)).toBe(block.body);
    expect(block.body).toBe('{\n  "a": 1\n}\n');
  });

  it("gives an empty body an empty span after the opening line", () => {
    const source = "comment\nend comment\n";
    const { block } = onlyBlock(source);
    expect(block.body).toBe("");
    expect(block.bodySpan).toEqual({ start: 8, end: 8 });
  });

  it("produces no entries or diagnostics for body lines that look like journal text", () => {
    const source =
      "comment\n2024-01-02 Hidden\n  Assets:Bank:Checking  1 SGD\n  end comment\ncomment\n{\n!! 12\nend comment trailing\n" +
      SIMPLE;
    const result = parseChecked(source);
    expect(entryKindsOf(result.tables)).toEqual(["comment-block", "transaction"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps CRLF in the body", () => {
    const { block } = onlyBlock("comment x\r\none\r\ntwo\r\nend comment\r\n");
    expect(block.body).toBe("one\r\ntwo\r\n");
  });

  it("warns on the opening line when the block is never closed and keeps the text", () => {
    const source = "; lead\ncomment x\nbody\n";
    const result = parseChecked(source);
    const block = result.tables.entries[1];
    expect(block?.kind).toBe("comment-block");
    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        code: "syntax/unclosed-comment-block",
        message: "This comment block is never closed, so it runs to the end of the journal",
        span: { start: 7, end: 16 },
      },
    ]);
  });

  it.each(["end comment", "end test", "end comment trailing"])(
    "rejects %s with no open block",
    (line) => {
      const result = parseChecked(`${line}\n`);
      expect(entryKindsOf(result.tables)).toEqual(["invalid"]);
      expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "syntax/unmatched-comment-block-end",
      ]);
    },
  );

  it("rejects a second closer after a block closed", () => {
    expect(codesOf("comment\nend comment\nend comment\n")).toEqual([
      "syntax/unmatched-comment-block-end",
    ]);
  });

  it("leaves bare end and end apply to the directive rules", () => {
    expect(codesOf("end\nend apply\n")).toEqual([]);
  });

  it.each([
    ["test\nx\nend test\n", "test"],
    ["test\nx\nend comment\n", "test"],
    ["comment\nx\nend test\n", "comment"],
    ["comment\nx\nend testing\n", "comment"],
  ])("reads %j as a %s block", (source, keyword) => {
    const { block, result } = onlyBlock(source);
    expect(block.keyword).toBe(keyword);
    expect(block.body).toBe("x\n");
    expect(result.diagnostics).toEqual([]);
  });

  it.each(["End Comment", "end  comment", "end\tcomment", "end tes"])(
    "does not close on %s",
    (line) => {
      expect(codesOf(`comment\nx\n${line}\n`)).toEqual(["syntax/unclosed-comment-block"]);
    },
  );

  it("does not open on a capitalised word", () => {
    expect(entryKindsOf(parseChecked("Comment\n").tables)).toEqual(["directive"]);
  });

  it("splits a tab-separated argument", () => {
    expect(onlyBlock("comment\targ\nend comment\n").block.argument).toBe("arg");
  });

  it("keeps a semicolon in the argument", () => {
    expect(onlyBlock("comment ; x\nend comment\n").block.argument).toBe("; x");
  });

  it("gives an unclosed empty block at the end of the file a zero-width body span", () => {
    expect(onlyBlock("comment").block.bodySpan).toEqual({ start: 7, end: 7 });
  });

  it("reads an unclosed opening line at the end of the file", () => {
    const source = "comment";
    const result = parseChecked(source);
    expect(entryKindsOf(result.tables)).toEqual(["comment-block"]);
    expect(codesOf(source)).toEqual(["syntax/unclosed-comment-block"]);
  });
});

describe("parse()'s result", () => {
  it("holds exactly the tables and the diagnostics", () => {
    const result = parse("2024-01-15 Shop\n  A  $1\n  B\n");
    expect(Reflect.ownKeys(result).toSorted()).toEqual(["diagnostics", "tables"]);
  });
});
