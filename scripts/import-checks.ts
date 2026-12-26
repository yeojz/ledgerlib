/*
 * The check behind `pnpm check:imports`: the core, the plugins, the orchestrator and the store package
 * manipulate data, and only the attached store knows files, so none of them may reach Node.js, the
 * file store or another surface.
 *
 * It refuses, in every non-test source and declaration file of the four packages: a Node.js
 * built-in, a node: module or fs-node in an import, an export from, an import type, a side-effect
 * import, an import() or a require() written with a string literal; a triple-slash reference to
 * ambient types, to a host library or to a path outside the package; and a relative, absolute or
 * file: specifier that leaves the package. In their package.json it refuses fs-node, under its
 * name, through an npm: alias or bundled, and any workspace package but the four. In their build
 * config it refuses ambient types, a lib left unset or holding a host library, type roots, and
 * ambient types named in files or include, along the whole extends chain.
 *
 * It does not see deliberate evasion, which no reading of source text can: a specifier computed
 * or wrapped in parentheses, such as import(("node:fs")); a built-in reached through a global,
 * such as globalThis.process.getBuiltinModule; a declared global, such as declare const process;
 * or require under another name. The build's empty types and language-only lib refuse most of
 * these at compile time, and packages/orchestrator/src/runs-without-node.test.ts runs the built packages
 * where none of those globals exists.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** The core, the plugins, the orchestrator and the store package manipulate data; only the attached store knows files. */
export const dataPackages = ["core", "plugins", "orchestrator", "store"] as const;

export type ImportFinding = {
  readonly line: number;
  readonly specifier: string;
  readonly rule:
    | "node-built-in"
    | "fs-node"
    | "outside-package"
    | "reference-types"
    | "reference-lib";
};

/** Where a source file sits, so a relative specifier can be judged against its package. */
export type SourceLocation = { readonly file: string; readonly packageRoot: string };

export type DependencyFinding = { readonly field: string; readonly dependency: string };

const fsNode = "@ledgerlib/fs-node";

function ruleOf(specifier: string): ImportFinding["rule"] | undefined {
  if (specifier === fsNode || specifier.startsWith(`${fsNode}/`)) {
    return "fs-node";
  }
  // builtinModules lists subpaths such as fs/promises as well, and node: covers the rest.
  if (specifier.startsWith("node:") || builtinModules.includes(specifier)) {
    return "node-built-in";
  }
  return undefined;
}

type StringLiteral = { readonly start: number; readonly value: string };

// A slash after one of these, or at the start, opens a regular expression rather than dividing.
const beforeRegularExpression = new Set([
  "",
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  "}",
  ";",
]);

/**
 * The source's string literals, and its code with comments, strings, templates and regular
 * expressions blanked, so that what precedes a string can be read without being fooled by text.
 */
function scan(text: string): { readonly code: string; readonly strings: readonly StringLiteral[] } {
  const code: string[] = [];
  const strings: StringLiteral[] = [];
  let index = 0;
  let previous = "";
  const blank = (from: number, to: number) => {
    for (let at = from; at < to; at += 1) {
      code.push(text[at] === "\n" ? "\n" : " ");
    }
  };
  const skipQuoted = (from: number, quote: string): number => {
    let at = from + 1;
    while (at < text.length && text[at] !== quote) {
      at += text[at] === "\\" ? 2 : 1;
    }
    return Math.min(at + 1, text.length);
  };
  while (index < text.length) {
    const char = text[index] ?? "";
    const next = text[index + 1] ?? "";
    if (char === "/" && next === "/") {
      const end = text.indexOf("\n", index);
      const stop = end === -1 ? text.length : end;
      blank(index, stop);
      index = stop;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      blank(index, stop);
      index = stop;
    } else if (char === '"' || char === "'") {
      const stop = skipQuoted(index, char);
      strings.push({ start: index, value: text.slice(index + 1, stop - 1) });
      blank(index, stop);
      index = stop;
      previous = "string";
    } else if (char === "`") {
      const stop = skipQuoted(index, "`");
      blank(index, stop);
      index = stop;
      previous = "string";
    } else if (char === "/" && beforeRegularExpression.has(previous)) {
      let at = index + 1;
      let inClass = false;
      while (at < text.length && text[at] !== "\n" && (inClass || text[at] !== "/")) {
        if (text[at] === "\\") {
          at += 1;
        } else if (text[at] === "[") {
          inClass = true;
        } else if (text[at] === "]") {
          inClass = false;
        }
        at += 1;
      }
      blank(index, at + 1);
      index = at + 1;
      previous = "regex";
    } else {
      code.push(char);
      if (!/\s/.test(char)) {
        previous = /[\w$]/.test(char) ? "word" : char;
      }
      index += 1;
    }
  }
  return { code: code.join(""), strings };
}

