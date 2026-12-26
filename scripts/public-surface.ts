// Lists every published entry point's exports from the built declarations, and checks that every
// type a public declaration names can be imported by whoever imports that declaration. Run after
// `pnpm build`:
//
//   node scripts/public-surface.ts          prints `entry<TAB>name<TAB>kind`, one export a line
//   node scripts/public-surface.ts --write  writes that listing to scripts/public-surface.tsv
//   node scripts/public-surface.ts --check  prints each type a consumer cannot name, each name a
//                                          package's stable and unstable entries both export, each
//                                          name moved between them since the committed listing,
//                                          and each internal entry marked stable; exit 1 if any
//
// It reads the declarations through TypeScript's checker, so a re-export, an `export type *` and
// an inline `import("...")` type are all followed as the compiler follows them. To tell a value
// exported only as a type from one exported at run time, it also imports each entry point's built
// `dist/*.js`, in a Node.js process of its own, so the build must be current.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type * as TsAst from "typescript/unstable/ast";
import type { Node } from "typescript/unstable/ast";
import type * as TsSync from "typescript/unstable/sync";
import type { Symbol as TsSymbol } from "typescript/unstable/sync";

const repositoryRoot = resolve(import.meta.dirname, "..");

/** The committed listing that `public-surface.test.ts` pins. */
export const listingPath = join(repositoryRoot, "scripts/public-surface.tsv");

export type EntryPoint = {
  /** The package directory under `packages/`. */
  readonly folder: string;
  /** The built module, without its extension. */
  readonly path: string;
  /**
   * Whether users may rely on it. An unstable entry may change in any release: the columns
   * subpath's layout, and the internal subpaths the packages share between themselves.
   */
  readonly stable: boolean;
};

/** Every published entry point, by the specifier a consumer imports. */
export const entryPoints: Readonly<Record<string, EntryPoint>> = {
  "@ledgerlib/core": { folder: "core", path: "packages/core/dist/index", stable: true },
  "@ledgerlib/core/columns": { folder: "core", path: "packages/core/dist/columns", stable: false },
  "@ledgerlib/plugins": { folder: "plugins", path: "packages/plugins/dist/index", stable: true },
  "@ledgerlib/plugins/internal": {
    folder: "plugins",
    path: "packages/plugins/dist/internal",
    stable: false,
  },
  "@ledgerlib/orchestrator": {
    folder: "orchestrator",
    path: "packages/orchestrator/dist/index",
    stable: true,
  },
  "@ledgerlib/orchestrator/internal": {
    folder: "orchestrator",
    path: "packages/orchestrator/dist/internal",
    stable: false,
  },
  "@ledgerlib/store": { folder: "store", path: "packages/store/dist/index", stable: true },
  "@ledgerlib/store/contract": {
    folder: "store",
    path: "packages/store/dist/contract",
    stable: true,
  },
  "@ledgerlib/fs-node": { folder: "fs-node", path: "packages/fs-node/dist/index", stable: true },
  "@ledgerlib/fs-node/internal": {
    folder: "fs-node",
    path: "packages/fs-node/dist/internal",
    stable: false,
  },
};

export type Export = { readonly entry: string; readonly name: string; readonly kind: string };

/** A type that a declaration reachable from `entry` names, and that `entry`'s consumers cannot import. */
export type Unnameable = {
  readonly entry: string;
  /** The exported declaration, or the unnameable type, whose signature names it. */
  readonly via: string;
  readonly type: string;
  readonly declaredIn: string;
};

/** A name one package exports from a stable entry and from an unstable entry at once. */
export type Doubled = { readonly name: string; readonly stable: string; readonly unstable: string };

export type Surface = {
  readonly exports: Export[];
  readonly unnameable: Unnameable[];
  readonly doubled: Doubled[];
};

/** A name the committed listing has on one entry of a package and the build has on another. */
export type Moved = { readonly name: string; readonly from: string; readonly to: string };

/** Where to read a surface from: the repository's own packages unless a test plants others. */
export type SurfaceSource = {
  readonly root: string;
  readonly entryPoints: Readonly<Record<string, EntryPoint>>;
};

/** The TypeScript version installed, for the message when its unstable API has changed. */
function typescriptVersion(): string {
  const manifest = join(repositoryRoot, "node_modules/typescript/package.json");
  return String(JSON.parse(readFileSync(manifest, "utf8")).version);
}

function keyOf(symbol: TsSymbol): string {
  const declaration = symbol.declarations[0];
  return declaration === undefined ? `#${symbol.id}` : `${declaration.path}:${declaration.index}`;
}

/** Thrown for a surface that cannot be read as built, whatever TypeScript's API does. */
class SurfaceError extends Error {}

