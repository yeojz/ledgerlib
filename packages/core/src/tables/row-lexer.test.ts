import { describe, expect, it } from "vitest";
import { rowKindName } from "./row-kinds.js";
import { tokeniseToColumns } from "./row-lexer.js";

type Pair = readonly [string, string];

type TokenRow = {
  readonly kind: string;
  readonly start: number;
  readonly end: number;
};

/** The row lexer's first `count` token rows, with each kind spelt by name. */
const tokenRows = (source: string): TokenRow[] => {
  const columns = tokeniseToColumns(source);
  const rows: TokenRow[] = [];
  for (let row = 0; row < columns.count; row += 1) {
    rows.push({
      kind: rowKindName(columns.kind[row] ?? -1),
      start: columns.start[row] ?? -1,
      end: columns.end[row] ?? -1,
    });
  }
  return rows;
};

const pairs = (source: string): Pair[] =>
  tokenRows(source).map((row): Pair => [row.kind, source.slice(row.start, row.end)]);

describe("tokeniseToColumns line endings", () => {
  it("returns no tokens for an empty source", () => {
    expect(tokeniseToColumns("").count).toBe(0);
    expect(tokenRows("")).toEqual([]);
  });

  it("keeps LF and CRLF as one newline token each", () => {
    expect(pairs("; a\n; b\r\n")).toEqual([
      ["comment", "; a"],
      ["newline", "\n"],
      ["comment", "; b"],
      ["newline", "\r\n"],
    ]);
  });

  it("accepts a final line without a newline", () => {
    expect(pairs("; a")).toEqual([["comment", "; a"]]);
  });
});

describe("tokeniseToColumns blank and comment lines", () => {
  it("lexes blank lines with and without whitespace", () => {
    expect(pairs("\n \t \n")).toEqual([
      ["newline", "\n"],
      ["whitespace", " \t "],
      ["newline", "\n"],
    ]);
  });

  it.each([";", "#", "%", "|", "*"])("lexes a top-level %s comment", (lead) => {
    expect(pairs(`${lead} note here`)).toEqual([["comment", `${lead} note here`]]);
  });

  it("lexes an indented comment", () => {
    expect(pairs("  ; key: value")).toEqual([
      ["whitespace", "  "],
      ["comment", "; key: value"],
    ]);
  });
});

describe("tokeniseToColumns transaction headers", () => {
  it("lexes date and payee", () => {
    expect(pairs("2024-01-05 Coffee Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Coffee Shop"],
    ]);
  });

  it("lexes status, code and payee", () => {
    expect(pairs("2024/01/05 * (1042) Coffee Shop")).toEqual([
      ["date", "2024/01/05"],
      ["whitespace", " "],
      ["status", "*"],
      ["whitespace", " "],
      ["code", "(1042)"],
      ["whitespace", " "],
      ["payee", "Coffee Shop"],
    ]);
  });

  it("lexes a pending status", () => {
    expect(pairs("2024-01-05 ! Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["status", "!"],
      ["whitespace", " "],
      ["payee", "Shop"],
    ]);
  });

  it("takes a status glued to the payee", () => {
    expect(pairs("2024-01-05 *Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["status", "*"],
      ["payee", "Shop"],
    ]);
    expect(pairs("2024-01-05 !Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["status", "!"],
      ["payee", "Shop"],
    ]);
  });

  it("ends the code at the first closing parenthesis", () => {
    expect(pairs("2024-01-05 (a(b)c) Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["code", "(a(b)"],
      ["payee", "c) Shop"],
    ]);
    expect(pairs("2024-01-05 (a)(b) Shop")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["code", "(a)"],
      ["payee", "(b) Shop"],
    ]);
  });

  it("lexes a payee note after two spaces", () => {
    expect(pairs("2024-01-05 Shop  ; weekly")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["whitespace", "  "],
      ["comment", "; weekly"],
    ]);
  });

  it("treats a tab and a space-tab as hard separators", () => {
    expect(pairs("2024-01-05 Shop\t; a")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["whitespace", "\t"],
      ["comment", "; a"],
    ]);
    expect(pairs("2024-01-05 Shop \t; a")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["whitespace", " \t"],
      ["comment", "; a"],
    ]);
  });

  it("keeps a single-space semicolon inside the payee", () => {
    expect(pairs("2024-01-05 Shop ; not a note")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop ; not a note"],
    ]);
  });

  it("excludes trailing whitespace from the payee", () => {
    expect(pairs("2024-01-05 Shop  ")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["whitespace", "  "],
    ]);
  });

  it("lexes a header with only a date", () => {
    expect(pairs("2024-01-05\n")).toEqual([
      ["date", "2024-01-05"],
      ["newline", "\n"],
    ]);
  });

  it("leaves an unmatched parenthesis in the payee", () => {
    expect(pairs("2024-01-05 (open")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "(open"],
    ]);
  });
});

