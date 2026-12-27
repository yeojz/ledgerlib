import { isBuiltin } from "node:module";
import { dirname, resolve } from "node:path";
import { builtinConfig, type LoadedConfig } from "@ledgerlib/orchestrator";
import {
  buildConfig,
  readConfigFile,
  type ConfigFile,
  type ConfigImport,
  type ConfigRequestIssue,
} from "@ledgerlib/orchestrator/internal";
import { findConfigFile } from "./find-config-file.js";

export type ConfigIo = {
  /** Whether this build runs only the built-in plugins, so every import line is refused before it is looked up. */
  readonly builtinsOnly: boolean;
  readonly isFile: (path: string) => boolean;
  readonly readFile: (path: string) => string;
  /** Imports the plugin an import line names: a file inside the config file's folder, or an installed package resolved from it. */
  readonly importPlugin: (specifier: string, configPath: string) => Promise<unknown>;
  /** Why the plugin an import line names cannot be loaded, found without loading it, if anything is known yet. */
  readonly checkImport: (specifier: string, configPath: string) => string | undefined;
};

/** A config file that cannot be loaded, with each of its issues coded as an answer gives it. */
export class ConfigError extends Error {
  readonly path: string;
  readonly issues: readonly ConfigRequestIssue[];

  constructor(path: string, issues: readonly ConfigRequestIssue[]) {
    super(`${path}: ${issues.map(({ message }) => message).join(" ")}`);
    this.name = "ConfigError";
    this.path = path;
    this.issues = issues;
  }
}

type FileOrigin = {
  /** As shown to the user. */
  readonly path: string;
  readonly absolutePath: string;
  readonly unreadableAdvice: string;
  /** Only a file the user named or put in the working directory may load packages. */
  readonly mayImport: boolean;
};

const unreadableGivenAdvice =
  "The file cannot be read. Check the path given to --config and that you may read it.";
const unreadableFoundAdvice =
  "The file was found but cannot be read. Check that you may read it, or pass --config <path> to use another file.";

function readText(origin: FileOrigin, io: Pick<ConfigIo, "readFile">): string {
  try {
    return io.readFile(origin.absolutePath);
  } catch {
    throw new ConfigError(origin.path, [invalid(origin.unreadableAdvice)]);
  }
}

function invalid(message: string): ConfigRequestIssue {
  return { code: "config/invalid", message };
}

function parentImportIssue(line: number, absolutePath: string): ConfigRequestIssue {
  return invalid(
    `Line ${line}: This import line is in a config file found in a parent of the working directory, and only a config file in the working directory or one given with --config may load plugins. Run ledgerlib from ${dirname(absolutePath)}, or pass --config ${absolutePath}.`,
  );
}

function builtinsOnlyIssue({ specifier, line }: ConfigImport): ConfigRequestIssue {
  return invalid(
    `Line ${line}: This build of ledgerlib runs only the built-in plugins, so it cannot import ${JSON.stringify(specifier)}. Remove this import line, or use ledgerlib installed from npm, which can import plugins.`,
  );
}

const linePrefix = /^Line (\d+): /u;

function lineOf(issue: string): number {
  return Number(linePrefix.exec(issue)?.[1] ?? Infinity);
}

/** Issues as `Line N: ...` in line order, whatever list each came from; one with no line keeps its place at the end. */
function sortedByLine(issues: readonly ConfigRequestIssue[]): readonly ConfigRequestIssue[] {
  return issues
    .map((issue, order) => ({ issue, order }))
    .toSorted((a, b) => lineOf(a.issue.message) - lineOf(b.issue.message) || a.order - b.order)
    .map(({ issue }) => issue);
}

/**
 * Loads a config file, refusing it before any plugin is imported when anything can be found
 * against it without one: every issue of its lines, an import line it may not hold, and every
 * `./` file that cannot be loaded, all in one refusal.
 */
/**
 * Reads a config file and runs the first round of checks, which import nothing: every issue of
 * its lines, an import line it may not hold, and every import that cannot be found or resolved,
 * all in one refusal.
 */
function readFile(
  origin: FileOrigin,
  io: Pick<ConfigIo, "builtinsOnly" | "readFile" | "checkImport">,
): ConfigFile {
  const read = readConfigFile(readText(origin, io), isBuiltin);
  const { journals } = read.file;
  const issues = [...(read.ok ? [] : read.issues)];
  if (io.builtinsOnly) {
    issues.push(...journals.imports.map(builtinsOnlyIssue));
  } else if (origin.mayImport) {
    for (const { specifier, line } of journals.imports) {
      const issue = io.checkImport(specifier, origin.absolutePath);
      if (issue !== undefined) {
        issues.push(invalid(`Line ${line}: ${issue}`));
      }
    }
  } else {
    issues.push(
      ...journals.imports.map(({ line }) => parentImportIssue(line, origin.absolutePath)),
    );
  }
  if (issues.length > 0) {
    throw new ConfigError(origin.path, sortedByLine(issues));
  }
  return read.file;
}

/** Loads a config file: the first round, then the imports and the checks that need them. */
async function loadFile(origin: FileOrigin, io: ConfigIo): Promise<LoadedConfig> {
  const { journals } = readFile(origin, io);
  const built = await buildConfig(
    journals,
    (specifier) => io.importPlugin(specifier, origin.absolutePath),
    origin.path,
  );
  if (!built.ok) {
    throw new ConfigError(origin.path, built.issues);
  }
  return {
    source: { kind: "file", path: origin.path },
    config: built.config,
    ...(journals.decimalMark === undefined ? {} : { decimalMark: journals.decimalMark }),
  };
}

function namedOrigin(path: string, startDirectory: string): FileOrigin {
  return {
    path,
    absolutePath: resolve(startDirectory, path),
    unreadableAdvice: unreadableGivenAdvice,
    mayImport: true,
  };
}

/** Reads a file the user named and runs the first round of checks, which import nothing. */
export function loadNamedConfigFile(
  path: string,
  startDirectory: string,
  io: Pick<ConfigIo, "builtinsOnly" | "readFile" | "checkImport">,
): ConfigFile {
  return readFile(namedOrigin(path, startDirectory), io);
}

/** Loads a file the user named, which may hold import lines, and never searches. */
export function loadNamedConfig(
  path: string,
  startDirectory: string,
  io: ConfigIo,
): Promise<LoadedConfig> {
  return loadFile(namedOrigin(path, startDirectory), io);
}

/** Loads the file the user named, or else the nearest one found by walking up from the start directory. */
export async function loadConfig(
  explicitPath: string | undefined,
  startDirectory: string,
  io: ConfigIo,
): Promise<LoadedConfig> {
  if (explicitPath !== undefined) {
    return loadNamedConfig(explicitPath, startDirectory, io);
  }
  const found = findConfigFile(startDirectory, io.isFile);
  if (found === undefined) {
    return builtinConfig;
  }
  return loadFile(
    {
      path: found,
      absolutePath: found,
      unreadableAdvice: unreadableFoundAdvice,
      mayImport: dirname(found) === resolve(startDirectory),
    },
    io,
  );
}