// Prints, as JSON, the names each module its argument lists exports at run time.
const runtimeNamesScript = `
const names = [];
for (const url of JSON.parse(process.argv[1])) {
  names.push(Object.keys(await import(url)));
}
process.stdout.write(JSON.stringify(names));
`;

/**
 * The names each built module exports at run time. They are read in a Node.js process of its own,
 * which loads the built packages as a consumer does, one copy of each: a test run of this script
 * resolves `@ledgerlib/core` to its sources, beside the built core it imports, and the core refuses
 * a second copy of itself.
 */
function runtimeNamesOf(files: readonly string[]): readonly (readonly string[])[] {
  const urls = files.map((file) => pathToFileURL(file).href);
  try {
    const printed = execFileSync(
      process.execPath,
      ["--input-type=module", "--eval", runtimeNamesScript, JSON.stringify(urls)],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return JSON.parse(printed) as string[][];
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    throw new SurfaceError(
      `The built entry points could not be imported; run pnpm build first.\n${String(stderr ?? error)}`,
    );
  }
}

export async function readSurface(
  source: SurfaceSource = { root: repositoryRoot, entryPoints },
): Promise<Surface> {
  for (const [entry, { path }] of Object.entries(source.entryPoints)) {
    for (const extension of [".js", ".d.ts"]) {
      if (!existsSync(join(source.root, `${path}${extension}`))) {
        throw new SurfaceError(`${entry} has no ${path}${extension}; run pnpm build first`);
      }
    }
  }
  try {
    // Imported here, so a TypeScript without these entry points reaches the message below.
    const sync = await import("typescript/unstable/sync");
    const ast = await import("typescript/unstable/ast");
    return await readSurfaceWithChecker(source, sync, ast);
  } catch (error) {
    if (error instanceof SurfaceError) {
      throw error;
    }
    throw new Error(
      `scripts/public-surface.ts reads declarations through typescript/unstable/sync, written against TypeScript 7.0.2; TypeScript ${typescriptVersion()} is installed. If it is newer, its unstable API may have changed: update the script to it.`,
      { cause: error },
    );
  }
}

async function readSurfaceWithChecker(
  source: SurfaceSource,
  { API, ModifierFlags, SymbolFlags }: typeof TsSync,
  { SyntaxKind }: typeof TsAst,
): Promise<Surface> {
  const { root } = source;
  const valueKinds: readonly (readonly [number, string])[] = [
    [SymbolFlags.Class, "class"],
    [SymbolFlags.Function, "function"],
    [SymbolFlags.Enum, "enum"],
    [SymbolFlags.Variable, "const"],
  ];
  const kindOf = (flags: number, atRunTime: boolean): string => {
    const value = valueKinds.find(([flag]) => (flags & flag) !== 0)?.[1];
    if (value !== undefined) {
      return atRunTime ? value : `${value} (type only)`;
    }
    return (flags & SymbolFlags.Interface) !== 0 ? "interface" : "type";
  };
  /** The node a type reference names a symbol with, or `undefined` for any other node. */
  const namedBy = (node: Node): Node | undefined => {
    const anyNode = node as unknown as Record<string, Node | undefined>;
    switch (node.kind) {
      case SyntaxKind.TypeReference:
        return anyNode.typeName;
      case SyntaxKind.ExpressionWithTypeArguments:
        return anyNode.expression;
      case SyntaxKind.TypeQuery:
        return anyNode.exprName;
      case SyntaxKind.ImportType:
        return anyNode.qualifier;
      default:
        return undefined;
    }
  };
  const isProtected = (node: Node): boolean => {
    const flags = (node as unknown as { readonly modifierFlags?: number }).modifierFlags ?? 0;
    return (flags & ModifierFlags.Protected) !== 0;
  };
  /** The packages `folder` depends on under this root, directly or through another. */
  const dependencyFolders = (folder: string, seen = new Set<string>()): Set<string> => {
    const manifest = JSON.parse(
      readFileSync(join(root, "packages", folder, "package.json"), "utf8"),
    );
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) {
      const dependency = name.slice(name.indexOf("/") + 1);
      if (existsSync(join(root, "packages", dependency, "package.json")) && !seen.has(dependency)) {
        seen.add(dependency);
        dependencyFolders(dependency, seen);
      }
    }
    return seen;
  };

  const scratch = mkdtempSync(join(tmpdir(), "ledgerlib-surface-"));
  const files = Object.values(source.entryPoints).map(({ path }) => join(root, `${path}.d.ts`));
  const config = join(scratch, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        target: "es2024",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ["node"],
        typeRoots: [join(repositoryRoot, "node_modules/@types")],
      },
      files,
    }),
  );
  const api = new API({ cwd: root });
  try {
    const snapshot = api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProjects()[0];
    if (project === undefined) {
      throw new Error("TypeScript opened no project for the entry points");
    }
    const { checker, program } = project;
    const resolveAlias = (symbol: TsSymbol): TsSymbol =>
      (symbol.flags & SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;

    const exports: Export[] = [];
    const keysByEntry = new Map<string, Set<string>>();
    const declared: { entry: string; name: string; symbol: TsSymbol; constructible: boolean }[] =
      [];
    const builtEntries = Object.entries(source.entryPoints);
    // TypeScript gives a declaration's path in its canonical form, lower-cased in its own way on a
    // file system that does not tell case apart, such as macOS's default. The root is read in that
    // form from the first entry file, never converted here, and every entry file must then be in
    // its packages folder: were the root wrong, no declaration would count as ours and the check
    // would pass with nothing to report.
    let canonicalRoot = "";
    const runtimeNames = runtimeNamesOf(
      builtEntries.map(([, { path }]) => join(root, `${path}.js`)),
    );
    for (const [index, [entry, { path }]] of builtEntries.entries()) {
      const runtime = new Set(runtimeNames[index]);
      const file = program.getSourceFile(join(root, `${path}.d.ts`));
      const module = file === undefined ? undefined : checker.getSymbolAtLocation(file);
      if (file === undefined || module === undefined) {
        throw new SurfaceError(`TypeScript read no module from ${path}.d.ts; run pnpm build first`);
      }
      if (index === 0) {
        canonicalRoot = file.path.slice(0, -`/${path}.d.ts`.length);
      }
      if (!file.path.startsWith(`${canonicalRoot}/packages/`)) {
        throw new SurfaceError(
          `${path}.d.ts is not in the packages folder TypeScript reads, so the types it names would not be checked`,
        );
      }
      const keys = new Set<string>();
      for (const exported of checker.getExportsOfModule(module)) {
        const symbol = resolveAlias(exported);
        exports.push({
          entry,
          name: exported.name,
          kind: kindOf(symbol.flags, runtime.has(exported.name)),
        });
        keys.add(keyOf(symbol));
        const constructible =
          (symbol.flags & SymbolFlags.Class) === 0 || runtime.has(exported.name);
        declared.push({ entry, name: exported.name, symbol, constructible });
      }
      if (keys.size === 0) {
        throw new SurfaceError(`${entry} exports nothing, so its check would pass vacuously`);
      }
      keysByEntry.set(entry, keys);
    }

    // A consumer of a stable entry point can name what it exports, what its own package's stable
    // entry points export, and what its dependencies' stable entry points export: never an
    // unstable subpath unless it imports that subpath itself. A consumer of an unstable entry
    // point is a sibling package, which may import any entry of the packages it depends on.
    const nameableFrom = (entry: string): Set<string> => {
      const point = source.entryPoints[entry];
      const folder = point?.folder ?? "";
      const folders = dependencyFolders(folder).add(folder);
      const keys = new Set(keysByEntry.get(entry));
      for (const [other, otherPoint] of Object.entries(source.entryPoints)) {
        if ((otherPoint.stable || point?.stable === false) && folders.has(otherPoint.folder)) {
          for (const key of keysByEntry.get(other) ?? []) {
            keys.add(key);
          }
        }
      }
      return keys;
    };

    // Walks to a fixpoint: a type that must be exported is walked as if it were, so the types its
    // own declaration names are found in the same run.
    const unnameable: Unnameable[] = [];
    const reported = new Set<string>();
    const packagesFolder = `${canonicalRoot}/packages/`;
    const nameable = new Map<string, Set<string>>();
    // A class exported only as a type cannot be constructed or extended by a consumer, so its
    // constructor's parameters and its protected members are not walked.
    const work = declared.map(({ entry, name, symbol, constructible }) => ({
      entry,
      via: name,
      symbol,
      constructible,
    }));
    for (let next = work.shift(); next !== undefined; next = work.shift()) {
      const { entry, via, symbol, constructible } = next;
      const keys = nameable.get(entry) ?? nameableFrom(entry);
      nameable.set(entry, keys);
      const visit = (node: Node): undefined => {
        if (!constructible && (node.kind === SyntaxKind.Constructor || isProtected(node))) {
          return undefined;
        }
        const named = namedBy(node);
        if (named !== undefined) {
          // The scratch project's diagnostics are not read, so a name TypeScript cannot resolve,
          // such as an import of a package it cannot find, is refused here rather than skipped.
          const target = checker.getSymbolAtLocation(named);
          const referenced = target === undefined ? undefined : resolveAlias(target);
          if (
            referenced === undefined ||
            checker.isUnknownSymbol(referenced) ||
            referenced.declarations.length === 0
          ) {
            throw new SurfaceError(
              `${entry}: ${via} names a type TypeScript cannot resolve; check that every package it imports is built`,
            );
          }
          const where = referenced.declarations[0]?.path ?? "";
          const ours = where.startsWith(packagesFolder) && !where.includes("/node_modules/");
          const key = keyOf(referenced);
          const once = `${entry} ${key}`;
          if (
            ours &&
            (referenced.flags & SymbolFlags.TypeParameter) === 0 &&
            !keys.has(key) &&
            !reported.has(once)
          ) {
            reported.add(once);
            unnameable.push({
              entry,
              via,
              type: referenced.name,
              declaredIn: where.slice(canonicalRoot.length + 1),
            });
            work.push({
              entry,
              via: referenced.name,
              symbol: referenced,
              constructible: (referenced.flags & SymbolFlags.Class) === 0,
            });
          }
        }
        node.forEachChild(visit);
        return undefined;
      };
      for (const handle of symbol.declarations) {
        handle.resolve(project)?.forEachChild(visit);
      }
    }
    return { exports, unnameable, doubled: doubledOf(exports, source.entryPoints) };
  } finally {
    api.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The names a package exports from one of its stable entries and one of its unstable entries. */
function doubledOf(
  exports: readonly Export[],
  points: Readonly<Record<string, EntryPoint>>,
): Doubled[] {
  const doubled: Doubled[] = [];
  for (const unstable of exports) {
    const unstablePoint = points[unstable.entry];
    if (unstablePoint === undefined || unstablePoint.stable) {
      continue;
    }
    for (const stable of exports) {
      const stablePoint = points[stable.entry];
      if (
        stable.name === unstable.name &&
        stablePoint?.stable === true &&
        stablePoint.folder === unstablePoint.folder
      ) {
        doubled.push({ name: stable.name, stable: stable.entry, unstable: unstable.entry });
      }
    }
  }
  return doubled;
}

/**
 * The names the committed listing has on one entry of a package and the build has on another of
 * that package, where one of the two entries is stable and the other is not: a name made internal,
 * or one an internal entry gave up to a public one. Each is a change to what a version promises.
 */
export function movedEntries(
  listed: readonly Export[],
  current: readonly Export[],
  points: Readonly<Record<string, EntryPoint>>,
): Moved[] {
  const moved: Moved[] = [];
  for (const now of current) {
    const nowPoint = points[now.entry];
    for (const before of listed) {
      const beforePoint = points[before.entry];
      if (
        before.name === now.name &&
        nowPoint !== undefined &&
        beforePoint !== undefined &&
        beforePoint.folder === nowPoint.folder &&
        beforePoint.stable !== nowPoint.stable &&
        !current.some(({ entry, name }) => entry === before.entry && name === before.name)
      ) {
        moved.push({ name: now.name, from: before.entry, to: now.entry });
      }
    }
  }
  return moved;
}

/** The entry points named as internal, ending in `/internal`, that are not marked unstable. */
export function stableInternalEntries(points: Readonly<Record<string, EntryPoint>>): string[] {
  return Object.entries(points)
    .filter(([entry, { stable }]) => entry.endsWith("/internal") && stable !== false)
    .map(([entry]) => entry);
}

/** Reads a listing back to its exports. */
export function exportsOfListing(text: string): Export[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [entry = "", name = "", kind = ""] = line.split("\t");
      return { entry, name, kind };
    });
}

