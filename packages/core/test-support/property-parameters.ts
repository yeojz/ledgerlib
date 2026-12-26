export type PropertyParameters = {
  readonly seed: number;
  readonly numRuns: number;
};

/**
 * A fixed seed keeps every run of the gate the same; fast-check prints the seed
 * and path of a failing run, which replay its shrunk counterexample.
 */
export const propertySeed = 20_261_028;
const defaultRuns = 500;

/** Reads the run count from `LEDGERLIB_PROPERTY_RUNS`, so a local sweep can go deeper than the gate. */
export function propertyParameters(
  environment: Readonly<Record<string, string | undefined>>,
): PropertyParameters {
  const runs = environment["LEDGERLIB_PROPERTY_RUNS"];
  if (runs === undefined) {
    return { seed: propertySeed, numRuns: defaultRuns };
  }
  // Number() alone would take 1e3, 0x10 and padded text, which no one means as a run count.
  if (!/^[1-9]\d*$/.test(runs)) {
    throw new Error(`LEDGERLIB_PROPERTY_RUNS must be a positive whole number, got ${runs}`);
  }
  return { seed: propertySeed, numRuns: Number(runs) };
}
