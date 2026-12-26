import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requestIssue, requestIssueCodes } from "./issues.js";

/**
 * Every code's provisional HTTP status, pinned here so that adding a code or changing a status is
 * a change to this test as well as to the map.
 */
const pinnedStatuses = {
  "config/invalid": { status: 500 },
  "config/guarded-rule": { status: 500 },
  "config/missing-plugin": { status: 500 },
  "journal/missing": { status: 404 },
  "journal/address-refused": { status: 400 },
  "journal/unreadable": { status: 500 },
  "journal/moved": { status: 409, ifMatchStatus: 412 },
  "journal/unwritable": { status: 409 },
  "journal/has-errors": { status: 422 },
  "journal/entry-not-read": { status: 422 },
  "journal/shared-uuid": { status: 409 },
  "journal/declared-differently": { status: 409 },
  "store/failed": { status: 500 },
  "store/write-outcome-unknown": { status: 500 },
  "request/invalid": { status: 400 },
  "request/unknown-uuid": { status: 404 },
  "request/uuid-taken": { status: 409 },
  "request/not-a-part": { status: 422 },
  "request/part-required": { status: 422 },
  "request/part-after-use": { status: 422 },
  "request/answer-too-long": { status: 422 },
  "server/timeout": { status: 504 },
  "server/cancelled": { status: null },
  "server/lost": { status: 503 },
  "server/write-outcome-unknown": { status: 500 },
  "server/failed": { status: 500 },
};

/** The codes in the Codes column of the table under a page's `## Request issues` heading. */
function pageCodes(text: string): readonly string[] {
  const section = text.split(/^## /mu).find((part) => part.startsWith("Request issues\n")) ?? "";
  const rows = section.split("\n").filter((line) => line.startsWith("|"));
  const header = (rows[0] ?? "").split("|").map((cell) => cell.trim());
  const column = header.indexOf("Codes");
  return rows
    .slice(2)
    .flatMap((row) => [...(row.split("|")[column] ?? "").matchAll(/`([^`]+)`/gu)])
    .map(([, code = ""]) => code);
}

/** The codes one list has and the other lacks, each way. */
function codesApart(
  page: readonly string[],
  table: readonly string[],
): { readonly onlyOnPage: readonly string[]; readonly onlyInTable: readonly string[] } {
  return {
    onlyOnPage: page.filter((code) => !table.includes(code)).toSorted(),
    onlyInTable: table.filter((code) => !page.includes(code)).toSorted(),
  };
}

const issuesPage = join(import.meta.dirname, "../../../docs/site/commands/mcp-server/reading.md");

describe("the request issue codes a version promises", () => {
  it("are the page's list of codes and requestIssueCodes' keys, each in the other", () => {
    const listed = pageCodes(readFileSync(issuesPage, "utf8"));
    expect(listed.length).toBeGreaterThan(0);
    expect(codesApart(listed, Object.keys(requestIssueCodes))).toEqual({
      onlyOnPage: [],
      onlyInTable: [],
    });
  });

  it("reads only the Codes column of the table under the Request issues heading", () => {
    const page = [
      "## Tools",
      "",
      "| Tool | Codes |",
      "| ---- | ----- |",
      "| `balance` | `config/elsewhere` |",
      "",
      "## Request issues",
      "",
      "| Kind | Who acts | Codes |",
      "| ---- | -------- | ----- |",
      "| `config` | `whoever` | `config/invalid`, `config/guarded-rule` |",
      "| `store` | the disk | `store/failed` |",
      "",
      "## Resources",
    ].join("\n");
    expect(pageCodes(page)).toEqual(["config/invalid", "config/guarded-rule", "store/failed"]);
  });

  it("are apart when the page lists a code the table lacks", () => {
    expect(codesApart(["store/failed", "store/gone"], ["store/failed"])).toEqual({
      onlyOnPage: ["store/gone"],
      onlyInTable: [],
    });
  });

  it("are apart when the table has a code the page does not list", () => {
    expect(codesApart(["store/failed"], ["store/failed", "store/gone"])).toEqual({
      onlyOnPage: [],
      onlyInTable: ["store/gone"],
    });
  });
});

describe("requestIssueCodes", () => {
  it("gives every code its pinned provisional HTTP status, code for code", () => {
    expect(requestIssueCodes).toEqual(pinnedStatuses);
  });

  it("builds a request issue whose kind is its code's prefix", () => {
    expect(requestIssue({ code: "store/failed", subject: "a.journal", message: "Gone." })).toEqual({
      on: "request",
      kind: "store",
      code: "store/failed",
      subject: "a.journal",
      message: "Gone.",
    });
  });
});