/** The listing's text: one export a line, sorted by entry point and name. */
export function listingOf(exports: readonly Export[]): string {
  const lines = exports.map(({ entry, name, kind }) => `${entry}\t${name}\t${kind}`);
  return `${lines.toSorted().join("\n")}\n`;
}

async function main(args: readonly string[]): Promise<number> {
  const { exports, unnameable, doubled } = await readSurface();
  if (args[0] === "--check") {
    for (const item of unnameable) {
      process.stdout.write(
        `${item.entry}: ${item.via} names ${item.type}, which a consumer of ${item.entry} cannot import (${item.declaredIn})\n`,
      );
    }
    for (const item of doubled) {
      process.stdout.write(
        `${item.name} is exported by ${item.stable} and by ${item.unstable}: a name is either public or internal, so export it from one of them\n`,
      );
    }
    const moved = movedEntries(
      exportsOfListing(readFileSync(listingPath, "utf8")),
      exports,
      entryPoints,
    );
    for (const item of moved) {
      process.stdout.write(
        `${item.name} moved from ${item.from} to ${item.to}, which changes what a version promises: if that is meant, run node scripts/public-surface.ts --write\n`,
      );
    }
    const stableInternal = stableInternalEntries(entryPoints);
    for (const entry of stableInternal) {
      process.stdout.write(
        `${entry} is an internal entry point marked stable: an internal entry promises nothing, so mark it stable: false\n`,
      );
    }
    return unnameable.length + doubled.length + moved.length + stableInternal.length === 0 ? 0 : 1;
  }
  if (args[0] === "--write") {
    writeFileSync(listingPath, listingOf(exports));
    return 0;
  }
  process.stdout.write(listingOf(exports));
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
