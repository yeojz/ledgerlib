/**
 * Arbitraries for journals made of readable and invalid entries, built from the
 * journal grammar for the recovery properties. Every rule an entry boundary
 * needs holds by construction, so it survives shrinking: an orphan
 * posting carries the blank line before it, and no invalid production opens a
 * comment block, which would run to the end of the file.
 */
import * as fc from "fast-check";

export type GeneratedEntry = {
  /** Which of the core and ledger refuse the entry; ledger never refuses what the core reads. */
  readonly refusedBy: "neither" | "core" | "both";
  readonly text: string;
};

export function isReadable(entry: GeneratedEntry): boolean {
  return entry.refusedBy === "neither";
}

export function onlyCoreRefuses(entry: GeneratedEntry): boolean {
  return entry.refusedBy === "core";
}

export type GeneratedJournal = {
  /** The readable entries alone, each after its separator. */
  readonly readableSource: string;
  /** The same readable entries with invalid ones between them. */
  readonly mixedSource: string;
  readonly entries: readonly GeneratedEntry[];
};

/** The commodity a transaction balances in; the empty string is a bare amount. */
type CashCommodity = "$" | "EUR" | "";

type AmountDraft = {
  readonly cents: number;
  readonly commodity: CashCommodity;
};

type NumberStyle = {
  readonly grouped: boolean;
  readonly decimals: boolean;
};

type AmountStyle = NumberStyle & {
  readonly commodityFirst: boolean;
  readonly signAfterCommodity: boolean;
};

type CashAmount = {
  readonly kind: "cash";
  readonly cents: number;
  readonly style: AmountStyle;
};

/** How a priced amount is written: a lot price or a cost, fixated or not, or a total cost. */
type PriceForm = "lot-price" | "fixated-lot-price" | "cost" | "fixated-cost" | "total-cost";

type PricedAmount = {
  readonly kind: "priced";
  readonly quantity: number;
  readonly commodity: string;
  readonly priceCents: number;
  readonly priceForm: PriceForm;
  readonly lotDate: string | undefined;
  readonly lotNote: string | undefined;
};

type PostingAmount = CashAmount | PricedAmount;

type PostingDraft = {
  readonly account: string;
  readonly separator: string;
  readonly amount: PostingAmount;
  readonly note: string | undefined;
};

type TransactionDraft = {
  readonly header: string;
  readonly indent: string;
  readonly notes: readonly string[];
  readonly postings: readonly string[];
};

const accounts = fc.constantFrom(
  "Assets:Bank:Checking",
  "Assets:Bank:Savings",
  "Assets:Brokerage",
  "Expenses:Food",
  "Expenses:Dining Out",
  "Expenses:Transport",
  "Income:Salary",
  "Liabilities:Card",
);
const payees = fc.constantFrom(
  "Example Grocer",
  "Example Bus Company",
  "Example Employer",
  "Example Cafe",
);
const pricedCommodities = fc.constantFrom("ACME", "XMPL");
const remarks = fc.constantFrom("a remark", "Trip: market", "reference: REF-1", ":groceries:");
const indents = fc.constantFrom("  ", "    ", "\t");
const separators = fc.constantFrom("  ", "    ", "\t", "  \t");

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function dateOf(year: number, month: number, day: number, separator: string): string {
  return [String(year), twoDigits(month), twoDigits(day)].join(separator);
}

const dateSeparators = fc.constantFrom("-", "/");

const dates = fc
  .tuple(
    fc.integer({ min: 2020, max: 2026 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 }),
    dateSeparators,
  )
  .map(([year, month, day, separator]) => dateOf(year, month, day, separator));

const impossibleDates = fc.oneof(
  fc
    .tuple(fc.integer({ min: 2021, max: 2023 }), fc.integer({ min: 29, max: 31 }), dateSeparators)
    .map(([year, day, separator]) => dateOf(year, 2, day, separator)),
  fc
    .tuple(fc.integer({ min: 2020, max: 2026 }), fc.integer({ min: 13, max: 19 }), dateSeparators)
    .map(([year, month, separator]) => dateOf(year, month, 1, separator)),
);

