import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The journals every parity test reads: every fixture in the repository, and
 * hand-written edge cases that reach each syntax rule, accepted and rejected.
 */
const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

function journalFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      return name === "node_modules" ? [] : journalFiles(path);
    }
    return name.endsWith(".journal") ? [path] : [];
  });
}

export const fixtures: readonly string[] = journalFiles(join(repositoryRoot, "packages"))
  .filter((path) => path.includes("/fixtures/"))
  .map((path) => relative(repositoryRoot, path))
  .toSorted();

export const edgeCases: readonly (readonly [string, string])[] = [
  ["an empty journal", ""],
  ["a journal of blank lines", "\n  \n\t\n"],
  ["no final newline", "2024-01-15 Grocer\n    Expenses:Food    $20.00\n    Assets:Bank:Checking"],
  [
    "CRLF line ends",
    "2024-01-15 Grocer\r\n    Expenses:Food    $20.00\r\n    Assets:Bank:Checking\r\n",
  ],
  ["an orphan line", "    Expenses:Food    $20.00\n"],
  ["an orphan after a blank", "2024-01-15 Grocer\n    Assets:Bank:Checking\n\n    Expenses:Food\n"],
  ["an unmatched block end", "end comment\n"],
  ["an unclosed comment block", "comment\nnote\n2024-01-15 Grocer\n"],
  ["a closed comment block", "comment about\n  text\nend comment\n; after\n"],
  ["an empty comment block at the end", "comment"],
  ["an invalid date", "2024-02-30 Grocer\n    Expenses:Food    $20.00\n    Assets:Bank:Checking\n"],
  ["a line that is not a posting", "2024-01-15 Grocer\n    ; note: one\n    $20.00\n"],
  ["a virtual posting", "2024-01-15 Grocer\n    (Expenses:Food)    $20.00\n"],
  ["two signs", "2024-01-15 Grocer\n    Expenses:Food    -$-20.00\n    Assets:Bank:Checking\n"],
  [
    "a bad quantity",
    "2024-01-15 Grocer\n    Expenses:Food    $1,00.00\n    Assets:Bank:Checking\n",
  ],
  [
    "unexpected text",
    "2024-01-15 Grocer\n    Expenses:Food    $20.00 ===\n    Assets:Bank:Checking\n",
  ],
  ["text after a keyword", "account Assets:Bank:Checking\n    note ===\n"],
  ["a line of neither kind", "=== text\n    more\n"],
  [
    "lots and costs",
    [
      "2024-01-15 Buy",
      "    Assets:Brokerage    10 ACME {$20.00} [2024-01-15] (first) @ $20.00",
      "    Assets:Brokerage    10 ACME {=$20.00} @ =$20.00",
      "    Assets:Brokerage    10 ACME @@ $200.00 ; note: one",
      "    Assets:Bank:Checking",
      "",
    ].join("\n"),
  ],
  ["a total lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {{$200.00}}\n"],
  ["a duplicate lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {$1} {$2}\n"],
  ["a missing lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME { }\n"],
  ["an unclosed lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {$1\n"],
  ["two prices in braces", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {$1 [2024-01-01]}\n"],
  ["a lot price without commodity", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {20}\n"],
  ["a negative lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {-$20}\n"],
  [
    "a lot price in the same commodity",
    "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {2 ACME}\n",
  ],
  ["an unclosed lot date", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME [2024-01-01\n"],
  [
    "a duplicate lot date",
    "2024-01-15 Buy\n    Assets:Brokerage    10 ACME [2024-01-01] [2024-01-02]\n",
  ],
  ["an invalid lot date", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME [2024-13-01]\n"],
  ["a lot value expression", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME ((x))\n"],
  ["an unclosed lot note", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME (note\n"],
  ["a virtual cost", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME (@) $2\n"],
  ["a lot note starting with @", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME (@x)\n"],
  ["a duplicate lot note", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME (a) (b)\n"],
  ["two costs", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ $1 @ $2\n"],
  ["a missing cost", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ ; note\n"],
  ["a negative cost", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ -$1\n"],
  ["a cost in the same commodity", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ 1 ACME\n"],
  ["a cost without commodity", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ 1\n"],
  [
    "a fixated cost after a lot price",
    "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {$1} @ =$1\n",
  ],
  ["a cost on a bare amount", "2024-01-15 Buy\n    Assets:Brokerage    10 @ $1\n"],
  ["a lot after the cost", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ $1 {$1}\n"],
  ["a lot price of negative zero", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {-$0}\n"],
  ["a cost of negative zero", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ -$0\n"],
  [
    "a lot date and note together",
    "2024-01-15 Buy\n    Assets:Brokerage    10 ACME [2024-01-01] (lot one) {$5} @@ $50\n",
  ],
  ["a payee line starting with P", "Payee x\n    Assets:Bank:Checking\n"],
  ["a note inside a price commodity", "P 2024-01-15 AC;ME $20\n"],
  ["a quoted commodity in a posting", '2024-01-15 Buy\n    Assets:Brokerage    10 "AC ME"\n'],
  ["a lone carriage return", "2024-01-15 Gro\rcer\n    Assets:Bank:Checking\n"],
  ["an astral character in a payee", "2024-01-15 Grocer \u{1D11E}\n    Assets:Bank:Checking\n"],
  [
    "a posting state mark",
    "2024-01-15 Grocer\n    * Assets:Bank:Checking    $1\n    !Assets:Bank:Checking\n",
  ],
  ["an empty fixated lot price", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME {=}\n"],
  ["an empty fixated cost", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME @ =\n"],
  ["a stray fixation", "2024-01-15 Buy\n    Assets:Brokerage    10 ACME = $1\n"],
  ["a price", "P 2024-01-15 ACME $20.00 ; quote\n"],
  ["a price with a time", "P 2024-01-15 10:30:00 ACME $20.00\n"],
  ["a price with an invalid time", "P 2024-01-15 25:30:00 ACME $20.00\n"],
  ["a price with an invalid date", "P 2024-13-15 ACME $20.00\n"],
  ["a price with no date", "P\n"],
  ["a price with no commodity", "P 2024-01-15\n"],
  ["a price with no amount", "P 2024-01-15 ACME\n"],
  ["a price with a quoted commodity", 'P 2024-01-15 "AC ME" $20.00\n'],
  ["a price with a bad amount", "P 2024-01-15 ACME ===\n"],
  ["a price with trailing text", "P 2024-01-15 ACME $20.00 more\n"],
  ["a price with an indented line", "P 2024-01-15 ACME $20.00\n    ; note\n"],
  ["a price with two signs", "P 2024-01-15 ACME -$-20.00\n"],
];

/** The text of a fixture named by its path from the repository root. */
export function readFixture(path: string): string {
  return readFileSync(join(repositoryRoot, path), "utf8");
}
