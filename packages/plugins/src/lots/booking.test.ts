import { describe, expect, it } from "vitest";
import { parse } from "@ledgerlib/core";
import type { TransactionView } from "@ledgerlib/core";
import { runLots } from "../../test-support/lots-run.js";
import { bookedPostingOf, createPairBook } from "./booking.js";
import type { BookedPosting } from "./booking.js";
import { lotsKey } from "./lots.js";
import type { BookingMethod, Disposal, ExactAmount, Lot } from "./lots.js";

const broker = "account Assets:Broker\n";

function transactionsOf(source: string): readonly TransactionView[] {
  return parse(source).tables.transactions;
}
const taggedBroker = (method: string): string => `account Assets:Broker  ; booking: ${method}\n`;

function shown(value: ExactAmount | undefined): string | undefined {
  return value === undefined
    ? undefined
    : `${value.commodity} ${value.quantity.numerator}/${value.quantity.denominator}`;
}

function usd(whole: number): string {
  return `USD ${whole}/1`;
}

function lotLine(lot: Lot): string {
  const { year, month, day } = lot.date;
  return `${year}-${month}-${day} ${lot.quantity.quantity}`;
}

function disposalLine(disposal: Disposal): string {
  const { year, month, day } = disposal.lot.date;
  return `${disposal.quantity.quantity} from ${year}-${month}-${day} gain ${shown(disposal.gain)}`;
}

const twoBuys = [
  "2024-01-10 Buy",
  "  Assets:Broker  10 ACME @ USD 20.00",
  "  Assets:Cash",
  "",
  "2024-02-10 Buy",
  "  Assets:Broker  10 ACME @@ USD 300.00",
  "  Assets:Cash",
  "",
].join("\n");

const sell = (date: string, tail: string): string =>
  `${date} Sell\n  Assets:Broker  ${tail}\n  Assets:Cash\n\n`;

describe("opening lots", () => {
  it("reads the lot price, basis, date and note from the acquiring posting", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  10 ACME {USD 20.00} [2024-01-05] (first) @ USD 21.00\n  Assets:Cash\n",
    );
    const [lot] = run.openLots;
    expect(lot?.price?.perUnit).toEqual({ numerator: 20n, denominator: 1n });
    expect(lot?.price?.fixated).toBe(false);
    expect(lot?.basis?.perUnit).toEqual({ numerator: 20n, denominator: 1n });
    expect(lot?.date).toEqual({ year: 2024, month: 1, day: 5 });
    expect(lot?.note).toBe("first");
  });

  it("takes the unit cost as the lot price, and a total cost divided by the quantity", async () => {
    const run = await runLots(twoBuys);
    expect(run.openLots.map((lot) => lot.price?.perUnit)).toEqual([
      { numerator: 20n, denominator: 1n },
      { numerator: 30n, denominator: 1n },
    ]);
  });

  it("keeps a total cost that does not divide evenly exact", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  3 ACME @@ USD 10.00\n  Assets:Cash\n",
    );
    expect(run.openLots[0]?.basis?.perUnit).toEqual({ numerator: 10n, denominator: 3n });
  });

  it("marks a fixated cost as a fixated lot price", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  1 ACME @ =USD 20.00\n  Assets:Cash\n",
    );
    expect(run.openLots[0]?.price?.fixated).toBe(true);
  });

  it("leaves price and basis unknown when the posting has neither cost nor lot price", async () => {
    const run = await runLots(
      `${broker}${"2024-01-10 Move\n  Assets:Broker  4 ACME\n  Assets:Other\n"}`,
    );
    expect(run.openLots[0]?.price).toBeUndefined();
    expect(run.openLots[0]?.basis).toBeUndefined();
  });

  it("does not track an account and commodity that nothing gives a cost, annotation or tag", async () => {
    const run = await runLots("2024-01-10 Pay\n  Assets:Cash  USD 5.00\n  Expenses:Food\n");
    expect(run.openLots).toEqual([]);
    expect(run.disposals).toEqual([]);
  });

  it("books an earlier plain posting when a later posting tracks the same pair", async () => {
    const run = await runLots(
      [
        "2024-01-10 Early holding",
        "  Assets:Broker  5 ACME",
        "  Equity:Opening  -5 ACME",
        "",
        "2024-02-10 Costed holding",
        "  Assets:Broker  2 ACME @ USD 20.00",
        "  Assets:Cash  USD -40.00",
        "",
      ].join("\n"),
    );

    expect(run.rules).toEqual([]);
    expect(
      run.openLots.map((lot) => [
        `${lot.date.year}-${lot.date.month}-${lot.date.day}`,
        lot.quantity.quantity,
        lot.price?.perUnit,
      ]),
    ).toEqual([
      ["2024-1-10", 5n, undefined],
      ["2024-2-10", 2n, { numerator: 20n, denominator: 1n }],
    ]);
  });
});

