import { readdirSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  coreRangeIssue,
  importRefusedCode,
  isConfinedFileSpecifier,
} from "@ledgerlib/orchestrator/internal";
import { foldedCase } from "../disk.js";
import {
  declaredCoreRange,
  packageNameOf,
  unreadableManifestMessage,
} from "./declared-core-range.js";
import { importInstalledPackage } from "./import-installed-package.js";

const javaScriptFile = /\.(?:js|mjs|cjs)$/u;

function refused(message: string): Error {
  return Object.assign(new Error(message), { code: importRefusedCode });
}

/** Whether `target` is `folder` itself or lies below it, both real paths. */
function isInside(folder: string, target: string): boolean {
  const path = relative(folder, target);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

type Confined = { readonly target: string } | { readonly issue: string };

/** A name spelled unlike its folder's listing, or a path that holds one and leads outside the config file's folder. */
type Misspelling =
  | { readonly kind: "outside" }
  | { readonly kind: "spelled"; readonly name: string; readonly spelled: string };

/** Whether `path`, every link followed, is neither `folder` nor below it. A path that cannot be followed leads nowhere. */
function leadsOutside(folder: string, path: string): boolean {
  try {
    const real = realpathSync.native(path);
    return real !== folder && !isInside(folder, real);
  } catch {
    return false;
  }
}

/**
 * The first name of the specifier that is not spelled as its folder lists it, or undefined. A file
 * system that does not tell case or Unicode forms apart, such as macOS's default, would find
 * `Tax.js` for `tax.js` where Linux finds nothing, so every name is held to the listing on every
 * system and a config loads the same plugins wherever it is read. The walk goes on by the listed
 * spelling, so a misspelled path that leads outside `folder` is `outside` on every system, and no
 * name from out there is shown. A name with no spelling in its folder is left for the real path to
 * report as missing, as is a folder that cannot be listed.
 */
function misspellingIn(specifier: string, folder: string): Misspelling | undefined {
  let current = folder;
  let issue: Misspelling | undefined;
  for (const name of specifier.slice(2).split("/")) {
    let listed: readonly string[];
    try {
      listed = readdirSync(current);
    } catch {
      break;
    }
    let spelled: string | undefined = name;
    if (!listed.includes(name)) {
      const folded = foldedCase(name);
      spelled = listed.find((each) => foldedCase(each) === folded);
      if (spelled === undefined) {
        break;
      }
      if (leadsOutside(folder, current)) {
        return { kind: "outside" };
      }
      issue ??= { kind: "spelled", name, spelled };
    }
    current = join(current, spelled);
  }
  return issue !== undefined && leadsOutside(folder, current) ? { kind: "outside" } : issue;
}

/**
 * Where a file an import line names with `./` is, confined to the config file's folder: the real
 * paths of the folder and of the file are compared, so a `..`, a link or any other way out of the
 * folder is refused, as is anything but a regular file Node.js would load as JavaScript. The folder
 * is the one the config file's path names, so a config file reached by a link keeps the link's.
 */
function confine(specifier: string, configPath: string): Confined {
  const quoted = JSON.stringify(specifier);
  if (!isConfinedFileSpecifier(specifier)) {
    return { issue: `The import ${quoted} is not a file this config may load.` };
  }
  const folder = realpathSync.native(dirname(resolve(configPath)));
  const outside = `The import ${quoted} leads outside the folder that holds ${configPath}, so it is not loaded. Keep the plugin's file inside that folder, or install it as a package.`;
  const misspelled = misspellingIn(specifier, folder);
  if (misspelled !== undefined) {
    return {
      issue:
        misspelled.kind === "outside"
          ? outside
          : `The import ${quoted} names ${misspelled.name}, which the folder spells ${misspelled.spelled}, so it is not loaded on any system. Write the name as the folder spells it.`,
    };
  }
  let target: string;
  try {
    target = realpathSync.native(resolve(dirname(resolve(configPath)), specifier));
  } catch {
    return {
      issue: `Cannot find the file ${quoted} in the folder that holds ${configPath}. Check its name, or remove this import line.`,
    };
  }
  if (!isInside(folder, target)) {
    return { issue: outside };
  }
  const stats = statSync(target);
  if (stats.isDirectory()) {
    return {
      issue: `The import ${quoted} is a folder, not a file. Name the plugin's file itself.`,
    };
  }
  if (!stats.isFile()) {
    return {
      issue: `The import ${quoted} is not a regular file, so it is not loaded. Name the plugin's file itself.`,
    };
  }
  if (!javaScriptFile.test(target)) {
    return {
      issue: `The import ${quoted} is not a .js, .mjs or .cjs file once its links are followed, so it is not loaded.`,
    };
  }
  return { target };
}

/**
 * Why the plugin an import line names cannot be loaded from `configPath` by a host of
 * `hostVersion`, found without loading it, or undefined when nothing is known against it yet: a
 * `./` file's real path, or whether a package resolves from the config file's folder and its
 * range for the core includes the host's version.
 */
export function importIssue(
  specifier: string,
  configPath: string,
  hostVersion: string,
): string | undefined {
  if (specifier.startsWith("./")) {
    const confined = confine(specifier, configPath);
    return "issue" in confined ? confined.issue : undefined;
  }
  return packageIssue(specifier, configPath, hostVersion);
}

function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

/**
 * Why a package cannot be loaded from the config file's folder: it does not resolve, or its range
 * for the core excludes `hostVersion`. Both read its package.json and run none of its code.
 */
function packageIssue(
  specifier: string,
  configPath: string,
  hostVersion: string,
): string | undefined {
  if (/^[./]|[:\\]/u.test(specifier) || isAbsolute(specifier)) {
    return `The import ${JSON.stringify(specifier)} is neither a path that starts with ./ nor an installed package's name.`;
  }
  let entry: string;
  try {
    entry = createRequire(resolve(configPath)).resolve(specifier);
  } catch (error) {
    const quoted = JSON.stringify(specifier);
    switch (codeOf(error)) {
      case "MODULE_NOT_FOUND":
        return `Cannot find the package ${quoted}. Install it in the project that holds ${configPath}, or remove this import line.`;
      case "ERR_INVALID_PACKAGE_CONFIG":
        return unreadableManifestMessage(packageNameOf(specifier));
      case "ERR_PACKAGE_PATH_NOT_EXPORTED":
        return `The package ${quoted} has no entry point that can be loaded. The package must export one under the "default" or "require" condition.`;
      default:
        // Anything else is left for the import to report, which says the package failed while loading.
        return undefined;
    }
  }
  const name = packageNameOf(specifier);
  const declared = declaredCoreRange(name, configPath, entry);
  switch (declared.kind) {
    case "none":
      return undefined;
    case "unreadable":
      return unreadableManifestMessage(name);
    case "range":
      return coreRangeIssue(name, declared.range, hostVersion);
  }
}

async function importConfinedFile(specifier: string, configPath: string): Promise<unknown> {
  const confined = confine(specifier, configPath);
  if ("issue" in confined) {
    throw refused(confined.issue);
  }
  return import(pathToFileURL(confined.target).href);
}

/**
 * Imports the plugin an import line names, following Node.js's convention: a specifier that
 * starts with `./` is a file inside the config file's folder, and any other is an installed
 * package resolved from that folder.
 */
export async function importPlugin(specifier: string, configPath: string): Promise<unknown> {
  if (specifier.startsWith("./")) {
    return importConfinedFile(specifier, configPath);
  }
  // Node.js would resolve these as paths or URLs, which only a ./ specifier may name.
  if (/^[./]|[:\\]/u.test(specifier) || isAbsolute(specifier)) {
    throw refused(
      `The import ${JSON.stringify(specifier)} is neither a path that starts with ./ nor an installed package's name.`,
    );
  }
  return importInstalledPackage(specifier, configPath);
}
