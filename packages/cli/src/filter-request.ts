import type { ReportFilterRequest, ReportInterval } from "@ledgerlib/orchestrator";
import { splitFilterArgs } from "@ledgerlib/plugins/internal";

export type SplitFilters = {
  readonly filters: ReportFilterRequest;
  /** Everything else, with the `--` that ends the options kept in place. */
  readonly others: readonly string[];
  readonly asksForFilters: boolean;
};

const intervalOfFlag: ReadonlyMap<string, ReportInterval> = new Map([
  ["-D", "daily"],
  ["--daily", "daily"],
  ["-W", "weekly"],
  ["--weekly", "weekly"],
  ["-M", "monthly"],
  ["--monthly", "monthly"],
  ["--quarterly", "quarterly"],
  ["-Y", "yearly"],
  ["--yearly", "yearly"],
]);

type TextField = "begin" | "end" | "period" | "sort";

const fieldOfFlag: ReadonlyMap<string, TextField | "depth"> = new Map([
  ["-b", "begin"],
  ["--begin", "begin"],
  ["-e", "end"],
  ["--end", "end"],
  ["-p", "period"],
  ["--period", "period"],
  ["-S", "sort"],
  ["--sort", "sort"],
  ["--depth", "depth"],
]);

function toFilterRequest(words: readonly string[]): ReportFilterRequest {
  const text: Partial<Record<TextField, string>> = {};
  let interval: ReportInterval | undefined;
  let depth: number | undefined;
  for (let position = 0; position < words.length; position += 1) {
    const word = words[position] ?? "";
    const field = fieldOfFlag.get(word);
    if (field === undefined) {
      interval = intervalOfFlag.get(word) ?? interval;
      continue;
    }
    position += 1;
    const value = words[position] ?? "";
    if (field === "depth") {
      depth = Number(value);
    } else {
      text[field] = value;
    }
  }
  return {
    ...text,
    ...(interval === undefined ? {} : { interval }),
    ...(depth === undefined ? {} : { depth }),
  };
}

/** Throws `ReportArgsError` for a flag that is malformed or given twice, as the report would. Only what comes before `--` can be a flag. */
export function splitFilters(argv: readonly string[]): SplitFilters {
  const { filterArgs, rest } = splitFilterArgs(argv);
  return {
    filters: toFilterRequest(filterArgs),
    others: rest,
    asksForFilters: filterArgs.length > 0,
  };
}