function groupThousands(digits: string): string {
  return digits.replaceAll(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function numberText(cents: number, style: NumberStyle): string {
  const whole = String(Math.floor(cents / 100));
  const fraction = twoDigits(cents % 100);
  const integer = style.grouped ? groupThousands(whole) : whole;
  return style.decimals || fraction !== "00" ? `${integer}.${fraction}` : integer;
}

function amountText(amount: AmountDraft, style: AmountStyle): string {
  const sign = amount.cents < 0 ? "-" : "";
  const quantity = numberText(Math.abs(amount.cents), style);
  if (amount.commodity === "") {
    return `${sign}${quantity}`;
  }
  if (amount.commodity === "$") {
    return style.signAfterCommodity ? `$${sign}${quantity}` : `${sign}$${quantity}`;
  }
  return style.commodityFirst
    ? `${amount.commodity} ${sign}${quantity}`
    : `${sign}${quantity} ${amount.commodity}`;
}

const amountStyles = fc.record({
  grouped: fc.boolean(),
  decimals: fc.boolean(),
  commodityFirst: fc.boolean(),
  signAfterCommodity: fc.boolean(),
});

const cashAmounts: fc.Arbitrary<PostingAmount> = fc.record({
  kind: fc.constant("cash"),
  cents: fc.integer({ min: -250_000, max: 250_000 }),
  style: amountStyles,
});

const pricedAmounts: fc.Arbitrary<PostingAmount> = fc.record({
  kind: fc.constant("priced"),
  quantity: fc
    .tuple(fc.integer({ min: 1, max: 50 }), fc.boolean())
    .map(([size, sold]) => (sold ? -size : size)),
  commodity: pricedCommodities,
  priceCents: fc.integer({ min: 100, max: 50_000 }),
  priceForm: fc.constantFrom<PriceForm>(
    "lot-price",
    "fixated-lot-price",
    "cost",
    "fixated-cost",
    "total-cost",
  ),
  lotDate: fc.option(dates, { nil: undefined }),
  lotNote: fc.option(fc.constantFrom("first lot", "rebalance"), { nil: undefined }),
});

/** What a posting amount adds to its transaction's balance, in cents of the cash commodity. */
function weightOf(amount: PostingAmount): number {
  if (amount.kind === "cash") {
    return amount.cents;
  }
  if (amount.priceForm === "total-cost") {
    return Math.sign(amount.quantity) * amount.priceCents;
  }
  return amount.quantity * amount.priceCents;
}

const plainAmount: AmountStyle = {
  grouped: false,
  decimals: true,
  commodityFirst: false,
  signAfterCommodity: false,
};

function pricedAmountText(amount: PricedAmount, cash: CashCommodity): string {
  const price = amountText({ cents: amount.priceCents, commodity: cash }, plainAmount);
  const quantity = `${amount.quantity} ${amount.commodity}`;
  if (amount.priceForm === "cost") {
    return `${quantity} @ ${price}`;
  }
  if (amount.priceForm === "fixated-cost") {
    return `${quantity} @ =${price}`;
  }
  if (amount.priceForm === "total-cost") {
    return `${quantity} @@ ${price}`;
  }
  const lotPrice = amount.priceForm === "fixated-lot-price" ? `{=${price}}` : `{${price}}`;
  const lotDate = amount.lotDate === undefined ? "" : ` [${amount.lotDate}]`;
  const lotNote = amount.lotNote === undefined ? "" : ` (${amount.lotNote})`;
  return `${quantity} ${lotPrice}${lotDate}${lotNote}`;
}

function postingAmountText(amount: PostingAmount, cash: CashCommodity): string {
  return amount.kind === "cash"
    ? amountText({ cents: amount.cents, commodity: cash }, amount.style)
    : pricedAmountText(amount, cash);
}

function noteText(note: string | undefined): string {
  return note === undefined ? "" : `  ; ${note}`;
}

function postingDrafts(amounts: fc.Arbitrary<PostingAmount>): fc.Arbitrary<PostingDraft> {
  return fc.record({
    account: accounts,
    separator: separators,
    amount: amounts,
    note: fc.option(remarks, { nil: undefined }),
  });
}

function headers(date: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc
    .tuple(
      date,
      fc.constantFrom("", "* ", "! "),
      fc.constantFrom("", "(A1) ", "(1001) "),
      payees,
      fc.option(remarks, { nil: undefined }),
    )
    .map(
      ([written, status, code, payee, note]) =>
        `${written} ${status}${code}${payee}${noteText(note)}`,
    );
}

/**
 * A transaction that balances as written. Its one priced posting, if any, is
 * priced in the cash commodity, since ledger converts a single priced commodity
 * to its price but not two. The last posting is elided or carries the rest; a null
 * posting needs something to take, so it is elided only when the rest is not zero.
 */
function transactions(date: fc.Arbitrary<string>): fc.Arbitrary<TransactionDraft> {
  return fc
    .record({
      header: headers(date),
      indent: indents,
      notes: fc.array(remarks, { maxLength: 2 }),
      cash: fc.constantFrom<CashCommodity>("$", "EUR", ""),
      cashPostings: fc.array(postingDrafts(cashAmounts), { minLength: 1, maxLength: 2 }),
      pricedPosting: fc.option(postingDrafts(pricedAmounts), { nil: undefined }),
      pricedPosition: fc.nat(),
      closingAccount: accounts,
      closingSeparator: separators,
      closingStyle: amountStyles,
      closingNote: fc.option(remarks, { nil: undefined }),
      elided: fc.boolean(),
    })
    .map((drawn) => {
      const drafts = [...drawn.cashPostings];
      // A bare amount cannot price a commodity, so a bare transaction keeps its cash postings only.
      if (drawn.pricedPosting !== undefined && drawn.cash !== "") {
        drafts.splice(drawn.pricedPosition % (drafts.length + 1), 0, drawn.pricedPosting);
      }
      const rest = -drafts.reduce((sum, draft) => sum + weightOf(draft.amount), 0);
      const closingAmount =
        drawn.elided && rest !== 0
          ? ""
          : `${drawn.closingSeparator}${amountText({ cents: rest, commodity: drawn.cash }, drawn.closingStyle)}`;
      return {
        header: drawn.header,
        indent: drawn.indent,
        notes: drawn.notes.map((note) => `; ${note}`),
        postings: [
          ...drafts.map(
            (draft) =>
              `${draft.account}${draft.separator}${postingAmountText(draft.amount, drawn.cash)}${noteText(draft.note)}`,
          ),
          `${drawn.closingAccount}${closingAmount}${noteText(drawn.closingNote)}`,
        ],
      };
    });
}

function transactionText(transaction: TransactionDraft): string {
  const lines = [...transaction.notes, ...transaction.postings].map(
    (line) => `${transaction.indent}${line}`,
  );
  return `${[transaction.header, ...lines].join("\n")}\n`;
}

const accountDirectives = fc
  .tuple(
    accounts,
    indents,
    fc.array(fc.constantFrom("note Everyday spending", "; kept for the household"), {
      maxLength: 2,
    }),
  )
  .map(([account, indent, lines]) =>
    [`account ${account}`, ...lines.map((line) => `${indent}${line}`), ""].join("\n"),
  );

const commodityFormats = {
  $: ["format $1,000.00"],
  EUR: ["format 1,000.00 EUR", "format EUR 1,000.00"],
  ACME: ["format 1000 ACME"],
} as const;

const commodityDirectives = fc.constantFrom("$", "EUR", "ACME").chain((commodity) =>
  fc
    .tuple(
      indents,
      fc.option(fc.constant("note Written in the journal"), { nil: undefined }),
      fc.option(fc.constantFrom(...commodityFormats[commodity]), { nil: undefined }),
    )
    .map(([indent, note, format]) =>
      [`commodity ${commodity}`, note, format]
        .filter((line) => line !== undefined)
        .map((line, index) => (index === 0 ? line : `${indent}${line}`))
        .join("\n")
        .concat("\n"),
    ),
);

const priceDirectives = fc
  .tuple(
    dates,
    fc.option(fc.constantFrom("09:30:00", "16:00:00"), { nil: undefined }),
    pricedCommodities,
    fc.integer({ min: 100, max: 50_000 }),
    fc.constantFrom<CashCommodity>("$", "EUR"),
    amountStyles,
  )
  .map(([date, time, priced, cents, commodity, style]) => {
    const moment = time === undefined ? date : `${date} ${time}`;
    return `P ${moment} ${priced} ${amountText({ cents, commodity }, style)}\n`;
  });

const commentLines = fc
  .tuple(fc.constantFrom(";", "#", "%", "|", "*"), remarks)
  .map(([marker, remark]) => `${marker} ${remark}\n`);

const commentBlocks = fc
  .tuple(
    fc.constantFrom("comment", "test"),
    fc.array(
      fc.constantFrom(
        "anything ?? here",
        "2024-01-05 Example Grocer",
        "    Expenses:Food  $5.00",
        "a plain line",
      ),
      { maxLength: 3 },
    ),
  )
  .map(([keyword, body]) => [keyword, ...body, `end ${keyword}`, ""].join("\n"));

const readableEntries = fc.oneof(
  { weight: 4, arbitrary: transactions(dates).map(transactionText) },
  { weight: 1, arbitrary: accountDirectives },
  { weight: 1, arbitrary: commodityDirectives },
  { weight: 1, arbitrary: priceDirectives },
  { weight: 1, arbitrary: commentLines },
  { weight: 1, arbitrary: commentBlocks },
);

/** Amounts ledger refuses and the core reads as a syntax error. */
const brokenAmounts = fc.constantFrom(
  "$1,00.50",
  "ten dollars",
  "10 ACME {$2.00",
  "10 ACME {$1.00} {$2.00}",
  "10 ACME @",
  "10 ACME @ $1.00 @ $2.00",
  "10 ACME [2024-13-45]",
  "10 ACME {$2.00} (first lot",
);

const impossiblyDatedTransactions = transactions(impossibleDates).map(transactionText);

const transactionsWithABrokenPosting = fc
  .tuple(transactions(dates), accounts, separators, brokenAmounts, fc.nat())
  .map(([transaction, account, separator, amount, position]) => {
    const postings = [...transaction.postings];
    postings.splice(position % (postings.length + 1), 0, `${account}${separator}${amount}`);
    return transactionText({ ...transaction, postings });
  });

const pricesWithoutAPrice = fc
  .tuple(dates, pricedCommodities)
  .map(([date, commodity]) => `P ${date} ${commodity}\n`);

const strayBlockEnds = fc.constantFrom("end comment\n", "end test\n");

const orphanPostings = fc
  .tuple(indents, accounts, separators, cashAmounts)
  .map(
    ([indent, account, separator, amount]) =>
      `\n${indent}${account}${separator}${postingAmountText(amount, "$")}\n`,
  );

/** An entry with or without a blank line before it. */
function separated(texts: fc.Arbitrary<string>): fc.Arbitrary<string> {
  return fc.tuple(texts, fc.boolean()).map(([text, blank]) => (blank ? `\n${text}` : text));
}

/** Lines whose first character opens nothing in ledger, which skips them without a message. */
const unknownLines = fc.constantFrom(
  "?? junk here\n",
  ") this line is not an entry\n",
  "& stray text\n",
  "> a quoted reply\n",
);

/** Ledger reads a virtual posting, which stays out of the balance; the core refuses it as unsupported. */
const transactionsWithAVirtualPosting = fc
  .tuple(transactions(dates), accounts, separators, cashAmounts, fc.nat())
  .map(([transaction, account, separator, amount, position]) => {
    const postings = [...transaction.postings];
    const virtual = `(${account})${separator}${postingAmountText(amount, "$")}`;
    postings.splice(position % (postings.length + 1), 0, virtual);
    return transactionText({ ...transaction, postings });
  });

const invalidEntries: fc.Arbitrary<GeneratedEntry> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc
      .oneof(
        separated(impossiblyDatedTransactions),
        separated(transactionsWithABrokenPosting),
        separated(pricesWithoutAPrice),
        separated(strayBlockEnds),
        orphanPostings,
      )
      .map((text): GeneratedEntry => ({ refusedBy: "both", text })),
  },
  {
    weight: 2,
    arbitrary: fc
      .oneof(separated(unknownLines), separated(transactionsWithAVirtualPosting))
      .map((text): GeneratedEntry => ({ refusedBy: "core", text })),
  },
);

