import { describe, expect, it } from "vitest";
import type { SnapshotRun } from "./snapshot.ts";
import { buildUseCaseData } from "./use-case-data.ts";

const fence = "```";
const source = [
  "---",
  "title: A shop",
  "summary: Sales and stock, with `fifo`.",
  "covered: Partly",
  "---",
  "",
  "## The journal",
  "",
  "### shop.journal",
  "",
  "Every sale is a transaction <b>here</b>.",
  "",
  `${fence}ledgerlib-journal shop.journal`,
  fence,
  "",
  "## Questions",
  "",
  "### Sales",
  "",
  "What sold? Look at `Income`.",
  "",
  `${fence}ledgerlib-run sales`,
  "ledgerlib balance shop.journal ^Income",
  fence,
  "",
  "## Troubleshooting",
  "",
  "### A typo after `=`",
  "",
  "What does a typo do?",
  "",
  `${fence}ledgerlib-run typo exits-2 first-line`,
  "ledgerlib balance typo.journal Food @Rail",
  fence,
  "",
  "## What this journal cannot answer",
  "",
  "- Stock by `location`.",
  "",
  "## Differences from ledger",
  "",
  "| Case | ledger | ledgerlib |",
  "| --- | --- | --- |",
  "| [Dates](../reference/compatibility.md#dates) | Reads `24/1/1` | Refuses it |",
  "",
].join("\n");

const runs: readonly SnapshotRun[] = [
  {
    id: "sales",
    command: "ledgerlib balance shop.journal ^Income",
    status: 0,
    stdout: ["  {{ x }} <i>", "  -10 USD  Income", ""],
    stderr: [],
    lines: [{ file: "shop.journal", from: 1, to: 3 }],
    rows: [
      { output: { from: 1, to: 1 }, lines: [{ file: "shop.journal", from: 1, to: 3 }] },
      {
        output: { from: 2, to: 2 },
        lines: [{ file: "shop.journal", from: 1, to: 3 }],
        fallback: "no posting to Income counts toward this row",
      },
    ],
    decoration: [],
  },
  {
    id: "typo",
    command: "ledgerlib balance typo.journal Food @Rail",
    status: 2,
    stdout: [],
    stderr: ["The message.", "", "Usage: ledgerlib", ""],
    lines: [],
    rows: [],
    decoration: [],
  },
];

const input = {
  slug: "a-shop",
  source,
  journals: {
    "shop.journal": "2024-01-01 * Sale\n    Income  -10 USD\n    Assets\n",
    "typo.journal": "x\n",
  },
  snapshot: { runs },
};