describe("tokeniseToColumns directives", () => {
  it("lexes keyword and argument", () => {
    expect(pairs("account Assets:Bank Checking")).toEqual([
      ["keyword", "account"],
      ["whitespace", " "],
      ["argument", "Assets:Bank Checking"],
    ]);
  });

  it("lexes a keyword with no argument", () => {
    expect(pairs("commodity")).toEqual([["keyword", "commodity"]]);
  });

  it("lexes a hard-separated comment after the argument", () => {
    expect(pairs("commodity EUR  ; local")).toEqual([
      ["keyword", "commodity"],
      ["whitespace", " "],
      ["argument", "EUR"],
      ["whitespace", "  "],
      ["comment", "; local"],
    ]);
  });

  it("lexes indented sub-directives inside a directive block", () => {
    expect(pairs("commodity $\n  format $1,000.00\n  ; plain\n")).toEqual([
      ["keyword", "commodity"],
      ["whitespace", " "],
      ["argument", "$"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["keyword", "format"],
      ["whitespace", " "],
      ["argument", "$1,000.00"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["comment", "; plain"],
      ["newline", "\n"],
    ]);
  });

  it("ends a directive block at a blank line", () => {
    expect(pairs("account A\n\n  B:C")).toEqual([
      ["keyword", "account"],
      ["whitespace", " "],
      ["argument", "A"],
      ["newline", "\n"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "B:C"],
    ]);
  });
});

describe("tokeniseToColumns postings", () => {
  it("lexes an account with no amount", () => {
    expect(pairs("2024-01-05 Shop\n  Expenses:Groceries\n")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "Expenses:Groceries"],
      ["newline", "\n"],
    ]);
  });

  it("keeps a single space inside the account", () => {
    expect(pairs("  Assets:Bank Checking  $5")).toEqual([
      ["whitespace", "  "],
      ["account", "Assets:Bank Checking"],
      ["whitespace", "  "],
      ["commodity", "$"],
      ["number", "5"],
    ]);
  });

  it("separates the amount from the account with a tab", () => {
    expect(pairs("\tAssets:Bank:Checking\t$5")).toEqual([
      ["whitespace", "\t"],
      ["account", "Assets:Bank:Checking"],
      ["whitespace", "\t"],
      ["commodity", "$"],
      ["number", "5"],
    ]);
  });

  it("excludes trailing single whitespace from the account", () => {
    expect(pairs("  Assets:Bank:Checking ")).toEqual([
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
      ["whitespace", " "],
    ]);
  });

  it("lexes a posting comment after a hard separator", () => {
    expect(pairs("  Assets:Bank:Checking  ; tip")).toEqual([
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
      ["whitespace", "  "],
      ["comment", "; tip"],
    ]);
  });

  it("lexes an amount followed by a comment", () => {
    expect(pairs("  Assets:Bank:Checking  $5  ; tip")).toEqual([
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
      ["whitespace", "  "],
      ["commodity", "$"],
      ["number", "5"],
      ["whitespace", "  "],
      ["comment", "; tip"],
    ]);
  });

  it("reads an indented line after a comment line as a posting", () => {
    expect(pairs("; top\n  Assets:Bank:Checking")).toEqual([
      ["comment", "; top"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
    ]);
  });
});

const amountTokens = (amount: string): Pair[] => pairs(`  A:B  ${amount}`).slice(3);

describe("tokeniseToColumns amounts", () => {
  it.each<[string, Pair[]]>([
    [
      "$20.00",
      [
        ["commodity", "$"],
        ["number", "20.00"],
      ],
    ],
    [
      "$-20.00",
      [
        ["commodity", "$"],
        ["sign", "-"],
        ["number", "20.00"],
      ],
    ],
    [
      "-$20.00",
      [
        ["sign", "-"],
        ["commodity", "$"],
        ["number", "20.00"],
      ],
    ],
    [
      "EUR 1,234.56",
      [
        ["commodity", "EUR"],
        ["whitespace", " "],
        ["number", "1,234.56"],
      ],
    ],
    [
      "1,234.56 EUR",
      [
        ["number", "1,234.56"],
        ["whitespace", " "],
        ["commodity", "EUR"],
      ],
    ],
    [
      "-10 EUR",
      [
        ["sign", "-"],
        ["number", "10"],
        ["whitespace", " "],
        ["commodity", "EUR"],
      ],
    ],
    [
      "E$5",
      [
        ["commodity", "E$"],
        ["number", "5"],
      ],
    ],
    ["10", [["number", "10"]]],
    [
      "10 ACME",
      [
        ["number", "10"],
        ["whitespace", " "],
        ["commodity", "ACME"],
      ],
    ],
    [
      "5EUR",
      [
        ["number", "5"],
        ["commodity", "EUR"],
      ],
    ],
    [
      "EUR_X 3",
      [
        ["commodity", "EUR_X"],
        ["whitespace", " "],
        ["number", "3"],
      ],
    ],
  ])("lexes %s", (amount, expected) => {
    expect(amountTokens(amount)).toEqual(expected);
  });

  it("does not allow digits in an unquoted commodity", () => {
    expect(amountTokens("10 AB1")).toEqual([
      ["number", "10"],
      ["whitespace", " "],
      ["commodity", "AB"],
      ["invalid", "1"],
    ]);
  });
});

describe("tokeniseToColumns lot annotations and costs", () => {
  const AMOUNT: Pair[] = [
    ["number", "10"],
    ["whitespace", " "],
    ["commodity", "ACME"],
  ];

  it("lexes a lot price with blanks inside the braces", () => {
    expect(amountTokens("10 ACME { USD 20.00 }")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["whitespace", " "],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20.00"],
      ["whitespace", " "],
      ["lot-close", "}"],
    ]);
  });

  it("lexes a fixated lot price with and without a blank after the equals sign", () => {
    expect(amountTokens("10 ACME {= USD 20}")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["fixation", "="],
      ["whitespace", " "],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
      ["lot-close", "}"],
    ]);
    expect(amountTokens("10 ACME{=USD20}")).toEqual([
      ...AMOUNT,
      ["lot-open", "{"],
      ["fixation", "="],
      ["commodity", "USD"],
      ["number", "20"],
      ["lot-close", "}"],
    ]);
  });

  it("lexes a lot date and a lot note as one token each", () => {
    expect(amountTokens("10 ACME [2024-01-01]\t(first; lot) ; why")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-date", "[2024-01-01]"],
      ["whitespace", "\t"],
      ["lot-note", "(first; lot)"],
      ["whitespace", " "],
      ["comment", "; why"],
    ]);
  });

  it("lexes a per-unit and a total cost, with or without blanks around the marker", () => {
    expect(amountTokens("10 ACME @ USD 20")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["cost-marker", "@"],
      ["whitespace", " "],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
    ]);
    expect(amountTokens("10 ACME@@=USD 200")).toEqual([
      ...AMOUNT,
      ["cost-marker", "@@"],
      ["fixation", "="],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "200"],
    ]);
  });

  it("lexes a negative cost and a suffix commodity cost", () => {
    expect(amountTokens("10 ACME @ -USD 20")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["cost-marker", "@"],
      ["whitespace", " "],
      ["sign", "-"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
    ]);
    expect(amountTokens("10 ACME @ 20 USD")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["cost-marker", "@"],
      ["whitespace", " "],
      ["number", "20"],
      ["whitespace", " "],
      ["commodity", "USD"],
    ]);
  });

  it("lexes every field in sequence without blanks", () => {
    expect(amountTokens("10 ACME[2024/01/01]{USD 20}(n)@USD 21")).toEqual([
      ...AMOUNT,
      ["lot-date", "[2024/01/01]"],
      ["lot-open", "{"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
      ["lot-close", "}"],
      ["lot-note", "(n)"],
      ["cost-marker", "@"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "21"],
    ]);
  });

  it("keeps doubled braces and parentheses as written", () => {
    expect(amountTokens("10 ACME {{USD 200}} ((USD 5))")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["lot-open", "{"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "200"],
      ["lot-close", "}"],
      ["lot-close", "}"],
      ["whitespace", " "],
      ["lot-note", "((USD 5))"],
    ]);
  });

  it("ends an unclosed lot date, note or doubled note at the end of the text", () => {
    expect(amountTokens("10 ACME [2024-01-01  ")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-date", "[2024-01-01"],
      ["whitespace", "  "],
    ]);
    expect(amountTokens("10 ACME (open")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-note", "(open"],
    ]);
    expect(amountTokens("10 ACME ((open)")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-note", "((open)"],
    ]);
  });

  it("ends an unclosed lot date at a semicolon", () => {
    expect(amountTokens("10 ACME [2024-01-01 ; c")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-date", "[2024-01-01"],
      ["whitespace", " "],
      ["comment", "; c"],
    ]);
  });

  it("keeps a closed lot date that holds a semicolon", () => {
    expect(amountTokens("10 ACME [a ; b]")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-date", "[a ; b]"],
    ]);
  });

  it("does not look for a closing bracket or parenthesis on a later line", () => {
    expect(
      pairs("  A:B  10 ACME [2024\n  A:B  5 ]\n  A:B  10 ACME (open\n  A:B  5 )").map(
        ([, text]) => text,
      ),
    ).toContain("[2024");
    expect(pairs("  A:B  10 ACME (open\n  A:B  5 )").map(([, text]) => text)).toContain("(open");
  });

  it("lexes a commodity where a price is expected but no number follows", () => {
    expect(amountTokens("10 ACME @ USD")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["cost-marker", "@"],
      ["whitespace", " "],
      ["commodity", "USD"],
    ]);
    expect(amountTokens("10 ACME {USD}")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["commodity", "USD"],
      ["lot-close", "}"],
    ]);
  });

  it("expects a price after a virtual cost with blanks inside the parentheses", () => {
    expect(amountTokens("10 ACME ( @) USD 5")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-note", "( @)"],
      ["whitespace", " "],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "5"],
    ]);
  });

  it("scans many unclosed brackets in linear time", () => {
    const lines = "  A:B  10 ACME [2024\n  A:B  10 ACME (open\n".repeat(20000);
    const started = performance.now();
    const columns = tokeniseToColumns(lines);
    expect(performance.now() - started).toBeLessThan(1000);

    // The rows tile the source past every growth of the columns.
    let offset = 0;
    let firstGap = -1;
    for (let row = 0; row < columns.count && firstGap === -1; row += 1) {
      const start = columns.start[row] ?? -1;
      const end = columns.end[row] ?? -1;
      if (start !== offset || end <= start) {
        firstGap = row;
      }
      offset = end;
    }
    expect(firstGap).toBe(-1);
    expect(offset).toBe(lines.length);
  });

  it("marks an amount where no price is expected invalid", () => {
    expect(amountTokens("10 ACME {USD 20 USD 5}")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
      ["whitespace", " "],
      ["invalid", "USD 5}"],
    ]);
  });

  it("marks an equals sign away from a brace or a marker invalid", () => {
    expect(amountTokens("10 ACME {USD 20 =}")).toEqual([
      ...AMOUNT,
      ["whitespace", " "],
      ["lot-open", "{"],
      ["commodity", "USD"],
      ["whitespace", " "],
      ["number", "20"],
      ["whitespace", " "],
      ["invalid", "=}"],
    ]);
  });
});