describe("fifo", () => {
  it("closes the oldest lot first and reports the gain", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME @ USD 40.00"));
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-1-10 gain USD 100/1"]);
    expect(run.disposals[0]?.proceeds && shown(run.disposals[0].proceeds)).toBe(usd(200));
    expect(shown(run.disposals[0]?.basis)).toBe(usd(100));
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 5", "2024-2-10 10"]);
  });

  it("spans lots when a sale is larger than the oldest", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-15 ACME @ USD 40.00"));
    expect(run.disposals.map(disposalLine)).toEqual([
      "-10 from 2024-1-10 gain USD 200/1",
      "-5 from 2024-2-10 gain USD 50/1",
    ]);
  });

  it("orders lots by their written date, not by the journal", async () => {
    const run = await runLots(
      [
        "2024-02-10 Buy",
        "  Assets:Broker  5 ACME {USD 30.00} [2024-02-10]",
        "  Assets:Cash",
        "",
        "2024-03-01 Buy later in the journal, earlier lot",
        "  Assets:Broker  5 ACME {USD 10.00} [2024-01-01]",
        "  Assets:Cash",
        "",
        sell("2024-04-01", "-3 ACME @ USD 40.00"),
      ].join("\n"),
    );
    expect(run.disposals.map(disposalLine)).toEqual(["-3 from 2024-1-1 gain USD 90/1"]);
  });

  it("annotates the closing posting with its disposals", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-15 ACME @ USD 40.00"));
    const closing = run.disposals[0]?.posting;
    expect(closing).toBeDefined();
    expect(run.disposals.every((disposal) => disposal.posting.row === closing?.row)).toBe(true);
  });
});

describe("lifo", () => {
  it("closes the newest lot first", async () => {
    const run = await runLots(
      taggedBroker("lifo") + twoBuys + sell("2024-03-10", "-5 ACME @ USD 40.00"),
    );
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-2-10 gain USD 50/1"]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-2-10 5", "2024-1-10 10"]);
  });
});

describe("strict", () => {
  const strict = taggedBroker("strict") + twoBuys;

  it("reports a sale that more than one lot could satisfy and closes by fifo", async () => {
    const run = await runLots(strict + sell("2024-03-10", "-5 ACME @ USD 40.00"));
    expect(run.rules).toEqual(["lots/ambiguous-sale"]);
    expect(run.result.diagnostics[0]?.severity).toBe("error");
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-1-10 gain USD 100/1"]);
  });

  it("accepts a sale that closes every fitting lot in full", async () => {
    const run = await runLots(strict + sell("2024-03-10", "-20 ACME @ USD 40.00"));
    expect(run.rules).toEqual([]);
    expect(run.disposals).toHaveLength(2);
  });

  it("accepts a sale an annotation narrows to one lot", async () => {
    const run = await runLots(strict + sell("2024-03-10", "-5 ACME {USD 30.00} @ USD 40.00"));
    expect(run.rules).toEqual([]);
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-2-10 gain USD 50/1"]);
  });
});

