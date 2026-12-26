// `include` owns the diagnostics the orchestrator raises about include lines.
export const reservedNames: readonly string[] = ["core", "syntax", "include"];
// A slash in a name would let two plugin and rule pairs spell the same code.
export const kebabCase = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