describe("tokeniseToColumns invalid text", () => {
  it("marks text after a cost invalid", () => {
    expect(pairs("  A:B  10 ACME @ $1 USD 5")).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["number", "10"],
      ["whitespace", " "],
      ["commodity", "ACME"],
      ["whitespace", " "],
      ["cost-marker", "@"],
      ["whitespace", " "],
      ["commodity", "$"],
      ["number", "1"],
      ["whitespace", " "],
      ["invalid", "USD 5"],
    ]);
  });

  it("marks a balance assertion after an amount invalid", () => {
    expect(amountTokens("$5 = $9")).toEqual([
      ["commodity", "$"],
      ["number", "5"],
      ["whitespace", " "],
      ["invalid", "= $9"],
    ]);
  });

  it("marks an amount-less posting followed by a cost or a lot price invalid", () => {
    expect(amountTokens("@ $5")).toEqual([["invalid", "@ $5"]]);
    expect(amountTokens("{$5}")).toEqual([["invalid", "{$5}"]]);
    expect(amountTokens("[2024-01-01]")).toEqual([["invalid", "[2024-01-01]"]]);
  });

  it("marks a balance assertion invalid", () => {
    expect(pairs("  A:B  = $5")).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["invalid", "= $5"],
    ]);
  });

  it("marks a quoted commodity invalid", () => {
    expect(pairs('  A:B  5 "X Y"')).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["number", "5"],
      ["whitespace", " "],
      ["invalid", '"X Y"'],
    ]);
  });

  it("marks a lone commodity with no number invalid", () => {
    expect(pairs("  A:B  EUR")).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["invalid", "EUR"],
    ]);
  });

  it("marks an unclassifiable line invalid and ends the block", () => {
    expect(pairs("2024-01-05 Shop\n?? what\n  A:B")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["newline", "\n"],
      ["invalid", "?? what"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "A:B"],
    ]);
  });
});

