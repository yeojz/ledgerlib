/**
 * The code of the error a copy of the core throws when it is handed a plugin, key, table or view
 * another copy made. Its message names both copies' versions and says what to do, so it
 * is reported in the core's words, as a config issue: two copies are an install's mistake.
 */
const secondCopyCode = "core/second-copy";

/** The message of a refusal by the core of another copy's plugin, key, table or view, or undefined. */
export function copiesRefusalOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const code: unknown = Reflect.get(error, "code");
  const message: unknown = Reflect.get(error, "message");
  return code === secondCopyCode && typeof message === "string" ? message : undefined;
}
