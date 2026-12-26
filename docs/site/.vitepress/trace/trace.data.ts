/*
 * VitePress runs this loader at build time and hands the page what it returns. It imports the
 * workspace packages as their built files, so `pnpm docs:build` and `pnpm docs:dev` build them
 * first.
 */
import { readFile } from "node:fs/promises";
import { buildTraceData } from "./trace-data.ts";
import type { TraceData } from "./trace-types.ts";

const journal = new URL("home.journal", import.meta.url);

/** The orchestrator's clock, fixed after the journal's last price, so the reports never change with the day. */
export const clockDate = "2024-03-01";
const pluginsPage = new URL("../../plugins/index.md", import.meta.url);
const herePage = new URL("plugins-here.md", import.meta.url);

export default {
  watch: ["./home.journal", "./plugins-here.md", "../../plugins/index.md"],
  async load(): Promise<TraceData> {
    return buildTraceData({
      file: "home.journal",
      source: await readFile(journal, "utf8"),
      pluginsPage: await readFile(pluginsPage, "utf8"),
      herePage: await readFile(herePage, "utf8"),
      now: clockDate,
    });
  },
};

// VitePress replaces this module's exports with the data `load` returned.
export declare const data: TraceData;