describe("specific lots", () => {
  it("closes the lot named by its price", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME {USD 30.00} @ USD 40.00"));
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-2-10 gain USD 50/1"]);
  });

  it("closes the lot named by its date", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME [2024-02-10] @ USD 40.00"));
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-2-10 gain USD 50/1"]);
  });

  it("closes the lot named by its note", async () => {
    const run = await runLots(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  5 ACME {USD 20.00} (alpha)",
        "  Assets:Cash",
        "",
        "2024-01-11 Buy",
        "  Assets:Broker  5 ACME {USD 25.00} (beta)",
        "  Assets:Cash",
        "",
        sell("2024-03-10", "-2 ACME (beta) @ USD 40.00"),
      ].join("\n"),
    );
    expect(run.disposals.map(disposalLine)).toEqual(["-2 from 2024-1-11 gain USD 30/1"]);
  });

  it("matches a price exactly, so a fixated price does not name an unfixated lot", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME {=USD 20.00} @ USD 40.00"));
    expect(run.rules).toEqual(["lots/no-matching-lot"]);
    expect(run.disposals).toEqual([]);
  });

  it("matches a fixated lot by a fixated price", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  5 ACME {=USD 20.00}\n  Assets:Cash  USD -100.00\n\n" +
        sell("2024-03-10", "-5 ACME {=USD 20.00} @ USD 40.00"),
    );
    expect(run.rules).toEqual([]);
    expect(run.disposals).toHaveLength(1);
  });

  it("reports an annotation that matches no open lot and closes nothing", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME {USD 99.00} @ USD 40.00"));
    expect(run.rules).toEqual(["lots/no-matching-lot"]);
    expect(run.disposals).toEqual([]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 10", "2024-2-10 10"]);
  });

  it("closes what the named lots hold and reports the rest", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-15 ACME {USD 30.00} @ USD 40.00"));
    expect(run.rules).toEqual(["lots/no-matching-lot"]);
    expect(run.disposals.map(disposalLine)).toEqual(["-10 from 2024-2-10 gain USD 100/1"]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 10"]);
  });
});

describe("short lots", () => {
  it("opens a short lot when a sale exceeds what the account holds in lots and writes no annotation", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  5 ACME @ USD 20.00\n  Assets:Cash\n\n" +
        sell("2024-02-10", "-8 ACME @ USD 30.00"),
    );
    expect(run.rules).toEqual([]);
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-1-10 gain USD 50/1"]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-2-10 -3"]);
    expect(run.openLots[0]?.basis?.perUnit).toEqual({ numerator: 30n, denominator: 1n });
  });

  it("gains when a short lot is closed below the price it was opened at", async () => {
    const run = await runLots(
      "2024-01-10 Short\n  Assets:Broker  -10 ACME @ USD 20.00\n  Assets:Cash\n\n" +
        sell("2024-02-10", "10 ACME @ USD 15.00"),
    );
    expect(shown(run.disposals[0]?.gain)).toBe(usd(50));
    expect(shown(run.disposals[0]?.proceeds)).toBe("USD -150/1");
    expect(shown(run.disposals[0]?.basis)).toBe("USD -200/1");
    expect(run.openLots).toEqual([]);
  });
});