/** Half the places that can take an invalid entry take one, so journals without any still occur. */
const maybeInvalidEntries = fc.option(invalidEntries, { nil: undefined, freq: 2 });

const separatedReadableEntries: fc.Arbitrary<GeneratedEntry> = separated(readableEntries).map(
  (text) => ({ refusedBy: "neither", text }),
);

function withoutFinalNewline(entries: readonly GeneratedEntry[]): readonly GeneratedEntry[] {
  const last = entries.at(-1);
  if (last === undefined || !isReadable(last)) {
    return entries;
  }
  return [...entries.slice(0, -1), { ...last, text: last.text.slice(0, -1) }];
}

function joined(entries: readonly GeneratedEntry[], lineEnding: string): string {
  return entries
    .map((entry) => entry.text)
    .join("")
    .replaceAll("\n", lineEnding);
}

export const generatedJournals: fc.Arbitrary<GeneratedJournal> = fc
  .record({
    body: fc.array(fc.tuple(maybeInvalidEntries, separatedReadableEntries), {
      minLength: 1,
      maxLength: 8,
    }),
    trailing: maybeInvalidEntries,
    finalNewline: fc.boolean(),
    lineEnding: fc.constantFrom("\n", "\r\n"),
  })
  .map(({ body, trailing, finalNewline, lineEnding }) => {
    const drawn = [...body.flat(), trailing].filter((entry) => entry !== undefined);
    const entries = finalNewline ? drawn : withoutFinalNewline(drawn);
    return {
      readableSource: joined(entries.filter(isReadable), lineEnding),
      mixedSource: joined(entries, lineEnding),
      entries,
    };
  });