// What may stand before a module specifier: `from` (import, export and import type), a bare
// `import` (for side effects), `import(` (dynamic) or `require(`.
const specifierPosition = /(?:\bfrom|(?<![.\w$])import|\bimport\s*\(|(?<![.\w$])require\s*\()\s*$/;

const hostLibrary = /^(dom|webworker|scripthost)/i;

/** Whether a relative, absolute or file: specifier names something outside the package. */
function leavesPackage(specifier: string, location: SourceLocation | undefined): boolean {
  if (specifier.startsWith("file:") || isAbsolute(specifier)) {
    return true;
  }
  if (location === undefined || !(specifier.startsWith("./") || specifier.startsWith("../"))) {
    return false;
  }
  const target = resolve(dirname(location.file), specifier);
  const fromRoot = relative(location.packageRoot, target);
  return fromRoot.startsWith("..") || isAbsolute(fromRoot);
}

// A triple-slash directive is a comment to the scanner, so it is read from the raw lines first:
// any directive on a line, wherever it starts, and its types, lib or path wherever it sits in it.
const referenceDirective = /\/\/\/\s*<reference\b([^>]*)>/gu;
const referenceAttribute = /\b(types|lib|path)\s*=\s*["']([^"']*)["']/gu;

function referenceFindingOf(
  kind: string,
  specifier: string,
  line: number,
  location: SourceLocation | undefined,
): ImportFinding | undefined {
  if (kind === "types") {
    return { line, specifier, rule: "reference-types" };
  }
  if (kind === "lib") {
    return hostLibrary.test(specifier) ? { line, specifier, rule: "reference-lib" } : undefined;
  }
  const pathLike = specifier.startsWith(".") ? specifier : `./${specifier}`;
  return leavesPackage(pathLike, location)
    ? { line, specifier, rule: "outside-package" }
    : undefined;
}

function referenceFindingsOf(
  text: string,
  location: SourceLocation | undefined,
): readonly ImportFinding[] {
  return text.split("\n").flatMap((lineText, index) =>
    [...lineText.matchAll(referenceDirective)].flatMap(([, attributes = ""]) =>
      [...attributes.matchAll(referenceAttribute)].flatMap(([, kind = "", specifier = ""]) => {
        const finding = referenceFindingOf(kind, specifier, index + 1, location);
        return finding === undefined ? [] : [finding];
      }),
    ),
  );
}

/**
 * Every import, re-export, dynamic import or require of a Node.js built-in or of fs-node, every
 * reference directive to ambient types or a host library, and, given the file's location, every
 * specifier that leaves its package.
 */
export function importFindingsOf(
  text: string,
  location?: SourceLocation,
): readonly ImportFinding[] {
  const { code, strings } = scan(text);
  const findings: ImportFinding[] = [...referenceFindingsOf(text, location)];
  for (const { start, value } of strings) {
    if (!specifierPosition.test(code.slice(Math.max(0, start - 200), start))) {
      continue;
    }
    const rule = ruleOf(value) ?? (leavesPackage(value, location) ? "outside-package" : undefined);
    if (rule !== undefined) {
      const line = text.slice(0, start).split("\n").length;
      findings.push({ line, specifier: value, rule });
    }
  }
  return findings.toSorted((a, b) => a.line - b.line);
}

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const bundledFields = ["bundledDependencies", "bundleDependencies"] as const;

/** The data packages depend only on each other: no other workspace package, fs-node above all. */
function refusedPackage(name: string): boolean {
  return (
    name.startsWith("@ledgerlib/") && !dataPackages.some((data) => name === `@ledgerlib/${data}`)
  );
}

/**
 * Whether a dependency's version string reaches a package the data packages may not use: an
 * alias that names one, as npm:@ledgerlib/fs-node@1 or workspace:@ledgerlib/fs-node@* do, or a
 * link:, file: or portal: path that leaves the package, as link:../fs-node does.
 */
function refusedVersion(version: unknown): boolean {
  if (typeof version !== "string") {
    return false;
  }
  const named = /@ledgerlib\/[\w.-]+/u.exec(version)?.[0];
  if (named !== undefined && refusedPackage(named)) {
    return true;
  }
  const path = /^(?:link|file|portal):(.*)$/u.exec(version)?.[1];
  return path !== undefined && (path.startsWith("..") || isAbsolute(path) || path.startsWith("~"));
}

/** Each field of a package.json that lists, aliases or bundles a package the data packages may not use. */
export function dependencyFindingsOf(
  manifest: Readonly<Record<string, unknown>>,
): readonly DependencyFinding[] {
  const findings: DependencyFinding[] = [];
  for (const field of dependencyFields) {
    const listed = manifest[field];
    if (typeof listed !== "object" || listed === null) {
      continue;
    }
    for (const [name, version] of Object.entries(listed)) {
      if (refusedPackage(name)) {
        findings.push({ field, dependency: name });
      } else if (refusedVersion(version)) {
        findings.push({ field, dependency: `${name} (${String(version)})` });
      }
    }
  }
  for (const field of bundledFields) {
    const listed = manifest[field];
    for (const name of Array.isArray(listed) ? listed : []) {
      if (typeof name === "string" && refusedPackage(name)) {
        findings.push({ field, dependency: name });
      }
    }
  }
  return findings;
}

type Tsconfig = {
  readonly extends?: unknown;
  readonly files?: unknown;
  readonly include?: unknown;
  readonly compilerOptions?: {
    readonly types?: unknown;
    readonly lib?: unknown;
    readonly typeRoots?: unknown;
  };
};

/** The nearest value of a compiler option along the chain, as the compiler reads it. */
function optionOf(chain: readonly Tsconfig[], option: "types" | "lib" | "typeRoots"): unknown {
  return chain.find((config) => config.compilerOptions?.[option] !== undefined)?.compilerOptions?.[
    option
  ];
}

const ambientTypes = /@types\b|node_modules/u;

/**
 * Whether a package's build keeps out every host global, read along its extends chain, nearest
 * first: no ambient types, a language-only lib that is set, no type roots, and no ambient types
 * named in files or include.
 */
export function tsconfigFindingsOf(...chain: readonly Tsconfig[]): readonly string[] {
  const findings: string[] = [];
  const types = optionOf(chain, "types");
  if (!Array.isArray(types) || types.length > 0) {
    const shown = types === undefined ? "unset" : JSON.stringify(types);
    findings.push(`types must be [], so no host global compiles; it is ${shown}`);
  }
  const lib = optionOf(chain, "lib");
  if (!Array.isArray(lib)) {
    findings.push(
      "lib must be set to a language-only list, because the compiler's default holds DOM; it is unset",
    );
  }
  for (const entry of Array.isArray(lib) ? lib : []) {
    if (typeof entry === "string" && hostLibrary.test(entry)) {
      findings.push(`lib must hold no host library; it holds ${JSON.stringify(entry)}`);
    }
  }
  for (const field of ["files", "include"] as const) {
    for (const config of chain) {
      const listed = config[field];
      for (const entry of Array.isArray(listed) ? listed : []) {
        if (typeof entry === "string" && ambientTypes.test(entry)) {
          findings.push(`${field} must name no ambient types; it names ${JSON.stringify(entry)}`);
        }
      }
    }
  }
  const typeRoots = optionOf(chain, "typeRoots");
  if (typeRoots !== undefined) {
    findings.push(
      `typeRoots must be unset, so no ambient types load; it is ${JSON.stringify(typeRoots)}`,
    );
  }
  return findings;
}

/** A build config and every config it extends, nearest first, and why the chain stops early. */
export function tsconfigChainOf(path: string): {
  readonly chain: readonly Tsconfig[];
  readonly findings: readonly string[];
} {
  const chain: Tsconfig[] = [];
  const seen = new Set<string>();
  let next: string | undefined = path;
  while (next !== undefined && !seen.has(next)) {
    seen.add(next);
    const config = readJson(next) as Tsconfig;
    chain.push(config);
    const parent = config.extends;
    if (parent === undefined) {
      next = undefined;
    } else if (
      typeof parent === "string" &&
      (parent.startsWith("./") || parent.startsWith("../"))
    ) {
      next = resolve(dirname(next), parent);
    } else {
      return {
        chain,
        findings: [
          `extends must name a file in this repository, so its whole chain is read; it names ${JSON.stringify(parent)}`,
        ],
      };
    }
  }
  return { chain, findings: [] };
}

function sourceFilesUnder(folder: string): readonly string[] {
  return readdirSync(folder)
    .toSorted()
    .flatMap((name) => {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) {
        return sourceFilesUnder(path);
      }
      // Declaration files count: a reference directive in one reaches the whole build.
      const isSource = /\.(?:ts|tsx|mts|cts)$/.test(name);
      const isTest = /\.test\.(?:ts|tsx)$/.test(name);
      return isSource && !isTest ? [path] : [];
    });
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

/** One line per finding, as `pnpm check:imports` prints them, over the named packages under `root`. */
export async function checkImports({
  root,
  packages,
}: {
  root: string;
  packages: readonly string[];
}): Promise<readonly string[]> {
  const report: string[] = [];
  for (const name of packages) {
    const folder = join(root, "packages", name);
    const sources = join(folder, "src");
    if (!existsSync(sources)) {
      throw new Error(`${relative(root, sources)} does not exist, so it cannot be checked`);
    }
    for (const file of sourceFilesUnder(sources)) {
      const location = { file, packageRoot: folder };
      for (const finding of importFindingsOf(readFileSync(file, "utf8"), location)) {
        report.push(
          `${relative(root, file)}:${finding.line}: ${finding.rule}: ${finding.specifier}`,
        );
      }
    }
    const manifest = join(folder, "package.json");
    for (const { field, dependency } of dependencyFindingsOf(readJson(manifest))) {
      report.push(`${relative(root, manifest)}: ${field}: ${dependency}`);
    }
    const buildPath = join(folder, "tsconfig.build.json");
    const { chain, findings } = tsconfigChainOf(buildPath);
    for (const finding of [...findings, ...tsconfigFindingsOf(...chain)]) {
      report.push(`${relative(root, buildPath)}: ${finding}`);
    }
  }
  return report;
}
