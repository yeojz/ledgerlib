import type { Plugin } from "@ledgerlib/core";
import type { LoadedConfig } from "../types.js";
import {
  accountsPlugin,
  balancePlugin,
  balancingPlugin,
  budgetPlugin,
  commoditiesPlugin,
  formatPlugin,
  instrumentsPlugin,
  journalReferencesPlugin,
  lotsPlugin,
  pricesPlugin,
  printPlugin,
  registerPlugin,
  tagsPlugin,
  uuidPlugin,
} from "@ledgerlib/plugins";

/** The plugins the orchestrator offers, keyed by the name each declares, in the order it composes them by default. */
export const builtinPlugins: ReadonlyMap<string, Plugin> = new Map(
  [
    commoditiesPlugin,
    accountsPlugin,
    balancingPlugin,
    budgetPlugin,
    journalReferencesPlugin,
    tagsPlugin,
    pricesPlugin,
    uuidPlugin,
    balancePlugin,
    registerPlugin,
    lotsPlugin,
    instrumentsPlugin,
    formatPlugin,
    printPlugin,
  ].map((plugin) => [plugin.name, plugin]),
);

/** What a surface runs when it reads no config file. */
export const builtinConfig: LoadedConfig = {
  source: { kind: "built-in" },
  config: { plugins: [...builtinPlugins.values()] },
};
