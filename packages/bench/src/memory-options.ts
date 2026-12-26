import type { MemoryWorkloadName } from "./memory-workloads.js";

export type MemoryStage = "baseline" | "parse" | "host" | "rows" | "register";
export type MemoryMode = "retained" | "peak" | "profile" | "snapshot";

export type MemoryOptions = {
  readonly sizes: readonly number[];
  readonly workload: MemoryWorkloadName;
  readonly commodities: number;
  readonly pattern: string | undefined;
  readonly stages: readonly MemoryStage[];
  readonly mode: MemoryMode;
  readonly samples: number;
  readonly timeoutMs: number;
};

const validStages: readonly MemoryStage[] = ["baseline", "parse", "host", "rows", "register"];
const validModes: readonly MemoryMode[] = ["retained", "peak", "profile", "snapshot"];
const workloadNames: readonly MemoryWorkloadName[] = ["mixed", "simple", "commodities"];
const defaults: MemoryOptions = {
  sizes: [1000, 10000],
  workload: "mixed",
  commodities: 100,
  pattern: undefined,
  stages: ["baseline", "parse", "host", "rows", "register"],
  mode: "retained",
  samples: 3,
  timeoutMs: 120000,
};

function positiveInteger(value: string, option: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(option + " must be a positive integer.");
  }
  return parsed;
}

function list<T extends string>(
  value: string,
  allowed: readonly T[],
  option: string,
): readonly T[] {
  const entries = value.split(",");
  if (entries.length === 0 || entries.some((entry) => !allowed.includes(entry as T))) {
    throw new Error(option + " must contain values from: " + allowed.join(", ") + ".");
  }
  return [...new Set(entries as T[])];
}

export function parseMemoryOptions(args: readonly string[]): MemoryOptions {
  const options = { ...defaults };
  const seen = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    if (option === "--help" || option === "-h") {
      throw new Error("help");
    }
    if (option === undefined || !option.startsWith("--")) {
      throw new Error("Unexpected argument " + JSON.stringify(option) + ".");
    }
    if (seen.has(option)) {
      throw new Error(option + " may be supplied only once.");
    }
    seen.add(option);
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(option + " requires a value.");
    }
    index += 1;
    switch (option) {
      case "--sizes": {
        const sizes = value.split(",").map((size) => positiveInteger(size, option));
        if (new Set(sizes).size !== sizes.length) {
          throw new Error("--sizes cannot contain duplicate transaction counts.");
        }
        options.sizes = sizes;
        break;
      }
      case "--workload":
        if (!workloadNames.includes(value as MemoryWorkloadName)) {
          throw new Error("--workload must be one of: " + workloadNames.join(", ") + ".");
        }
        options.workload = value as MemoryWorkloadName;
        break;
      case "--commodities":
        options.commodities = positiveInteger(value, option);
        break;
      case "--pattern":
        options.pattern = value;
        break;
      case "--stages":
        options.stages = list(value, validStages, option);
        break;
      case "--mode":
        if (!validModes.includes(value as MemoryMode)) {
          throw new Error("--mode must be one of: " + validModes.join(", ") + ".");
        }
        options.mode = value as MemoryMode;
        break;
      case "--samples":
        options.samples = positiveInteger(value, option);
        break;
      case "--timeout-ms":
        options.timeoutMs = positiveInteger(value, option);
        break;
      default:
        throw new Error("Unknown option " + option + ".");
    }
  }
  if (options.sizes.length === 0 || options.stages.length === 0) {
    throw new Error("--sizes and --stages must each contain at least one value.");
  }
  if (
    options.mode === "profile" &&
    options.stages.some((stage) => !["parse", "rows", "register"].includes(stage))
  ) {
    throw new Error("--mode profile supports only parse, rows and register stages.");
  }
  if (options.mode === "snapshot" && options.stages.length !== 1) {
    throw new Error("--mode snapshot requires exactly one stage.");
  }
  return options;
}
