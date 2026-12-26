import { describe, expect, it } from "vitest";
import { abbreviateAccount, abbreviateResolvedAccount, truncatePayee } from "./abbreviate.js";
import { displayWidth } from "../text-width/text-width.js";

describe("abbreviateAccount at 22 columns", () => {
  it.each([
    ["fits", "ABCDEFGHIJKLMNOPQRSTUV", "ABCDEFGHIJKLMNOPQRSTUV"],
    ["shorter than the width is not padded", "Assets:Bank", "Assets:Bank"],
    ["one segment keeps its last 20 columns", "ABCDEFGHIJKLMNOPQRSTUVW", "..DEFGHIJKLMNOPQRSTUVW"],
    ["many one-letter segments", "A:B:C:D:E:F:G:H:I:J:K:L", "..:C:D:E:F:G:H:I:J:K:L"],
    [
      "two segments cut the first by the overflow",
      "Aaaaaaaaaa:Bbbbbbbbbbbb",
      "Aaaaaaaaa:Bbbbbbbbbbbb",
    ],
    ["two segments cut deeper", "Aaaaaaaaaa:Bbbbbbbbbbbbbbb", "Aaaaaa:Bbbbbbbbbbbbbbb"],
    [
      "three segments whose minimal form fits exactly",
      "Abcdefghij:Klmnopqrst:Uvwxyz0123456789",
      "Ab:Kl:Uvwxyz0123456789",
    ],
    [
      "minimal form one column too wide",
      "Abcdefghij:Klmnopqrst:Uvwxyz0123456789a",
      "..Kl:Uvwxyz0123456789a",
    ],
    [
      "minimal form two columns too wide",
      "Abcdefghij:Klmnopqrst:Uvwxyz0123456789ab",
      "..l:Uvwxyz0123456789ab",
    ],
    [
      "four segments, minimal form too wide",
      "Abcdef:Ghijkl:Mnopqr:Stuvwxyz012345",
      "..Gh:Mn:Stuvwxyz012345",
    ],
    [
      "two segments whose first would fall below 2",
      "Abcdefghij:Klmnopqrstuvwxyz0123",
      "..Klmnopqrstuvwxyz0123",
    ],
  ])("%s", (_label, account, expected) => {
    expect(abbreviateAccount(account, 22)).toBe(expected);
  });

  it("drops a wide character that straddles the boundary and adds a dot", () => {
    expect(abbreviateAccount("漢".repeat(11) + "A", 22)).toBe("..." + "漢".repeat(9) + "A");
  });

  it.each([
    ["wide first segment, overflow of one", "漢字漢字漢:Bbbbbbbbbbbb", "漢字漢字.:Bbbbbbbbbbbb"],
    ["wide first segment, deeper cut", "漢字漢字漢:Bbbbbbbbbbbbbbbb", "漢字.:Bbbbbbbbbbbbbbbb"],
    ["wide first segment, even cut", "漢字漢字漢:Bbbbbbbbbbbbb", "漢字漢字:Bbbbbbbbbbbbb"],
    [
      "wide segments reduced to one ideograph",
      "漢字漢字:漢字漢字:Bbbbbbbbbbbbbbbb",
      "漢:漢:Bbbbbbbbbbbbbbbb",
    ],
    ["wide first segment cut to a dot", "漢字漢字:Bbbbbbbbbbbbbbbbbb", "漢.:Bbbbbbbbbbbbbbbbbb"],
    [
      "mixed segments reduced to a letter and a dot",
      "A漢字漢:A漢字漢:Bbbbbbbbbbbbbbbb",
      "A.:A.:Bbbbbbbbbbbbbbbb",
    ],
    ["mixed first segment abbreviated", "A漢字漢:Bbbbbbbbbbbbbbbbbbb", "A.:Bbbbbbbbbbbbbbbbbbb"],
    [
      "a mark past the cut is dropped",
      "é".repeat(10) + ":Bbbbbbbbbbbb",
      "é".repeat(8) + "e:Bbbbbbbbbbbb",
    ],
  ])("cuts by columns: %s", (_label, account, expected) => {
    expect(abbreviateAccount(account, 22)).toBe(expected);
  });

  it.each([
    [
      "trailing space after a two-segment cut is trimmed",
      "Aaaa Bbbbbb:Cccccccccccccccc",
      "Aaaa:Cccccccccccccccc",
    ],
    ["an inner space is kept", "Aaaa Bbbbbb:Cccccccccccccc", "Aaaa Bb:Cccccccccccccc"],
    [
      "trailing space after a stand-in cut is trimmed",
      "Expenses:Food and Drink:Fresh Produce",
      "Ex:Food:Fresh Produce",
    ],
    [
      "trailing space in the minimal form is trimmed",
      "A Bcdef:Ghijklmnopqrstuvwxy",
      "A:Ghijklmnopqrstuvwxy",
    ],
    [
      "minimal form too wide after trimming",
      "A Bcdef:Ghijklmnopqrstuvwxyz0",
      "..hijklmnopqrstuvwxyz0",
    ],
  ])("trims spaces after a cut: %s", (_label, account, expected) => {
    expect(abbreviateAccount(account, 22)).toBe(expected);
  });

  // Stand-in: ledger's split across three or more segments was not observed.
  // Replace once ledger's split is observed.
  it("stand-in: cuts the earliest segment first, never below 2, to exactly 22 columns", () => {
    const result = abbreviateAccount("Abcdefgh:Klmnopqr:Stuvwxyz0123456", 22);
    expect(displayWidth(result)).toBe(22);
    expect(result).toBe("Ab:Klm:Stuvwxyz0123456");
  });

  it("stand-in: leaves later segments intact while the earliest absorbs the overflow", () => {
    expect(abbreviateAccount("Abcdefghijkl:Mnopqr:Stuvwxyz", 22)).toBe("Abcdef:Mnopqr:Stuvwxyz");
  });
});