describe("tokeniseToColumns edge cases", () => {
  it("ends a transaction block at a whitespace-only line", () => {
    expect(pairs("2024-01-05 Shop\n  \n  Assets:Bank:Checking")).toEqual([
      ["date", "2024-01-05"],
      ["whitespace", " "],
      ["payee", "Shop"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
    ]);
  });

  it("ends a directive block at a whitespace-only line", () => {
    expect(pairs("account A\n  \n  B")).toEqual([
      ["keyword", "account"],
      ["whitespace", " "],
      ["argument", "A"],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["newline", "\n"],
      ["whitespace", "  "],
      ["account", "B"],
    ]);
  });

  it("marks a lone carriage return invalid", () => {
    expect(pairs("\r")).toEqual([["invalid", "\r"]]);
  });

  it("splits a carriage return before a CRLF", () => {
    expect(pairs("\r\r\n")).toEqual([
      ["invalid", "\r"],
      ["newline", "\r\n"],
    ]);
  });

  it("treats tab then space as a hard separator", () => {
    expect(pairs("  Assets:Bank:Checking\t $5")).toEqual([
      ["whitespace", "  "],
      ["account", "Assets:Bank:Checking"],
      ["whitespace", "\t "],
      ["commodity", "$"],
      ["number", "5"],
    ]);
  });

  it("reads the digit of a prefix commodity as the number and leaves the rest invalid", () => {
    expect(pairs("  A:B  AB1 10")).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["commodity", "AB"],
      ["number", "1"],
      ["whitespace", " "],
      ["invalid", "10"],
    ]);
  });

  it("marks a lone sign invalid", () => {
    expect(pairs("  A:B  -")).toEqual([
      ["whitespace", "  "],
      ["account", "A:B"],
      ["whitespace", "  "],
      ["invalid", "-"],
    ]);
  });

  it("does not take a carriage return as part of a commodity", () => {
    expect(pairs("  A  5\rX\n")).toEqual([
      ["whitespace", "  "],
      ["account", "A"],
      ["whitespace", "  "],
      ["number", "5"],
      ["invalid", "\rX"],
      ["newline", "\n"],
    ]);
    expect(pairs("  A  5\r")).toEqual([
      ["whitespace", "  "],
      ["account", "A"],
      ["whitespace", "  "],
      ["number", "5"],
      ["invalid", "\r"],
    ]);
  });
});