describe("annotations only name lots on a sale", () => {
  const boughtAndSold =
    "2024-01-10 Buy\n  Assets:Broker  10 ACME @ USD 20.00\n  Assets:Cash\n\n" +
    sell("2024-02-10", "-10 ACME @ USD 40.00");

  it("reports an annotated sale with no lot open and opens nothing", async () => {
    const run = await runLots(
      boughtAndSold +
        "2024-03-10 Sell\n  Assets:Broker  -5 ACME {USD 20.00} @ USD 40.00\n  Assets:Cash  USD 200.00\n  Income:Gains\n",
    );
    expect(run.rules).toEqual(["lots/no-matching-lot"]);
    expect(run.disposals.map(disposalLine)).toEqual(["-10 from 2024-1-10 gain USD 200/1"]);
    expect(run.openLots).toEqual([]);
  });

  it("reports an annotated sale while only short lots are open and adds no lot", async () => {
    const run = await runLots(
      "2024-01-10 Short\n  Assets:Broker  -5 ACME @ USD 40.00\n  Assets:Cash\n\n" +
        sell("2024-02-10", "-5 ACME {USD 40.00} @ USD 40.00"),
    );
    expect(run.rules).toEqual(["lots/no-matching-lot"]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 -5"]);
  });

  it("closes shorts by the booking method when a purchase writes an annotation, and opens the excess as described", async () => {
    const run = await runLots(
      "2024-01-10 Short\n  Assets:Broker  -5 ACME @ USD 40.00\n  Assets:Cash\n\n" +
        "2024-02-10 Buy\n  Assets:Broker  10 ACME {USD 30.00} (rest) @ USD 30.00\n  Assets:Cash\n",
    );
    expect(run.rules).toEqual([]);
    expect(run.disposals.map(disposalLine)).toEqual(["5 from 2024-1-10 gain USD 50/1"]);
    expect(run.openLots.map(lotLine)).toEqual(["2024-2-10 5"]);
    expect(run.openLots[0]?.price?.perUnit).toEqual({ numerator: 30n, denominator: 1n });
    expect(run.openLots[0]?.note).toBe("rest");
  });
});

describe("strict covering shorts", () => {
  const shorts =
    taggedBroker("strict") +
    "2024-01-10 Short\n  Assets:Broker  -10 ACME @ USD 20.00\n  Assets:Cash\n\n" +
    "2024-02-10 Short\n  Assets:Broker  -10 ACME @ USD 30.00\n  Assets:Cash\n\n";

  it("reports a purchase that more than one short lot could satisfy", async () => {
    const run = await runLots(shorts + sell("2024-03-10", "5 ACME @ USD 25.00"));
    expect(run.rules).toEqual(["lots/ambiguous-sale"]);
    expect(run.disposals.map(disposalLine)).toEqual(["5 from 2024-1-10 gain USD -25/1"]);
  });

  it("accepts a purchase that closes every short lot in full", async () => {
    const run = await runLots(shorts + sell("2024-03-10", "20 ACME @ USD 25.00"));
    expect(run.rules).toEqual([]);
    expect(run.disposals).toHaveLength(2);
  });
});

describe("open lot order", () => {
  it("lists lots newest first under lifo, the later acquisition first on one date", async () => {
    const run = await runLots(
      taggedBroker("lifo") +
        [
          "2024-02-10 Buy",
          "  Assets:Broker  1 ACME {USD 30.00}",
          "  Assets:Cash",
          "",
          "2024-03-01 Buy",
          "  Assets:Broker  2 ACME {USD 10.00} [2024-01-01]",
          "  Assets:Cash",
          "",
          "2024-03-02 Buy",
          "  Assets:Broker  3 ACME {USD 11.00} [2024-02-10]",
          "  Assets:Cash",
          "",
        ].join("\n"),
    );
    expect(run.openLots.map(lotLine)).toEqual(["2024-2-10 3", "2024-2-10 1", "2024-1-1 2"]);
  });

  it("lists lots oldest first under fifo, the earlier acquisition first on one date", async () => {
    const run = await runLots(
      taggedBroker("fifo") +
        [
          "2024-02-10 Buy",
          "  Assets:Broker  1 ACME {USD 30.00}",
          "  Assets:Cash",
          "",
          "2024-03-02 Buy",
          "  Assets:Broker  3 ACME {USD 11.00} [2024-02-10]",
          "  Assets:Cash",
          "",
        ].join("\n"),
    );
    expect(run.openLots.map(lotLine)).toEqual(["2024-2-10 1", "2024-2-10 3"]);
  });
});

describe("many postings", () => {
  // Times the book alone: parsing and the host's other plugins are not what this guards.
  it("books twenty thousand postings well inside a second", () => {
    const lines: string[] = [];
    for (let index = 0; index < 10000; index += 1) {
      lines.push("2024-01-10 Buy", "  Assets:Broker  1 ACME @ USD 20.00", "  Assets:Cash", "");
    }
    for (let index = 0; index < 10000; index += 1) {
      lines.push("2024-02-10 Sell", "  Assets:Broker  -1 ACME @ USD 30.00", "  Assets:Cash", "");
    }
    const transactions = transactionsOf(lines.join("\n"));
    const book = createPairBook("Assets:Broker", "ACME", "fifo");
    let disposals = 0;
    const started = performance.now();
    for (const transaction of transactions) {
      const [posting] = transaction.postings;
      if (posting?.amount !== undefined) {
        const amount = posting.amount.value;
        disposals += book.book(bookedPostingOf(posting), amount, transaction.date).disposals.length;
      }
    }
    expect(performance.now() - started).toBeLessThan(1000);
    expect(disposals).toBe(10000);
    expect(book.openLots()).toEqual([]);
  });
});

// Work is counted as items the book's sequence moves, which does not depend on the runner's speed.
describe("booking work as the book grows", () => {
  const smallCount = 25_000;
  const largeCount = 100_000;
  // Four times the lots move about four times the items when booking is linear, and sixteen times when quadratic.
  const growthBound = 5;
  // A smoke bound on the large book: these take well under a second, and a quadratic book many seconds.
  const timeBound = 10_000;

  const [buy, datedBuy, sale] = transactionsOf(
    [
      "2024-01-10 Buy",
      "  Assets:Broker  1 ACME @ USD 20.00",
      "  Assets:Cash",
      "",
      "2024-01-10 Buy",
      "  Assets:Broker  1 ACME [2023-06-01] @ USD 20.00",
      "  Assets:Cash",
      "",
      "2024-06-10 Sell",
      "  Assets:Broker  -1 ACME @ USD 30.00",
      "  Assets:Cash",
      "",
    ].join("\n"),
  );
  const boughtView = buy?.postings[0];
  const datedView = datedBuy?.postings[0];
  const soldView = sale?.postings[0];
  if (
    buy === undefined ||
    sale === undefined ||
    boughtView?.amount === undefined ||
    datedView?.lot === undefined ||
    soldView?.amount === undefined
  ) {
    throw new Error("The journal above has two buys and a sale with amounts.");
  }
  const unit = boughtView.amount.value;
  const saleAmount = soldView.amount.value;
  const bought = bookedPostingOf(boughtView);
  const datedBought = bookedPostingOf(datedView);
  const sold = bookedPostingOf(soldView);

  // Each call is a day earlier than the last, so every such lot is older than all open lots.
  const olderThanAll = (index: number): BookedPosting => ({
    view: datedBought.view,
    fields: {
      ...datedBought.fields,
      lot: {
        ...datedBought.fields.lot,
        date: {
          year: 2023 - Math.floor(index / 336),
          month: 12 - (Math.floor(index / 28) % 12),
          day: 28 - (index % 28),
        },
      },
    },
  });

  const cases: readonly {
    readonly name: string;
    readonly method: BookingMethod;
    readonly acquiredBy: (index: number) => BookedPosting;
  }[] = [
    { name: "fifo, lots in date order", method: "fifo", acquiredBy: () => bought },
    { name: "strict, lots in date order", method: "strict", acquiredBy: () => bought },
    { name: "lifo, lots in date order", method: "lifo", acquiredBy: () => bought },
    {
      name: "fifo, every second lot older than all open lots",
      method: "fifo",
      acquiredBy: (index) => (index % 2 === 0 ? bought : olderThanAll(index)),
    },
    {
      name: "fifo, every second lot dated among the open lots",
      method: "fifo",
      acquiredBy: (index) => (index % 2 === 0 ? bought : datedBought),
    },
    {
      name: "lifo, every second lot dated among the open lots",
      method: "lifo",
      acquiredBy: (index) => (index % 2 === 0 ? bought : datedBought),
    },
  ];

  // Books the lots alone, opening every one and then closing them one sale at a time.
  const bookAndClose = (
    method: BookingMethod,
    acquiredBy: (index: number) => BookedPosting,
    lotCount: number,
  ): { readonly itemsMoved: number; readonly elapsed: number } => {
    let itemsMoved = 0;
    const book = createPairBook("Assets:Broker", "ACME", method, (moved) => {
      itemsMoved += moved;
    });
    let disposals = 0;
    const started = performance.now();
    for (let index = 0; index < lotCount; index += 1) {
      book.book(acquiredBy(index), unit, buy.date);
    }
    for (let index = 0; index < lotCount; index += 1) {
      disposals += book.book(sold, saleAmount, sale.date).disposals.length;
    }
    const elapsed = performance.now() - started;
    expect(disposals).toBe(lotCount);
    expect(book.openLots()).toEqual([]);
    return { itemsMoved, elapsed };
  };

  it.each(cases)(
    "grows in step with the number of lots: $name",
    ({ method, acquiredBy }) => {
      const small = bookAndClose(method, acquiredBy, smallCount);
      const large = bookAndClose(method, acquiredBy, largeCount);
      expect(large.itemsMoved / small.itemsMoved).toBeLessThan(growthBound);
      expect(large.elapsed).toBeLessThan(timeBound);
    },
    60_000,
  );
});

describe("many open lots", () => {
  it("sells one named lot out of 150,000 open lots", () => {
    const [buy, sale] = transactionsOf(
      [
        "2024-01-10 Buy",
        "  Assets:Broker  1 ACME @ USD 20.00",
        "  Assets:Cash  USD -20.00",
        "",
        "2024-02-10 Sell",
        "  Assets:Broker  -1 ACME {USD 20.00} @ USD 30.00",
        "  Assets:Cash  USD 30.00",
        "  Income:Gains  USD -10.00",
        "",
      ].join("\n"),
    );
    const bought = buy?.postings[0];
    const sold = sale?.postings[0];
    if (
      buy === undefined ||
      sale === undefined ||
      bought?.amount === undefined ||
      sold?.amount === undefined
    ) {
      throw new Error("The journal above has a buy and a sale with amounts.");
    }
    const book = createPairBook("Assets:Broker", "ACME", "fifo");
    const booked = bookedPostingOf(bought);
    const unit = bought.amount.value;
    for (let index = 0; index < 150_000; index += 1) {
      book.book(booked, unit, buy.date);
    }
    const booking = book.book(bookedPostingOf(sold), sold.amount.value, sale.date);
    expect(booking.issues).toEqual([]);
    expect(booking.disposals).toHaveLength(1);
    expect(book.openLots()).toHaveLength(149_999);
  });
});

describe("unknown amounts", () => {
  it("leaves proceeds and gain unknown for a transfer without a cost", async () => {
    const run = await runLots(twoBuys + sell("2024-03-10", "-5 ACME"));
    const [disposal] = run.disposals;
    expect(disposal?.proceeds).toBeUndefined();
    expect(shown(disposal?.basis)).toBe(usd(100));
    expect(disposal?.gain).toBeUndefined();
  });

  it("leaves basis and gain unknown when the lot was acquired without a cost", async () => {
    const run = await runLots(
      `${broker}2024-01-10 Move\n  Assets:Broker  5 ACME\n  Assets:Other\n\n` +
        sell("2024-03-10", "-5 ACME @ USD 40.00"),
    );
    const [disposal] = run.disposals;
    expect(shown(disposal?.proceeds)).toBe(usd(200));
    expect(disposal?.basis).toBeUndefined();
    expect(disposal?.gain).toBeUndefined();
  });

  it("leaves the gain unknown when proceeds and basis are in different commodities", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  5 ACME @ USD 20.00\n  Assets:Cash\n\n" +
        sell("2024-03-10", "-5 ACME @ EUR 40.00"),
    );
    expect(run.disposals[0]?.gain).toBeUndefined();
  });

  it("ignores a posting whose amount is elided", async () => {
    const run = await runLots(
      "2024-01-10 Buy\n  Assets:Broker  5 ACME @ USD 20.00\n  Assets:Cash  USD -100.00\n\n" +
        "2024-01-11 Elided\n  Assets:Cash  USD 10.00\n  Assets:Broker\n",
    );
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 5"]);
  });
});

