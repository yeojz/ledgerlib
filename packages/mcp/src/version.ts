// The version every ledgerlib package shares and the commit this tool was built from. The bundler
// writes both into the bundle as literals; a run of the sources, as the tests make, has neither,
// and says so.
declare const LEDGERLIB_BUILD_VERSION: string | undefined;
declare const LEDGERLIB_BUILD_COMMIT: string | undefined;

/** The version this tool was built as, or "source" when it runs from its TypeScript sources. */
export const version =
  typeof LEDGERLIB_BUILD_VERSION === "string" ? LEDGERLIB_BUILD_VERSION : "source";

/** The commit this tool was built from, "unknown" outside a checkout, or "source". */
const commit = typeof LEDGERLIB_BUILD_COMMIT === "string" ? LEDGERLIB_BUILD_COMMIT : "source";

/** What --version prints: the version, then the build, the version and the commit. */
export const versionText = `${version}\nbuild ${version}+${commit}\n`;