type Corruption = {
  readonly kind: "delete" | "duplicate" | "swap" | "insert";
  readonly at: number;
  readonly length: number;
  readonly text: string;
};

function corrupted(source: string, corruption: Corruption): string {
  const at = corruption.at % (source.length + 1);
  const end = Math.min(source.length, at + corruption.length);
  if (corruption.kind === "delete") {
    return source.slice(0, at) + source.slice(end);
  }
  if (corruption.kind === "duplicate") {
    return source.slice(0, end) + source.slice(at, end) + source.slice(end);
  }
  if (corruption.kind === "swap") {
    return (
      source.slice(0, at) + source.slice(at + 1, at + 2) + source.charAt(at) + source.slice(at + 2)
    );
  }
  return source.slice(0, at) + corruption.text + source.slice(at);
}

/** Characters the grammar gives meaning to, and a few it never writes. */
const insertions = fc.constantFrom(
  " ",
  "\t",
  "\n",
  "\r",
  ";",
  "@",
  "@@",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  "=",
  "*",
  "!",
  "-",
  ",",
  ".",
  "/",
  ":",
  "$",
  "0",
  "9",
  '"',
  "\\",
  "comment\n",
  "end ",
  "é",
  "日",
);

/** Generated journals with a few characters deleted, duplicated, swapped or inserted. */
export const corruptedJournals: fc.Arbitrary<string> = fc
  .tuple(
    generatedJournals,
    fc.array(
      fc.record({
        kind: fc.constantFrom<Corruption["kind"]>("delete", "duplicate", "swap", "insert"),
        at: fc.nat(),
        length: fc.integer({ min: 1, max: 8 }),
        text: insertions,
      }),
      { minLength: 1, maxLength: 4 },
    ),
  )
  .map(([journal, corruptions]) => corruptions.reduce(corrupted, journal.mixedSource));