describe("booking tag", () => {
  it("is inherited by sub-accounts, the nearest declaration winning", async () => {
    const run = await runLots(
      [
        "account Assets:Broker  ; booking: lifo",
        "account Assets:Broker:Strict  ; booking: strict",
        "account Assets:Broker:Plain",
        "",
        "2024-01-10 Buy",
        "  Assets:Broker:Plain  5 ACME @ USD 10.00",
        "  Assets:Broker:Strict  5 ACME @ USD 10.00",
        "  Assets:Cash",
        "",
        "2024-02-10 Buy",
        "  Assets:Broker:Plain  5 ACME @ USD 20.00",
        "  Assets:Broker:Strict  5 ACME @ USD 20.00",
        "  Assets:Cash",
        "",
        "2024-03-10 Sell",
        "  Assets:Broker:Plain  -1 ACME @ USD 30.00",
        "  Assets:Broker:Strict  -1 ACME @ USD 30.00",
        "  Assets:Cash",
        "",
      ].join("\n"),
    );
    expect(run.disposals.map((disposal) => shown(disposal.gain))).toEqual(["USD 10/1", "USD 20/1"]);
    expect(run.rules).toEqual(["lots/ambiguous-sale"]);
  });

  it("tracks an account that has the tag even when no posting carries a cost", async () => {
    const run = await runLots(
      `${taggedBroker("fifo")}2024-01-10 Move\n  Assets:Broker  4 ACME\n  Assets:Other\n`,
    );
    expect(run.openLots.map(lotLine)).toEqual(["2024-1-10 4"]);
  });

  it("rejects an unknown value at the directive and applies the parent's method", async () => {
    const run = await runLots(
      [
        "account Assets  ; booking: lifo",
        "account Assets:Broker  ; booking: average",
        "",
        twoBuys.replaceAll("Assets:Broker", "Assets:Broker"),
        sell("2024-03-10", "-5 ACME @ USD 40.00"),
      ].join("\n"),
    );
    expect(run.rules).toEqual(["lots/unknown-booking"]);
    expect(run.result.diagnostics[0]?.severity).toBe("error");
    expect(run.result.diagnostics[0]?.message).toContain("average");
    expect(run.result.diagnostics[0]?.message).toContain("fifo, lifo or strict");
    // Assets:Cash inherits lifo from Assets too, so only the broker's disposals are about ACME.
    const brokerDisposals = run.disposals.filter(
      (disposal) => disposal.lot.account === "Assets:Broker",
    );
    expect(brokerDisposals.map(disposalLine)).toEqual(["-5 from 2024-2-10 gain USD 50/1"]);
  });

  it("falls back to fifo when no parent declares a method", async () => {
    const run = await runLots(
      taggedBroker("average") + twoBuys + sell("2024-03-10", "-5 ACME @ USD 40.00"),
    );
    expect(run.rules).toEqual(["lots/unknown-booking"]);
    expect(run.disposals.map(disposalLine)).toEqual(["-5 from 2024-1-10 gain USD 100/1"]);
  });
});

describe("acquisitions", () => {
  it("includes closed lots and the excess lot a purchase opens after covering a short", async () => {
    const run = await runLots(
      [
        broker,
        sell("2024-01-10", "-5 ACME @ USD 20.00"),
        "2024-02-10 Buy\n  Assets:Broker  8 ACME @ USD 10.00\n  Assets:Cash\n\n",
        sell("2024-03-10", "-3 ACME @ USD 15.00"),
      ].join("\n"),
    );
    const acquisitions = run.result.use(lotsKey).acquisitions();
    expect(acquisitions.map(lotLine)).toEqual(["2024-1-10 -5", "2024-2-10 3"]);
    expect(run.openLots).toEqual([]);
  });
});
