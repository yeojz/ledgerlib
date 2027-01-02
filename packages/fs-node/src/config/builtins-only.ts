// Set to true when ledgerlib is compiled into an executable that cannot load code from the disk, so
// an import line is refused for what it is instead of failing as a missing package. The published
// packages leave it undefined, and so import plugins.
declare const LEDGERLIB_BUILD_BUILTINS_ONLY: boolean | string | undefined;

/**
 * Whether this build runs only the built-in plugins. A bundler may write the constant as the
 * literal `true` or as the string "true", the form the other build constants take.
 */
export const builtinsOnly =
  typeof LEDGERLIB_BUILD_BUILTINS_ONLY !== "undefined" &&
  String(LEDGERLIB_BUILD_BUILTINS_ONLY) === "true";