describe("tokeniseToColumns coverage", () => {
  const sources = [
    "account A\n  \n  B",
    "\r",
    "\r\r\n",
    "  A  5\rX\n",
    "  A  5\r",
    "  A:B  AB1 10",
    "  A:B  -",
    "  A\t $5",
    "2024-01-05 (a(b)c) Shop\n2024-01-05 !Shop",
    "",
    "\n",
    "2024-01-05 * (7) Shop  ; note\r\n  Expenses:Grocery Store\t$5.00  ; x\r\n  Assets:Bank:Checking\r\n\r\n",
    "account Assets:Bank\r\n  note x\r\ncommodity $\n  format $1,000.00\n\n; end",
    "?? junk\n  A:B  @ 1\n2024-01-05\n\t\t\n   \t",
    "2024-01-05 日本語 ; é\n  Äccount  -10 €\n",
    "2024-01-05 Shop \t; a\n  A:B \t 1,0 £ \t \n",
    "  A:B  10 ACME [2024-01-01]{= USD 20} (n) @@ =USD 5 ; x\r\n",
    "  A:B  10 ACME {{USD 5}} ((x)\n  A:B  10 ACME (@) USD 5 [1\n",
    "  A:B  10 ACME @ =\n  A:B  10 ACME { = } @\t\n",
  ];

  it.each(sources.map((source) => [source]))(
    "joins back to the source with contiguous spans: %j",
    (source) => {
      const rows = tokenRows(source);
      let offset = 0;
      for (const row of rows) {
        expect(row.start).toBe(offset);
        expect(row.end).toBeGreaterThan(row.start);
        offset = row.end;
      }
      expect(offset).toBe(source.length);
      expect(rows.map((row) => source.slice(row.start, row.end)).join("")).toBe(source);
    },
  );

  it("stores half-open UTF-16 offsets in the start and end columns", () => {
    const source = "2024-01-05 \u{20000} Shop\r\n  Assets:Bank  $5\r\n";
    const columns = tokeniseToColumns(source);
    const rows = tokenRows(source);
    const later = rows.findIndex((row) => source.slice(row.start, row.end) === "Assets:Bank");

    expect(later).toBeGreaterThan(-1);
    expect(rows[later]).toEqual({
      kind: "account",
      start: source.indexOf("Assets:Bank"),
      end: source.indexOf("Assets:Bank") + "Assets:Bank".length,
    });
    expect(rows[2]).toEqual({ kind: "payee", start: 11, end: 18 });
    expect(source.slice(11, 13)).toBe("\u{20000}");
    expect(structuredClone(columns)).toEqual(columns);
  });
});

