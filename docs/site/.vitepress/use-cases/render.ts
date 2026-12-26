/*
 * A markdown-it plugin that shows a use-case page's run blocks and journal blocks. It wraps the
 * fence rule last, so it sees each of its blocks before VitePress's own fence rules and Shiki, and
 * hands VitePress a plain `sh` and `text` block in their place, which VitePress escapes and marks
 * v-pre as it does every code block. Outputs come from the committed snapshot, read synchronously,
 * so building the site runs no tool.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MarkdownRenderer } from "vitepress";
import { journalLanguage, readUseCaseBlocks, runLanguage, type RunBlock } from "./blocks.ts";
import { readSnapshot, shownText, type SnapshotRun } from "./snapshot.ts";

type FenceRule = NonNullable<MarkdownRenderer["renderer"]["rules"]["fence"]>;
type FenceToken = Parameters<FenceRule>[0][number];

function runOf(folder: string, block: RunBlock): SnapshotRun {
  const run = readSnapshot(folder).runs.find((candidate) => candidate.id === block.id);
  if (run === undefined) {
    throw new Error(
      `${folder}: the snapshot holds no run "${block.id}"; run pnpm use-cases:update.`,
    );
  }
  if (run.command !== block.command || run.status !== block.status) {
    throw new Error(
      `${folder}: the snapshot's run "${block.id}" is of another command or status; run pnpm use-cases:update.`,
    );
  }
  return run;
}

/** A copy of a fence token as a plain block of another language, holding other text. */
function plainToken(token: FenceToken, info: string, content: string): FenceToken {
  return Object.assign(Object.create(Object.getPrototypeOf(token) as object) as FenceToken, token, {
    info,
    content: `${content}\n`,
  });
}

/** Shows each run block as its command and its snapshot output, and each journal block as its file. */
export function useCaseBlocks(md: MarkdownRenderer): void {
  const fence: FenceRule = md.renderer.rules.fence ?? (() => "");
  md.renderer.rules.fence = (tokens, index, options, env: { readonly path?: string }, self) => {
    const token = tokens[index];
    const language = token?.info.trim().split(/\s+/)[0];
    if (token === undefined || (language !== runLanguage && language !== journalLanguage)) {
      return fence(tokens, index, options, env, self);
    }
    if (env.path === undefined) {
      throw new Error(`A ${language} block needs the page's path to find its use case.`);
    }
    const folder = env.path.replace(/\.md$/, "");
    const source = `${"```"}${token.info}\n${token.content}${"```"}\n`;
    const { runs, journals } = readUseCaseBlocks(source);
    const shown = (info: string, content: string): string =>
      fence([plainToken(token, info, content)], 0, options, env, self);
    const journal = journals[0];
    if (journal !== undefined) {
      return shown("text", readFileSync(join(folder, journal.file), "utf8").replace(/\n+$/, ""));
    }
    const block = runs[0] as RunBlock;
    return (
      shown("sh", block.command) + shown("text", shownText(runOf(folder, block), block.firstLine))
    );
  };
}
