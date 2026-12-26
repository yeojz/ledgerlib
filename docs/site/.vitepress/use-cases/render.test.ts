import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMarkdownRenderer, type MarkdownRenderer } from "vitepress";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useCaseBlocks } from "./render.ts";
import { formatSnapshot } from "./snapshot.ts";

const fence = "```";
const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-render-"));
const page = join(scratch, "case.md");
let md: MarkdownRenderer;

beforeAll(async () => {
  mkdirSync(join(scratch, "case"));
  writeFileSync(
    join(scratch, "case", "a.journal"),
    "2024-01-01 * {{ shop }} <b>\n    A  1 USD\n    B\n",
  );
  writeFileSync(
    join(scratch, "case", "runs.snapshot.json"),
    formatSnapshot([
      {
        id: "plain",
        command: "ledgerlib print a.journal",
        status: 0,
        stdout: ["2024-01-01 * {{ shop }} <b>", "    A  1 USD", "    B", ""],
        stderr: [],
        lines: [{ file: "a.journal", from: 1, to: 3 }],
      },
      {
        id: "refused",
        command: "ledgerlib balance a.journal @x y",
        status: 2,
        stdout: [],
        stderr: ["The message.", "", "Usage: ledgerlib <command>", ""],
        lines: [],
      },
    ]),
  );
  md = await createMarkdownRenderer(scratch, { config: useCaseBlocks });
});

afterAll(() => {
  rmSync(scratch, { recursive: true });
});

const render = (source: string): string =>
  md.render(source, { path: page, relativePath: "case.md" });
/** What a reader sees: the HTML without its tags, Shiki's spans included. */
const textOf = (html: string): string => html.replace(/<[^>]*>/g, "");

describe("useCaseBlocks", () => {
  it("shows the command as written and its output from the snapshot, escaped and left alone by Vue", () => {
    const html = render(`${fence}ledgerlib-run plain\nledgerlib print a.journal\n${fence}\n`);
    expect(textOf(html)).toContain("ledgerlib print a.journal");
    expect(textOf(html)).toContain("{{ shop }}");
    expect(html).toContain("&#x3C;b>");
    expect(html).not.toContain("<b>");
    expect(html.match(/<pre[^>]* v-pre/g)).toHaveLength(2);
  });

  it("shows only the first line of a failing run when asked, and the whole of it otherwise", () => {
    const first = render(
      `${fence}ledgerlib-run refused exits-2 first-line\nledgerlib balance a.journal @x y\n${fence}\n`,
    );
    expect(textOf(first)).toContain("The message.");
    expect(textOf(first)).not.toContain("Usage:");
    const whole = render(
      `${fence}ledgerlib-run refused exits-2\nledgerlib balance a.journal @x y\n${fence}\n`,
    );
    expect(textOf(whole)).toContain("Usage:");
  });

  it("shows a journal block as the file holds it", () => {
    const html = render(`${fence}ledgerlib-journal a.journal\n${fence}\n`);
    expect(textOf(html)).toContain("{{ shop }}");
    expect(html).toContain("&#x3C;b>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("v-pre");
  });

  it("refuses a block the snapshot does not hold, or whose command or status the snapshot does not match", () => {
    expect(() =>
      render(`${fence}ledgerlib-run missing\nledgerlib print a.journal\n${fence}\n`),
    ).toThrow(/missing/);
    expect(() =>
      render(`${fence}ledgerlib-run plain\nledgerlib print -b 2024 a.journal\n${fence}\n`),
    ).toThrow(/plain/);
    expect(() =>
      render(`${fence}ledgerlib-run refused\nledgerlib balance a.journal @x y\n${fence}\n`),
    ).toThrow(/refused/);
  });

  it("leaves every other fence to VitePress", () => {
    const html = render(`${fence}text {1}\nplain\n${fence}\n`);
    expect(html).toContain("plain");
    expect(html).toContain("highlighted");
  });
});