describe("tokeniseToColumns comment blocks", () => {
  it("lexes the opening line, body lines and closing line", () => {
    expect(pairs('comment ledgerlib\n  { "a": 1 }\n\nend comment trailing\n')).toEqual([
      ["block-open", "comment"],
      ["whitespace", " "],
      ["argument", "ledgerlib"],
      ["newline", "\n"],
      ["block-text", '  { "a": 1 }'],
      ["newline", "\n"],
      ["newline", "\n"],
      ["block-close", "end comment"],
      ["block-text", " trailing"],
      ["newline", "\n"],
    ]);
  });

  it("keeps CRLF in the newline tokens", () => {
    expect(pairs("comment\r\nbody\r\nend comment\r\n")).toEqual([
      ["block-open", "comment"],
      ["newline", "\r\n"],
      ["block-text", "body"],
      ["newline", "\r\n"],
      ["block-close", "end comment"],
      ["newline", "\r\n"],
    ]);
  });

  it("does not close on an indented end comment or open on a longer word", () => {
    expect(pairs("comment\n  end comment\ncomment x\n")).toEqual([
      ["block-open", "comment"],
      ["newline", "\n"],
      ["block-text", "  end comment"],
      ["newline", "\n"],
      ["block-text", "comment x"],
      ["newline", "\n"],
    ]);
    expect(pairs("commentary x\n")[0]).toEqual(["keyword", "commentary"]);
    expect(pairs("Comment\n")[0]).toEqual(["keyword", "Comment"]);
  });

  it("resumes normal lexing after the closing line", () => {
    expect(pairs("comment\nend comment\n; note\n")).toEqual([
      ["block-open", "comment"],
      ["newline", "\n"],
      ["block-close", "end comment"],
      ["newline", "\n"],
      ["comment", "; note"],
      ["newline", "\n"],
    ]);
  });

  it("lexes test as an opener and either closer word as a closer", () => {
    expect(pairs("test\nx\nend comment\ntest\ny\nend test\n")).toEqual([
      ["block-open", "test"],
      ["newline", "\n"],
      ["block-text", "x"],
      ["newline", "\n"],
      ["block-close", "end comment"],
      ["newline", "\n"],
      ["block-open", "test"],
      ["newline", "\n"],
      ["block-text", "y"],
      ["newline", "\n"],
      ["block-close", "end test"],
      ["newline", "\n"],
    ]);
  });

  it("closes on the closer prefix and keeps the rest opaque", () => {
    expect(pairs("comment\nend commentary  more\n").slice(2)).toEqual([
      ["block-close", "end comment"],
      ["block-text", "ary  more"],
      ["newline", "\n"],
    ]);
  });

  it("splits the opener from a tab-separated argument", () => {
    expect(pairs("comment\targ\n").slice(0, 3)).toEqual([
      ["block-open", "comment"],
      ["whitespace", "\t"],
      ["argument", "arg"],
    ]);
  });

  it.each(["End Comment", "end  comment", "end\tcomment", "end tes", "end", "end apply"])(
    "does not close on %s",
    (line) => {
      expect(pairs(`comment\n${line}\n`)[2]).toEqual(["block-text", line]);
    },
  );

  it("lexes a closer with no open block as a closer", () => {
    expect(pairs("end test\n")[0]).toEqual(["block-close", "end test"]);
  });
});