describe("truncatePayee at 20 columns", () => {
  it.each([
    ["exactly the width", "A".repeat(20), "A".repeat(20)],
    ["one over", "A".repeat(21), "A".repeat(18) + ".."],
    ["two over", "A".repeat(22), "A".repeat(18) + ".."],
    ["shorter is not padded", "Short", "Short"],
    [
      "a letter then ideographs, last one straddles",
      "A" + "漢".repeat(9) + "字字",
      "A漢漢漢漢漢漢漢漢...",
    ],
    ["a letter then ten ideographs", "B" + "漢".repeat(10), "B漢漢漢漢漢漢漢漢..."],
    ["ideographs after seventeen letters", "A".repeat(17) + "漢字", "A".repeat(17) + "..."],
    ["fits with a final ideograph", "A".repeat(18) + "漢", "A".repeat(18) + "漢"],
    ["combining sequences cut by code point", "é".repeat(21), "é".repeat(17) + "e.."],
  ])("%s", (_label, payee, expected) => {
    expect(truncatePayee(payee, 20)).toBe(expected);
  });

  it("keeps a payee of 21 columns whole at width 21", () => {
    expect(truncatePayee("B".repeat(21), 21)).toBe("B".repeat(21));
    expect(truncatePayee("B".repeat(22), 21)).toBe("B".repeat(19) + "..");
  });
});

describe("abbreviateResolvedAccount at 22 columns", () => {
  it.each([
    ["fits", "Assets:Pool:@:Gift", "Gift", "Assets:Pool:@:Gift"],
    [
      "abbreviates like any account while its shortest form fits",
      "Assets:Shared:Household:@:Eq:Gift",
      "Eq:Gift",
      "As:Sh:Househ:@:Eq:Gift",
    ],
    [
      "keeps the marker and the tail of the remote account when the shortest form is too wide",
      "Assets:Shared:Household:@:Expenses:Food:SupermarketRunsEveryWeek",
      "Expenses:Food:SupermarketRunsEveryWeek",
      "..:@:rketRunsEveryWeek",
    ],
    [
      "shows a remote account that fits after the marker whole, without padding dots",
      "Assets:Shared:Household:@:Equity:Household",
      "Equity:Household",
      "..:@:Equity:Household",
    ],
    [
      "does not let a cut at a colon read as a doubled colon after the marker",
      "Assets:Shared:Household:Savings:@:Assets:Shared:Household:Saving",
      "Assets:Shared:Household:Saving",
      "..:@:Household:Saving",
    ],
  ])("%s", (_name, account, remoteAccount, expected) => {
    const shown = abbreviateResolvedAccount(account, remoteAccount, 22);
    expect(shown).toBe(expected);
    expect(displayWidth(shown)).toBeLessThanOrEqual(22);
  });
});

describe("abbreviateResolvedAccount with the other journal's name", () => {
  const remoteA = "member-a:Assets:Shared:Household";
  const remoteB = "member-b:Assets:Shared:Household";

  it("keeps the journal's name behind the marker when it cuts, so two journals stay apart", () => {
    const shownA = abbreviateResolvedAccount(
      `Equity:Contributions:Members:@:${remoteA}`,
      remoteA,
      22,
      "member-a",
    );
    const shownB = abbreviateResolvedAccount(
      `Equity:Contributions:Members:@:${remoteB}`,
      remoteB,
      22,
      "member-b",
    );
    expect([shownA, shownB]).toEqual(["..:@:member-a:ousehold", "..:@:member-b:ousehold"]);
    expect(displayWidth(shownA)).toBe(22);
  });

  it("cuts as before without a journal's name, which would make the two the same", () => {
    expect(
      abbreviateResolvedAccount(`Equity:Contributions:Members:@:${remoteA}`, remoteA, 22),
    ).toBe(abbreviateResolvedAccount(`Equity:Contributions:Members:@:${remoteB}`, remoteB, 22));
  });

  it("cuts as before when the journal's name leaves no room after it", () => {
    const remote = "a-very-long-member-name:Assets:Cash";
    expect(
      abbreviateResolvedAccount(
        `Equity:Contributions:Members:@:${remote}`,
        remote,
        22,
        "a-very-long-member-name",
      ),
    ).toBe(abbreviateResolvedAccount(`Equity:Contributions:Members:@:${remote}`, remote, 22));
  });
});
