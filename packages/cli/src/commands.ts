// The tool's commands in two lists, so the usage text and the messages that name them are built
// from one place. Kept apart from read-arguments.ts, which imports the usage text, so that the
// usage text can import these lists without a cycle.

/** The commands that run a report through the orchestrator; each of them answers in JSON under --json. */
export const reportCommands = [
  "balance",
  "register",
  "budget",
  "lots",
  "instruments",
  "transactions",
  "print",
] as const;

export type ReportCommand = (typeof reportCommands)[number];

/** The commands that print one file or list the plugins; none of them takes --json. */
export const textCommands = ["format", "uuid", "plugins"] as const;

/** Words joined as prose: "a", "a or b", "a, b or c", with "and" or "or" before the last. */
export function joinWords(words: readonly string[], last: "and" | "or"): string {
  if (words.length <= 1) {
    return words.join("");
  }
  return `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}