describe("buildUseCaseData", () => {
  it("joins the source, the journals and the snapshot into one use case for the explorer", () => {
    const data = buildUseCaseData(input);
    expect(data.slug).toBe("a-shop");
    expect(data.title).toBe("A shop");
    expect(data.summaryHtml).toBe("Sales and stock, with <code>fifo</code>.");
    expect(data.covered).toBe("Partly");
    expect(data.journals).toEqual([
      {
        file: "shop.journal",
        captionHtml: "Every sale is a transaction &lt;b&gt;here&lt;/b&gt;.",
        lines: ["2024-01-01 * Sale", "    Income  -10 USD", "    Assets"],
      },
      { file: "typo.journal", captionHtml: null, lines: ["x"] },
    ]);
    expect(data.questions).toEqual([
      {
        id: "sales",
        section: "Questions",
        heading: "Sales",
        headingHtml: "Sales",
        captionHtml: "What sold? Look at <code>Income</code>.",
        command: "ledgerlib balance shop.journal ^Income",
        output: ["  {{ x }} <i>", "  -10 USD  Income"],
        status: 0,
        file: "shop.journal",
        lines: [{ file: "shop.journal", from: 1, to: 3 }],
        rows: [
          {
            output: { from: 1, to: 1 },
            lines: [{ file: "shop.journal", from: 1, to: 3 }],
            fallback: null,
          },
          {
            output: { from: 2, to: 2 },
            lines: [{ file: "shop.journal", from: 1, to: 3 }],
            fallback: "no posting to Income counts toward this row",
          },
        ],
      },
      {
        id: "typo",
        section: "Troubleshooting",
        heading: "A typo after =",
        headingHtml: "A typo after <code>=</code>",
        captionHtml: "What does a typo do?",
        command: "ledgerlib balance typo.journal Food @Rail",
        output: ["The message."],
        status: 2,
        file: "typo.journal",
        lines: [],
        rows: [],
      },
    ]);
    expect(data.limitsHtml).toEqual(["Stock by <code>location</code>."]);
    expect(data.commands).toEqual(["balance"]);
    expect(data.cannotAnswerHtml).toBe("Stock by <code>location</code>.");
  });

  it("lists the journals the source introduces first, then those only a question reads", () => {
    const extra = source.replace(
      "## Questions",
      `### extra.journal\n\nThe stock count.\n\n${fence}ledgerlib-journal extra.journal\n${fence}\n\n## Questions`,
    );
    const data = buildUseCaseData({
      ...input,
      source: extra,
      journals: { ...input.journals, "extra.journal": "y\n" },
    });
    expect(data.journals.map((journal) => journal.file)).toEqual([
      "shop.journal",
      "extra.journal",
      "typo.journal",
    ]);
  });

  it("keeps the card's text free of links, since the whole card is one", () => {
    const linked = source
      .replace(
        "summary: Sales and stock, with `fifo`.",
        "summary: Sales and [stock](../features/costs.md).",
      )
      .replace(
        "- Stock by `location`.",
        "- Stock by [location](../reference/compatibility.md#dates).",
      );
    const data = buildUseCaseData({ ...input, source: linked });
    expect(data.summaryHtml).toBe("Sales and stock.");
    expect(data.cannotAnswerHtml).toBe("Stock by location.");
    expect(data.limitsHtml).toEqual([
      'Stock by <a href="/reference/compatibility#dates">location</a>.',
    ]);
  });

  it("gives a card no limit for a use case covered fully", () => {
    const fully = { ...input, source: source.replace("covered: Partly", "covered: Fully") };
    expect(buildUseCaseData(fully).cannotAnswerHtml).toBeNull();
    expect(buildUseCaseData(fully).limitsHtml).toHaveLength(1);
  });

  it("links a difference to the register's page by its path from the site root", () => {
    expect(buildUseCaseData(input).differences).toEqual([
      {
        caseHtml: '<a href="/reference/compatibility#dates">Dates</a>',
        ledgerHtml: "Reads <code>24/1/1</code>",
        ledgerlibHtml: "Refuses it",
      },
    ]);
  });

  it("refuses a snapshot that does not hold a question's run as the source writes it", () => {
    expect(() => buildUseCaseData({ ...input, snapshot: { runs: runs.slice(0, 1) } })).toThrow(
      /typo/,
    );
    const changed = { ...runs[0]!, command: "ledgerlib balance shop.journal" };
    expect(() => buildUseCaseData({ ...input, snapshot: { runs: [changed, runs[1]!] } })).toThrow(
      /use-cases:update/,
    );
    const failed = { ...runs[0]!, status: 1 };
    expect(() => buildUseCaseData({ ...input, snapshot: { runs: [failed, runs[1]!] } })).toThrow(
      /another command or status/,
    );
  });

  it("names each command once, from Questions and Troubleshooting alike", () => {
    const printed = source.replace(
      "ledgerlib balance typo.journal Food @Rail",
      "ledgerlib print typo.journal Food @Rail",
    );
    const typo = { ...runs[1]!, command: "ledgerlib print typo.journal Food @Rail" };
    const data = buildUseCaseData({
      ...input,
      source: printed,
      snapshot: { runs: [runs[0]!, typo] },
    });
    expect(data.commands).toEqual(["balance", "print"]);
  });

  it("refuses a run that names two journals, since its panel shows one", () => {
    const two = source.replace(
      "ledgerlib balance shop.journal ^Income",
      "ledgerlib balance shop.journal typo.journal ^Income",
    );
    const both = { ...runs[0]!, command: "ledgerlib balance shop.journal typo.journal ^Income" };
    expect(() =>
      buildUseCaseData({ ...input, source: two, snapshot: { runs: [both, runs[1]!] } }),
    ).toThrow(/names 2 journals/);
  });

  it("refuses a question whose journal the folder does not hold", () => {
    expect(() => buildUseCaseData({ ...input, journals: { "shop.journal": "x\n" } })).toThrow(
      /typo\.journal/,
    );
  });
});
