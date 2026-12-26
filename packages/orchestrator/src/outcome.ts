import type { RequestIssue } from "./issues.js";

/** A step that either yields a value or stops with a failure. */
export type Outcome<Value, Failure> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly failure: Failure };

export function succeeded<Value>(value: Value): Outcome<Value, never> {
  return { ok: true, value };
}

export function failed<Failure>(failure: Failure): Outcome<never, Failure> {
  return { ok: false, failure };
}

/** A step that stops the request with issues. */
export type Attempt<Value> = Outcome<Value, readonly RequestIssue[]>;
