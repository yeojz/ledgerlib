// Bundles one package's TypeScript sources into its dist folder, one file per entry point and the
// chunks they share; tsc writes the declarations beside them. Run from a package's folder, after
// `tsc -p tsconfig.build.json --emitDeclarationOnly`:
//
//   node ../../scripts/bundle-package.ts
//
// Every import of another package, ledgerlib's own included, stays an import, so a program and a
// plugin that import a package reach the one copy of it the tool uses. The core imports nothing
// outside itself, the plugins only the core, the store nothing outside itself and the orchestrator only the
// core, the plugins and the store: the build fails if a bundle of theirs imports anything else (see
// `allowedImports`).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Manifest = {
  readonly name?: unknown;
  readonly exports?: unknown;
  readonly bin?: unknown;
};

/**
 * Files a package loads that no export or bin names: the command-line tool loads the code past
 * its words' checks on demand, and the MCP server starts its worker from a file next to it.
 */
export const internalEntries: Readonly<Record<string, readonly string[]>> = {
  "@ledgerlib/cli": ["main"],
  "@ledgerlib/mcp": ["orchestrator-thread"],
};

const sourceCondition = "@ledgerlib/source";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The name a source file `./src/<name>.ts` is built as, `./dist/<name>.js`. */
function builtPathOf(source: string): string {
  return source.replace(/^\.\/src\//u, "./dist/").replace(/\.ts$/u, ".js");
}

function entryNameOf(built: string): string {
  return built.replace(/^\.\/dist\//u, "").replace(/\.js$/u, "");
}

/**
 * Each entry point of a package's bundle, by the name of its built file, with its source file:
 * every export's source file, every bin, and the package's internal entries.
 */
export function entriesOf(manifest: unknown): Record<string, string> {
  const { name, exports, bin } = (isRecord(manifest) ? manifest : {}) as Manifest;
  const packageName = typeof name === "string" ? name : "the package";
  const entries: Record<string, string> = {};
  for (const [subpath, conditions] of Object.entries(isRecord(exports) ? exports : {})) {
    const source = isRecord(conditions) ? conditions[sourceCondition] : undefined;
    const built = isRecord(conditions) ? conditions["default"] : undefined;
    if (typeof source !== "string") {
      throw new Error(
        `The export "${subpath}" of ${packageName} names no "${sourceCondition}" file to build.`,
      );
    }
    if (built !== builtPathOf(source)) {
      throw new Error(
        `The export "${subpath}" of ${packageName} builds ${source}, so its default is ${builtPathOf(source)}, not ${String(built)}.`,
      );
    }
    entries[entryNameOf(built)] = source.replace(/^\.\//u, "");
  }
  for (const [command, built] of Object.entries(isRecord(bin) ? bin : {})) {
    if (typeof built !== "string" || !/^\.\/dist\/[\w-]+\.js$/u.test(built)) {
      throw new Error(
        `The bin "${command}" of ${packageName} is ${String(built)}, not a file of ./dist.`,
      );
    }
    entries[entryNameOf(built)] = `src/${entryNameOf(built)}.ts`;
  }
  for (const internal of internalEntries[packageName] ?? []) {
    entries[internal] = `src/${internal}.ts`;
  }
  return entries;
}

/**
 * The constants every bundle is built with, as the source text that replaces each: the version all
 * the packages share and the commit they are built from. A source file reads one only by testing
 * `typeof` first, since a run of the sources, as the tests make, has neither.
 */
export function buildConstants(version: string, commit: string): Record<string, string> {
  return {
    LEDGERLIB_BUILD_VERSION: JSON.stringify(version),
    LEDGERLIB_BUILD_COMMIT: JSON.stringify(commit),
  };
}

/**
 * The commit the package is built from, or "unknown" outside a git checkout, as a build from a
 * source tarball is, so the build identity `<version>+<commit>` is always a valid build.
 */
export function commitOf(folder: string): string {
  // git's own variables, set while a hook runs, would name the repository the hook runs in
  // whatever the folder, so the folder alone decides.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: folder,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "unknown";
  }
}

/** What a bundle's chunk imports, as rolldown reports it. */
export type ChunkImports = {
  readonly fileName: string;
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
};

/**
 * What each package that runs on any JavaScript host may import besides its own files: the core
 * nothing, the plugins the core, the store nothing, the orchestrator the core, the plugins, their
 * internal entry, the store's root, never its contract, which only a store's tests run, and semver. Every other package runs on
 * Node.js and may import what it depends on.
 */
export const allowedImports: Readonly<Record<string, readonly string[]>> = {
  "@ledgerlib/core": [],
  "@ledgerlib/plugins": ["@ledgerlib/core", "@ledgerlib/core/columns"],
  "@ledgerlib/orchestrator": [
    "@ledgerlib/core",
    "@ledgerlib/core/columns",
    "@ledgerlib/plugins",
    "@ledgerlib/plugins/internal",
    "@ledgerlib/store",
    "semver",
  ],
  "@ledgerlib/store": [],
};

function ruleOf(allowed: readonly string[]): string {
  if (allowed.length === 0) {
    return "it imports nothing outside itself.";
  }
  const last = allowed.at(-1) ?? "";
  const rest = allowed.slice(0, -1);
  return `it may import only ${rest.length === 0 ? last : `${rest.join(", ")} and ${last}`}.`;
}

/**
 * Why a package's bundle may not be shipped: an import, in any of its chunks, of anything the
 * package may not import, for the core, the plugins, the store and the orchestrator.
 */
export function importIssues(packageName: string, chunks: readonly ChunkImports[]): string[] {
  const allowed = allowedImports[packageName];
  if (allowed === undefined) {
    return [];
  }
  const own = new Set(chunks.map((chunk) => chunk.fileName));
  return chunks.flatMap((chunk) =>
    [...chunk.imports, ...chunk.dynamicImports]
      .filter((specifier) => !own.has(specifier) && !allowed.includes(specifier))
      .map(
        (specifier) =>
          `${chunk.fileName} imports ${specifier}, which ${packageName} may not: ${ruleOf(allowed)}`,
      ),
  );
}

/** Whether an import names an installed package, such as `zod` or `@ledgerlib/core/columns`. */
export function isPackageSpecifier(specifier: string): boolean {
  return /^(?:@[\w.-]+\/)?[\w][\w.-]*(?:\/.*)?$/u.test(specifier);
}

/**
 * Removes, once the new files are written, the scripts and maps this build did not write and the
 * declarations of sources that no longer exist, so a tool run during a build never finds an
 * entry point missing.
 */
function removeStale(folder: string, written: ReadonlySet<string>): void {
  const dist = join(folder, "dist");
  for (const file of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    const script = file.endsWith(".js") || file.endsWith(".js.map");
    const declaration = /\.d\.ts(?:\.map)?$/u.exec(file);
    if (script && !written.has(file)) {
      rmSync(join(dist, file));
    } else if (
      declaration &&
      !existsSync(join(folder, "src", `${file.slice(0, declaration.index)}.ts`))
    ) {
      rmSync(join(dist, file));
    }
  }
}

async function bundle(folder: string): Promise<number> {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const name = isRecord(manifest) && typeof manifest["name"] === "string" ? manifest["name"] : "";
  const version =
    isRecord(manifest) && typeof manifest["version"] === "string" ? manifest["version"] : "";
  const input = entriesOf(manifest);
  const dist = join(folder, "dist");
  if (!existsSync(dist)) {
    process.stderr.write(
      "There is no dist folder to bundle into. Run tsc -p tsconfig.build.json --emitDeclarationOnly first, as the package's build script does.\n",
    );
    return 1;
  }
  const { build } = await import("rolldown");
  const output = await build({
    input,
    cwd: folder,
    platform: "node",
    tsconfig: "tsconfig.build.json",
    transform: { define: buildConstants(version, commitOf(folder)) },
    // The sources import each other as `./file.js`, as Node.js resolves the built files.
    resolve: { extensionAlias: { ".js": [".ts", ".js"] } },
    // Only the package's own files are bundled: every other package, and every Node.js built-in,
    // is imported where it is installed.
    external: (id) => isBuiltin(id) || isPackageSpecifier(id),
    output: {
      dir: dist,
      format: "esm",
      sourcemap: true,
      entryFileNames: "[name].js",
      chunkFileNames: "chunk-[hash].js",
    },
  });
  removeStale(folder, new Set(output.output.map((item) => item.fileName)));
  const chunks = output.output.flatMap((item) => (item.type === "chunk" ? [item] : []));
  const issues = importIssues(name, chunks);
  for (const issue of issues) {
    process.stderr.write(`${issue}\n`);
  }
  return issues.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await bundle(process.cwd());
}