describe("tokeniseToColumns a P line", () => {
  it("splits the date, time, commodity and price", () => {
    expect(pairs("P 2024-01-15 10:00:00 ACME $20.00 ; note\n")).toEqual([
      ["keyword", "P"],
      ["whitespace", " "],
      ["date", "2024-01-15"],
      ["whitespace", " "],
      ["time", "10:00:00"],
      ["whitespace", " "],
      ["commodity", "ACME"],
      ["whitespace", " "],
      ["commodity", "$"],
      ["number", "20.00"],
      ["whitespace", " "],
      ["comment", "; note"],
      ["newline", "\n"],
    ]);
  });

  it("keeps a line that is not a whole price as one argument", () => {
    expect(pairs("P 2024-01-15 ACME\n")).toEqual([
      ["keyword", "P"],
      ["whitespace", " "],
      ["argument", "2024-01-15 ACME"],
      ["newline", "\n"],
    ]);
    expect(pairs("P 2024-01-15 ACME $20.00 extra")[2]).toEqual([
      "argument",
      "2024-01-15 ACME $20.00 extra",
    ]);
  });

  it("starts a price at any initial uppercase P, with no blank required after it", () => {
    expect(pairs("P2024-01-15 ACME $20.00")[0]).toEqual(["keyword", "P"]);
    expect(pairs("P2024-01-15 ACME $20.00")[1]).toEqual(["date", "2024-01-15"]);
    expect(pairs("Pfoo 2024-01-15 ACME $20.00").slice(0, 2)).toEqual([
      ["keyword", "P"],
      ["date", "foo"],
    ]);
    expect(pairs("Price")).toEqual([
      ["keyword", "P"],
      ["argument", "rice"],
    ]);
  });

  it("leaves a lowercase p an ordinary keyword line", () => {
    expect(pairs("p 2024-01-15 ACME $20.00")[2]).toEqual(["argument", "2024-01-15 ACME $20.00"]);
    expect(pairs("price 2024-01-15 ACME $20.00")[0]).toEqual(["keyword", "price"]);
  });
});
