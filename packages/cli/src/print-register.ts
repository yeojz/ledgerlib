import type { Response, ReadOrchestrator, RegisterRequest } from "@ledgerlib/orchestrator";
import { requestIssuesOf } from "@ledgerlib/orchestrator/internal";
import type { CliIo } from "./cli-io.js";
import {
  exitCodeOf,
  renderResponseAsJson,
  renderResponseAsText,
  renderResponseHead,
  renderLaterPageIssue,
} from "./render-response.js";
import { createJsonWriter } from "./write-json.js";

/**
 * The rows of each page the tool asks the register for. A later page of 1,000 rows took about 5 ms
 * at 1,000,000 transactions, so the whole register took as long as in pages of 10,000, the most a
 * page may hold, and a page whose running total holds a thousand commodities stays far below the
 * longest string JavaScript allows, which 10,000 such rows pass.
 */
export const registerPageRows = 1_000;

type Paged = Response & { readonly rowCount: number };

function isPaged(response: Response): response is Paged {
  return response.rowCount !== undefined;
}

/**
 * Whether the orchestrator refused the page because the register the config loads gives every row
 * and no row count, as a register that does not page does: the one refusal of a page that a request
 * without one is answered otherwise. Any other refusal is the whole register's too.
 */
function refusesPages(response: Response): boolean {
  return requestIssuesOf(response.diagnostics).some(
    ({ code, message }) =>
      code === "request/invalid" && message.includes("gave every row and no row count"),
  );
}

/** The answer as a request without a page would have it: the page's own count left out. */
function withoutRowCount(response: Response): Response {
  const { rowCount: _rowCount, ...whole } = response;
  return whole;
}

type Pages = {
  readonly first: Paged;
  readonly pageRows: number;
  /** The page from `offset` on, or the issue that page answered with. */
  readonly page: (offset: number) => Promise<Response>;
};

/** Whether standard output's reader has stopped reading, so nothing more written would reach it. */
function readerGone(io: CliIo): boolean {
  return io.stdoutStopped?.() === true;
}

async function writeTextPages({ first, pageRows, page }: Pages, io: CliIo): Promise<number> {
  const ended = renderResponseHead(first, io);
  if (ended !== undefined) {
    return ended;
  }
  io.writeStdout(first.output ?? "");
  for (let offset = pageRows; offset < first.rowCount; offset += pageRows) {
    if (readerGone(io)) {
      return exitCodeOf(first);
    }
    const next = await page(offset);
    if (!isPaged(next) || !next.ok) {
      return renderLaterPageIssue(next, io);
    }
    io.writeStdout(next.output ?? "");
  }
  return exitCodeOf(first);
}

/**
 * The whole answer's JSON, byte for byte, written as two walks over the pages, since the response
 * holds the whole text before the first row: the first writes each page's text into `output`, the
 * second each page's rows into `rows`. Every other member is the first page's, as the whole answer
 * has it, in its order.
 */
async function writeJsonPages({ first, pageRows, page }: Pages, io: CliIo): Promise<number> {
  let held: string | undefined;
  const writer = createJsonWriter((piece) => {
    if (held !== undefined) {
      io.writeStdout(held);
    }
    held = piece;
  });
  // A page after the first answers with its rows and text, or the issue that stops the walk; a
  // reader that has gone stops it too.
  const walk = async (each: (paged: Paged) => void): Promise<Response | "gone" | undefined> => {
    each(first);
    for (let offset = pageRows; offset < first.rowCount; offset += pageRows) {
      if (readerGone(io)) {
        return "gone";
      }
      const next = await page(offset);
      if (!isPaged(next) || !next.ok) {
        return next;
      }
      each(next);
    }
    return undefined;
  };
  const whole = withoutRowCount(first);
  let member = 0;
  for (const [name, value] of Object.entries(whole)) {
    if (value === undefined) {
      continue;
    }
    writer.text(`${member === 0 ? "{\n  " : ",\n  "}${JSON.stringify(name)}: `);
    member += 1;
    let stopped: Response | "gone" | undefined;
    if (name === "output") {
      writer.text('"');
      stopped = await walk((paged) => writer.stringContent(paged.output ?? ""));
      writer.text('"');
    } else if (name === "rows") {
      let index = 0;
      writer.text("[");
      stopped = await walk((paged) => {
        for (const row of paged.rows ?? []) {
          writer.text(index === 0 ? "\n    " : ",\n    ");
          writer.value(row, "    ", String(index));
          index += 1;
        }
      });
      writer.text(index === 0 ? "]" : "\n  ]");
    } else {
      writer.value(value, "  ", name);
    }
    if (stopped === "gone") {
      return exitCodeOf(whole);
    }
    if (stopped !== undefined) {
      writer.flush();
      io.writeStdout(held ?? "");
      return renderLaterPageIssue(stopped, io);
    }
  }
  writer.text(member === 0 ? "{}" : "\n}");
  writer.flush();
  io.writeStdout(`${held ?? ""}\n`);
  return exitCodeOf(whole);
}

/**
 * Prints the register a page at a time, so that no answer holds every row: a register that ran out
 * of memory, or whose text was longer than one string can be, prints with the memory of a page, and
 * its output is the whole register's, byte for byte. A register that fits one page, or whose first
 * page answers with an issue, prints as the answer to one request does. A first page refused as
 * not a request the register can page, as a config's register may be, asks for the whole register,
 * so the tool prints whatever it printed before. Once the reader has stopped reading, as `head` does, no
 * page more is asked for.
 */
export async function printRegister({
  orchestrator,
  request,
  json,
  io,
  pageRows = registerPageRows,
}: {
  orchestrator: ReadOrchestrator;
  request: RegisterRequest;
  json: boolean;
  io: CliIo;
  pageRows?: number;
}): Promise<number> {
  const page = (offset: number): Promise<Response> =>
    orchestrator.register({ ...request, offset, limit: pageRows });
  const first = await page(0);
  const render = json ? renderResponseAsJson : renderResponseAsText;
  if (!isPaged(first)) {
    return render(refusesPages(first) ? await orchestrator.register(request) : first, io);
  }
  if (!first.ok || first.rowCount <= pageRows) {
    return render(withoutRowCount(first), io);
  }
  const pages = { first, pageRows, page };
  return json ? writeJsonPages(pages, io) : writeTextPages(pages, io);
}
