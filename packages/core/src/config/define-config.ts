import type { Config } from "../plugin/types.js";

// Identity: exists so config files get type checking and completion.
export function defineConfig(config: Config): Config {
  return config;
}
