import * as fc from "fast-check";

/*
 * Journal sets for the generated tests of journal postings and of the reports that resolve
 * them. Every journal name, tag value and amount field has one width, so journals drawn from
 * one skeleton put their entries, postings and declarations at the same offsets, and an answer
 * read from the wrong journal's rows would look plausible.
 */
const journalNames = ["alpha", "bravo", "delta"] as const;
const tagValues = [...journalNames, "Bravo", "omega", "br:vo"] as const;
const linkAccounts = ["Assets:Link:One", "Assets:Link:Two", "Assets:Link:One:Sub"] as const;
const declaredAccounts = [...linkAccounts, "Assets:Bank:Checking", "Assets:Bank:@:Fees"] as const;

type DeclarationShape = {
  readonly account: (typeof declaredAccounts)[number];
  readonly tagged: boolean;
};

type TransactionShape = {
  readonly date: string;
  readonly account: (typeof linkAccounts)[number];
  readonly link: string | undefined;
  readonly quantity: string;
  readonly kind: "written" | "elided" | "two-commodities";
};

type Skeleton = {
  readonly declarations: readonly DeclarationShape[];
  readonly transactions: readonly TransactionShape[];
};

const skeleton: fc.Arbitrary<Skeleton> = fc.record({
  declarations: fc.array(
    fc.record({
      account: fc.constantFrom(...linkAccounts, ...declaredAccounts),
      tagged: fc.constantFrom(true, true, true, false),
    }),
    { minLength: 1, maxLength: 6 },
  ),
  transactions: fc.array(
    fc.record({
      date: fc.constantFrom("2026-01-10", "2026-01-11", "2026-02-10", "2026-03-01"),
      account: fc.constantFrom(...linkAccounts),
      link: fc.constantFrom(undefined, undefined, "trip1", "trip2"),
      quantity: fc.constantFrom("100.00", "250.00", "250.0 ", "40.00 "),
      kind: fc.constantFrom("written", "written", "written", "elided", "two-commodities"),
    }),
    { minLength: 1, maxLength: 8 },
  ),
});

/*
 * One draw per declaration and transaction of the skeleton, so each journal fills it its own
 * way. A target left undefined is the journal's partner, and a flipped journal negates the
 * first journal's amounts, so journals sharing a skeleton often name each other and pair.
 */
const filling = fc.record({
  targets: fc.array(
    fc.oneof({ arbitrary: fc.constant(undefined), weight: 3 }, fc.constantFrom(...tagValues)),
    {
      minLength: 6,
      maxLength: 6,
    },
  ),
  negated: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
  flipped: fc.constantFrom(true, true, true, false),
});

type Filling = {
  readonly targets: readonly (string | undefined)[];
  readonly negated: readonly boolean[];
  readonly flipped: boolean;
};

// Alpha and bravo name each other; delta names alpha.
const partnerOf = (index: number): string => (index === 0 ? "bravo" : "alpha");

function declarationText(shape: DeclarationShape, target: string): string {
  // A tagged and an untagged declaration have the same width.
  const comment = shape.tagged ? `; journal: ${target}` : `; note:    ${target}`;
  return [`account ${shape.account}`, `    ${comment}`, ""].join("\n");
}

function transactionText(shape: TransactionShape, negated: boolean): string {
  const amount = `${negated ? "-" : " "}${shape.quantity}`;
  const link = `        ; ${shape.link === undefined ? "note: none " : `link: ${shape.link}`}`;
  const lines = [`${shape.date} Transfer`];
  if (shape.kind === "written") {
    lines.push(`    ${shape.account}  ${amount} SGD`, link, "    Assets:Bank:Checking");
  } else if (shape.kind === "elided") {
    lines.push(`    ${shape.account}`, link, `    Assets:Bank:Checking  ${amount} SGD`);
  } else {
    lines.push(
      `    ${shape.account}`,
      link,
      `    Assets:Bank:Checking  ${amount} SGD`,
      `    Assets:Bank:Cash  ${amount} USD`,
    );
  }
  return [...lines, ""].join("\n");
}

function journalText(
  shape: Skeleton,
  fill: Filling,
  partner: string,
  signs: readonly boolean[],
): string {
  return [
    ...shape.declarations.map((declaration, index) =>
      declarationText(declaration, fill.targets[index] ?? partner),
    ),
    ...shape.transactions.map((transaction, index) =>
      transactionText(transaction, (signs[index] ?? false) !== fill.flipped),
    ),
  ].join("\n");
}

export const journalSets: fc.Arbitrary<{
  readonly sources: Record<string, string>;
  focus: string;
}> = fc
  .record({
    count: fc.constantFrom(2, 2, 3),
    shared: fc.boolean(),
    skeletons: fc.array(skeleton, { minLength: 3, maxLength: 3 }),
    fillings: fc.array(filling, { minLength: 3, maxLength: 3 }),
    focus: fc.nat(),
  })
  .map(({ count, shared, skeletons, fillings, focus }) => {
    const names = journalNames.slice(0, count);
    const sources = Object.fromEntries(
      names.map((name, index) => {
        const shape = (shared ? skeletons[0] : skeletons[index]) as Skeleton;
        const fill = fillings[index] as Filling;
        const signs = shared && index > 0 ? (fillings[0] as Filling).negated : fill.negated;
        return [
          name,
          journalText(
            shape,
            { ...fill, flipped: index > 0 && fill.flipped },
            partnerOf(index),
            signs,
          ),
        ];
      }),
    );
    return { sources, focus: names[focus % names.length] as string };
  });
