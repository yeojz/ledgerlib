import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const coreName = "@ledgerlib/core";

/** The package an installed specifier names: its scope and name, without a subpath. */
export function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return parts.slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a package's manifest says about its range for the core. */
export type DeclaredCoreRange =
  | { readonly kind: "none" }
  | { readonly kind: "range"; readonly range: string }
  | { readonly kind: "unreadable" };

/** The message for a package whose manifest cannot be read as JSON, wherever that is found. */
export function unreadableManifestMessage(packageName: string): string {
  return `The package ${JSON.stringify(packageName)} has a package.json that is not valid JSON, so it is not loaded. Install a version of the package whose package.json can be read.`;
}

type Manifest = { readonly found: false } | { readonly found: true; readonly manifest: unknown };

/**
 * The manifest in `folder`, parsed as Node.js parses it, a leading byte order mark dropped, or not
 * found. A manifest that is there but is not JSON throws, so the caller cannot take it for none.
 */
function manifestAt(folder: string): Manifest {
  let text: string;
  try {
    text = readFileSync(join(folder, "package.json"), "utf8");
  } catch {
    return { found: false };
  }
  return { found: true, manifest: JSON.parse(text.replace(/^\uFEFF/u, "")) };
}

/** The real path of `path`, or undefined when it cannot be followed. */
function realPathOf(path: string): string | undefined {
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
}

/** Whether `target` is `folder` or lies below it, both real paths. */
function holds(folder: string, target: string): boolean {
  const path = relative(folder, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/**
 * The package the config file sits in, when it is `packageName` and has exports: Node.js resolves
 * a package's own name from inside it before it looks in any node_modules. Its scope is the nearest
 * folder above the config file's that holds a package.json, short of a node_modules folder.
 */
function selfRoot(packageName: string, configPath: string): string | undefined {
  for (let folder = dirname(resolve(configPath)); basename(folder) !== "node_modules";) {
    if (existsSync(join(folder, "package.json"))) {
      let read: Manifest;
      try {
        read = manifestAt(folder);
      } catch {
        return undefined;
      }
      const manifest = read.found ? read.manifest : undefined;
      // Node.js resolves a package's own name only when its exports are neither absent nor null.
      return isRecord(manifest) &&
        manifest["name"] === packageName &&
        manifest["exports"] !== undefined &&
        manifest["exports"] !== null
        ? folder
        : undefined;
    }
    const parent = dirname(folder);
    if (parent === folder) {
      return undefined;
    }
    folder = parent;
  }
  return undefined;
}

/**
 * The range for @ledgerlib/core that the package an import line names as `packageName` gives among
 * its peer dependencies. Its manifest is read from the root of the package Node.js loads: the
 * package the config file sits in when it has that name, as Node.js resolves a package's own name
 * first, then the first folder of that name on the lookup path from `configPath`, taking the first
 * of them that holds `entry`, the file Node.js resolved the import to, both followed to their real
 * paths. A nearer folder of that name that Node.js passed over, such as an empty one, is never read,
 * and an entry that none of them holds, such as a file of that name, gives none. The manifest is
 * read whatever name it gives itself, so a package installed under an alias, as
 * `npm:@example.com/payees@1`, is checked too, and a manifest nested deeper in the package is never
 * read. A manifest that is not JSON is unreadable, never taken for one that names no range.
 */
export function declaredCoreRange(
  packageName: string,
  configPath: string,
  entry: string,
): DeclaredCoreRange {
  const loaded = realPathOf(entry);
  if (loaded === undefined) {
    return { kind: "none" };
  }
  const lookup = createRequire(resolve(configPath)).resolve.paths(packageName) ?? [];
  const self = selfRoot(packageName, configPath);
  const root = [
    ...(self === undefined ? [] : [self]),
    ...lookup.map((folder) => join(folder, packageName)),
  ]
    .map(realPathOf)
    .find((folder) => folder !== undefined && holds(folder, loaded));
  if (root === undefined) {
    return { kind: "none" };
  }
  let read: Manifest;
  try {
    read = manifestAt(root);
  } catch {
    return { kind: "unreadable" };
  }
  const manifest = read.found ? read.manifest : undefined;
  const peers = isRecord(manifest) ? manifest["peerDependencies"] : undefined;
  const range = isRecord(peers) ? peers[coreName] : undefined;
  return typeof range === "string" ? { kind: "range", range } : { kind: "none" };
}
