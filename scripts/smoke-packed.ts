// Installs the published packages as a project outside the workspace would, and runs them. Run it
// as `pnpm smoke:packed [--tarballs <folder>]`, which reads a relative folder from where pnpm was
// run. It reads its arguments, then builds the packages with `pnpm build`.
//
// With no argument it packs every package that is not private with pnpm, which writes each
// workspace range as the version. With `--tarballs` it takes the tarballs already packed in the
// folder instead, which must hold one for each such package at its version and nothing else, so
// the release publishes the files this test installed. It installs the tarballs with npm into a
// new folder under the system's temporary folder,
// and there imports every entry the manifests export, type-checks a strict TypeScript project
// against them, runs `ledgerlib balance` through the installed bin, through @ledgerlib/cli and
// through the package with the plain name ledgerlib, and lists the installed
// `ledgerlib-mcp` server's tools over stdio. The bin's output and the tool names are compared with
// the workspace's own build, so the artifacts are held to what the tests ran. It also refuses a
// declaration map in a package, and any source map whose sources are neither embedded nor packed.
//
// npm reaches the registry only for the packages' own dependencies outside the workspace, and only
// when its cache lacks them.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, posix } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** A step's failure, with what to read or do about it. */
export class SmokeFailure extends Error {}

/** Arguments the script cannot read, reported alone and before anything is built. */
export class SmokeUsage extends Error {}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readManifest(folder: string): Readonly<Record<string, unknown>> {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  if (!isRecord(manifest) || typeof manifest["name"] !== "string") {
    throw new SmokeFailure(`${join(folder, "package.json")} names no package.`);
  }
  return manifest;
}

function nameOf(manifest: Readonly<Record<string, unknown>>): string {
  return String(manifest["name"]);
}

/**
 * The specifiers a project imports a package by, one for each subpath its `exports` names, so a
 * package that exports nothing, as a program does, has none.
 */
export function entrySpecifiers(manifest: unknown): string[] {
  const name = isRecord(manifest) && typeof manifest["name"] === "string" ? manifest["name"] : "";
  const exports = isRecord(manifest) ? manifest["exports"] : undefined;
  if (exports === undefined) {
    return [];
  }
  const keys = isRecord(exports) ? Object.keys(exports) : [];
  if (!keys.some((key) => key.startsWith("."))) {
    return [name];
  }
  return keys.map((subpath) => {
    if (subpath.includes("*")) {
      throw new SmokeFailure(
        `The export "${subpath}" of ${name} is a pattern, which names no one entry to import.`,
      );
    }
    return subpath === "." ? name : `${name}/${subpath.slice(2)}`;
  });
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      posix.relative(folder, join(entry.parentPath, entry.name).replaceAll("\\", "/")),
    )
    .toSorted();
}

/**
 * Why a package's maps would mislead a reader of the installed files: a declaration map, which the
 * packages do not publish, or a map naming a source it neither embeds nor holds. `files` maps each
 * path in the package to its text, which is read only for the maps.
 */
export function mapIssues(packageName: string, files: ReadonlyMap<string, () => string>): string[] {
  return [...files.keys()]
    .filter((path) => path.endsWith(".map"))
    .flatMap((path) => {
      if (path.endsWith(".d.ts.map")) {
        return [`${packageName} holds the declaration map ${path}, which is not published.`];
      }
      const map: unknown = JSON.parse(files.get(path)?.() ?? "null");
      if (!isRecord(map) || !Array.isArray(map["sources"])) {
        return [`${packageName} holds ${path}, which is no source map.`];
      }
      const embedded = Array.isArray(map["sourcesContent"]) ? map["sourcesContent"] : [];
      const root = typeof map["sourceRoot"] === "string" ? map["sourceRoot"] : "";
      return map["sources"].flatMap((source: unknown, index) => {
        if (typeof embedded[index] === "string") {
          return [];
        }
        const target = posix.normalize(posix.join(posix.dirname(path), root, String(source)));
        return files.has(target)
          ? []
          : [
              `${packageName} holds ${path}, whose source ${String(source)} is neither embedded nor packed.`,
            ];
      });
    });
}

/** Each import's outcome, as the installed project's Node.js reports it. */
export type EntryLoad =
  | { readonly specifier: string; readonly url: string; readonly exported: number }
  | { readonly specifier: string; readonly error: string };

const loadEntriesScript = `
const loads = [];
for (const specifier of JSON.parse(process.argv[1])) {
  try {
    const url = import.meta.resolve(specifier);
    const module = await import(specifier);
    loads.push({ specifier, url, exported: Object.keys(module).length });
  } catch (error) {
    loads.push({ specifier, error: error instanceof Error ? error.message : String(error) });
  }
}
process.stdout.write(JSON.stringify(loads));
`;

/** Imports each specifier in a Node.js process started in `project`, as its own code would. */
export function loadEntries(project: string, specifiers: readonly string[]): EntryLoad[] {
  const output = execFileSync(
    process.execPath,
    ["--input-type=module", "--eval", loadEntriesScript, JSON.stringify(specifiers)],
    { cwd: project, encoding: "utf8" },
  );
  return JSON.parse(output) as EntryLoad[];
}

/** Why the loads fail the smoke test: an entry that did not load, or one found outside `project`. */
export function loadIssues(project: string, loads: readonly EntryLoad[]): string[] {
  const installed = `${pathToFileURL(join(project, "node_modules")).href}/`;
  return loads.flatMap((load) => {
    if ("error" in load) {
      return [`Importing ${load.specifier} failed: ${load.error}`];
    }
    return load.url.startsWith(installed)
      ? []
      : [`${load.specifier} resolved to ${load.url}, outside the installed project.`];
  });
}

/** The tool names in a `tools/list` result. */
export function toolNamesOf(message: unknown): string[] {
  const result = isRecord(message) ? message["result"] : undefined;
  const tools = isRecord(result) ? result["tools"] : undefined;
  if (!Array.isArray(tools)) {
    throw new SmokeFailure(`The server answered tools/list with ${JSON.stringify(message)}.`);
  }
  return tools.map((tool: unknown) => {
    if (!isRecord(tool) || typeof tool["name"] !== "string") {
      throw new SmokeFailure(`The server listed a tool with no name: ${JSON.stringify(tool)}.`);
    }
    return tool["name"];
  });
}

function messageLine(message: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`;
}

/** Starts an MCP server over stdio, initialises it and lists its tools, within `seconds`. */
function listTools(command: string, args: readonly string[], seconds: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const server = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stderr: string[] = [];
    const fail = (why: string) => {
      clearTimeout(timer);
      server.kill();
      reject(
        new SmokeFailure(`${why}${stderr.length > 0 ? `\nIts stderr:\n${stderr.join("")}` : ""}`),
      );
    };
    const timer = setTimeout(() => {
      fail(`${command} did not list its tools within ${seconds} seconds.`);
    }, seconds * 1000);
    server.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr.push(chunk);
    });
    server.on("error", (error) => {
      fail(`${command} did not start: ${error.message}`);
    });
    server.on("exit", (code) => {
      fail(`${command} exited with ${String(code)} before it listed its tools.`);
    });
    createInterface({ input: server.stdout }).on("line", (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        fail(`${command} printed a line on stdout that is no JSON-RPC message: ${line}`);
        return;
      }
      if (!isRecord(message)) {
        return;
      }
      if (message["id"] === 1) {
        server.stdin.write(messageLine({ method: "notifications/initialized" }));
        server.stdin.write(messageLine({ id: 2, method: "tools/list" }));
      } else if (message["id"] === 2) {
        clearTimeout(timer);
        server.removeAllListeners("exit");
        server.kill();
        try {
          resolve(toolNamesOf(message));
        } catch (error) {
          reject(error);
        }
      }
    });
    server.stdin.write(
      messageLine({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "smoke-packed", version: "0.0.0" },
        },
      }),
    );
  });
}

function run(command: string, args: readonly string[], cwd: string): string {
  const ran = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (ran.error !== undefined) {
    throw new SmokeFailure(`${command} did not start: ${ran.error.message}`);
  }
  if (ran.status !== 0) {
    throw new SmokeFailure(
      `${command} ${args.join(" ")} exited with ${String(ran.status)}.\n${ran.stdout}${ran.stderr}`,
    );
  }
  return ran.stdout;
}

// An invented journal: two transactions over generic accounts and round amounts.
const journal = `2024-01-01 * Opening balance
    Assets:Bank:Checking        1000.00 USD
    Equity:Opening-Balances

2024-01-05 * Grocery shop
    Expenses:Groceries            50.00 USD
    Assets:Bank:Checking
`;

/** A strict project's compiler options, with no host types, so the declarations need none. */
const consumerTsconfig = {
  compilerOptions: {
    target: "ES2024",
    lib: ["ES2024"],
    module: "NodeNext",
    moduleResolution: "NodeNext",
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    skipLibCheck: false,
    types: [],
  },
  files: ["entries.ts"],
};

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** Where the tarballs come from: packed here when `tarballs` is undefined, else that folder. */
export type SmokeOptions = { readonly tarballs: string | undefined };

/**
 * The script's options, read from its arguments, with a folder resolved from `cwd` and refused
 * when it is not there.
 */
export function smokeOptions(argv: readonly string[], cwd: string): SmokeOptions {
  if (argv.length === 0) {
    return { tarballs: undefined };
  }
  const [flag, folder] = argv;
  if (argv.length !== 2 || flag !== "--tarballs" || folder === undefined) {
    throw new SmokeUsage("Usage: node scripts/smoke-packed.ts [--tarballs <folder>]");
  }
  const tarballs = isAbsolute(folder) ? folder : join(cwd, folder);
  if (!existsSync(tarballs) || !statSync(tarballs).isDirectory()) {
    throw new SmokeFailure(`There is no folder ${tarballs} to take the packed tarballs from.`);
  }
  return { tarballs };
}

/** The file a pack writes for a package: its name without the scope's @, its slash a hyphen. */
export function tarballFileName(name: string, version: string): string {
  return `${name.replace(/^@/u, "").replace("/", "-")}-${version}.tgz`;
}

/**
 * Why a folder of tarballs is not the release's: `expected` maps each package's label to its
 * tarball's file name, and `present` names the folder's files.
 */
export function tarballIssues(
  expected: ReadonlyMap<string, string>,
  present: readonly string[],
): string[] {
  const named = new Set(expected.values());
  return [
    ...[...expected]
      .filter(([, file]) => !present.includes(file))
      .map(([label, file]) => `The folder holds no ${file} for ${label}.`),
    ...present
      .filter((file) => !named.has(file))
      .map((file) => `The folder holds ${file}, which is no package of the workspace's.`),
  ];
}

/** Each package that is not private, as `name version`, with the folder it is in. */
function publishedPackages(root: string): Map<string, string> {
  const packages = new Map<string, string>();
  for (const folder of readdirSync(join(root, "packages")).toSorted()) {
    const path = join(root, "packages", folder);
    const manifest = readManifest(path);
    if (manifest["private"] !== true) {
      packages.set(`${nameOf(manifest)} ${String(manifest["version"])}`, path);
    }
  }
  return packages;
}

/** The tarballs already packed in `folder`, refused unless they are the workspace's packages. */
function givenTarballs(root: string, folder: string): Map<string, string> {
  const expected = new Map(
    [...publishedPackages(root).keys()].map((label) => {
      const [name = "", version = ""] = label.split(" ");
      return [label, tarballFileName(name, version)];
    }),
  );
  const issues = tarballIssues(expected, readdirSync(folder).toSorted());
  if (issues.length > 0) {
    throw new SmokeFailure(`${folder} is not the packed packages: ${issues.join(" ")}`);
  }
  return new Map([...expected].map(([label, file]) => [label, join(folder, file)]));
}

/** Packs each package that is not private into `destination`, and returns the tarballs' paths. */
function pack(root: string, destination: string): Map<string, string> {
  const tarballs = new Map<string, string>();
  for (const [label, path] of publishedPackages(root)) {
    const { files } = readManifest(path);
    if (Array.isArray(files) && files.includes("dist") && !existsSync(join(path, "dist"))) {
      throw new SmokeFailure(`${label} has no dist folder. Run pnpm build first.`);
    }
    const packed: unknown = JSON.parse(
      run("pnpm", ["pack", "--pack-destination", destination, "--json"], path),
    );
    const filename = isRecord(packed) ? packed["filename"] : undefined;
    const tarball = join(destination, posix.basename(String(filename)));
    if (!existsSync(tarball)) {
      throw new SmokeFailure(`pnpm pack wrote no tarball for ${label}.`);
    }
    tarballs.set(label, tarball);
  }
  return tarballs;
}

/** The installed project, and where the workspace's own build of each bin is. */
type Installed = {
  readonly root: string;
  readonly project: string;
  readonly journals: string;
  readonly folders: readonly string[];
};

function installedBin(installed: Installed, name: string): string {
  return join(installed.project, "node_modules", ".bin", name);
}

function workspaceBin(installed: Installed, folder: string): string {
  return join(installed.root, "packages", folder, "dist", "bin.js");
}

function checkMaps(installed: Installed): string[] {
  const issues = installed.folders.flatMap((folder) => {
    const files = new Map(
      filesUnder(folder).map((path) => [path, () => readFileSync(join(folder, path), "utf8")]),
    );
    return mapIssues(nameOf(readManifest(folder)), files);
  });
  if (issues.length === 0) {
    say("No package holds a declaration map, and every source map embeds or holds its sources.");
  }
  return issues;
}

function checkEntries(installed: Installed): string[] {
  const specifiers = installed.folders.flatMap((folder) => entrySpecifiers(readManifest(folder)));
  const loads = loadEntries(installed.project, specifiers);
  const issues = loadIssues(installed.project, loads);
  if (issues.length === 0) {
    say(`Loaded ${loads.length} entries from the installed packages:`);
    for (const load of loads) {
      const exported = "exported" in load ? load.exported : 0;
      say(`  ${load.specifier}: ${exported} ${exported === 1 ? "export" : "exports"}`);
    }
  }
  return issues;
}

function checkTypes(installed: Installed): string[] {
  const { project } = installed;
  const specifiers = installed.folders.flatMap((folder) => entrySpecifiers(readManifest(folder)));
  writeFileSync(join(project, "tsconfig.json"), `${JSON.stringify(consumerTsconfig, null, 2)}\n`);
  writeFileSync(
    join(project, "entries.ts"),
    specifiers
      .map((specifier, index) => `export * as entry${index} from "${specifier}";\n`)
      .join(""),
  );
  run(join(installed.root, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], project);
  say(`Type-checked the ${specifiers.length} entries in a strict TypeScript project.`);
  return [];
}

/** Why the installed CLI fails a command: it printed other than the workspace's build. */
export function cliIssues(
  args: readonly string[],
  fromInstall: string,
  fromBuild: string,
): string[] {
  return fromInstall === fromBuild
    ? []
    : [
        `The installed ledgerlib ${args.join(" ")} printed\n${fromInstall}\nwhere the workspace's build printed\n${fromBuild}`,
      ];
}

/** Why the installed MCP server fails: it lists no tools, or other tools than the workspace's build. */
export function toolIssues(fromInstall: readonly string[], fromBuild: readonly string[]): string[] {
  return fromInstall.length > 0 && fromInstall.join(" ") === fromBuild.join(" ")
    ? []
    : [
        `The installed ledgerlib-mcp listed ${fromInstall.length} tools (${fromInstall.join(", ")}), where the workspace's build lists ${fromBuild.length} (${fromBuild.join(", ")}).`,
      ];
}

/**
 * Runs the installed tool each way a person can reach it. Two packages provide the command, and npm
 * links it to one of them, so each package's own file is run too.
 */
function checkCli(installed: Installed): string[] {
  const modules = join(installed.project, "node_modules");
  const ways: ReadonlyMap<string, readonly [string, ...string[]]> = new Map([
    ["the ledgerlib command", [installedBin(installed, "ledgerlib")]],
    ["@ledgerlib/cli", [process.execPath, join(modules, "@ledgerlib", "cli", "dist", "bin.js")]],
    ["the ledgerlib package", [process.execPath, join(modules, "ledgerlib", "bin.js")]],
  ]);
  return [["--version"], ["balance", "household.journal"]].flatMap((args) => {
    const fromBuild = run(
      process.execPath,
      [workspaceBin(installed, "cli"), ...args],
      installed.journals,
    );
    const issues = [...ways].flatMap(([way, [command, ...before]]) =>
      cliIssues(args, run(command, [...before, ...args], installed.journals), fromBuild).map(
        (issue) => `Through ${way}: ${issue}`,
      ),
    );
    if (issues.length === 0 && args[0] === "balance") {
      say(
        `The installed ledgerlib balance printed, through ${[...ways.keys()].join(", ")}:\n${fromBuild.trimEnd()}`,
      );
    }
    return issues;
  });
}

async function checkMcp(installed: Installed): Promise<string[]> {
  const fromInstall = await listTools(
    installedBin(installed, "ledgerlib-mcp"),
    [installed.journals],
    30,
  );
  const fromBuild = await listTools(
    process.execPath,
    [workspaceBin(installed, "mcp"), installed.journals],
    30,
  );
  const issues = toolIssues(fromInstall, fromBuild);
  if (issues.length === 0) {
    say(
      `The installed ledgerlib-mcp listed ${fromInstall.length} tools: ${fromInstall.join(", ")}.`,
    );
  }
  return issues;
}

/** A check's issues, with a failure that stopped it counted as one, so every check still runs. */
async function issuesOf(check: () => string[] | Promise<string[]>): Promise<string[]> {
  try {
    return await check();
  } catch (error) {
    if (!(error instanceof SmokeFailure)) {
      throw error;
    }
    return [error.message];
  }
}

/**
 * Packs the packages under `work`, or takes those `options` names, installs them there, and returns
 * the project they are installed in.
 */
function install(root: string, work: string, options: SmokeOptions): Installed {
  const project = join(work, "project");
  mkdirSync(project);
  const tarballs = options.tarballs ?? join(work, "tarballs");
  if (options.tarballs === undefined) {
    mkdirSync(tarballs);
  }
  const packages =
    options.tarballs === undefined ? pack(root, tarballs) : givenTarballs(root, options.tarballs);
  const labels = [...packages.keys()].join(", ");
  say(
    options.tarballs === undefined
      ? `Packed ${packages.size} packages: ${labels}.`
      : `Took the ${packages.size} packages packed in ${tarballs}: ${labels}.`,
  );
  writeFileSync(join(project, "package.json"), '{ "private": true, "type": "module" }\n');
  run(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--no-update-notifier",
      "--ignore-scripts",
      "--prefer-offline",
      "--loglevel=error",
      ...packages.values(),
    ],
    project,
  );
  say("Installed them with npm into a project outside the workspace.");
  const journals = join(project, "journals");
  mkdirSync(journals);
  writeFileSync(join(journals, "household.journal"), journal);
  return {
    root,
    project,
    journals,
    folders: [...packages.keys()].map((label) =>
      join(project, "node_modules", label.split(" ")[0] ?? ""),
    ),
  };
}

async function smoke(root: string, work: string, options: SmokeOptions): Promise<string[]> {
  const installed = install(root, work, options);
  const issues: string[] = [];
  for (const check of [checkMaps, checkEntries, checkTypes, checkCli, checkMcp]) {
    issues.push(...(await issuesOf(() => check(installed))));
  }
  return issues;
}

/** What the script prints on stderr for the checks' issues, or undefined when there are none. */
export function failureReport(issues: readonly string[]): string | undefined {
  return issues.length === 0
    ? undefined
    : `The packed packages failed the smoke test:\n${issues.map((issue) => `- ${issue}`).join("\n")}\n`;
}

/** Builds every package with the workspace's own script, its output shown as it runs. */
function build(root: string): void {
  const built = spawnSync("pnpm", ["build"], { cwd: root, stdio: "inherit" });
  if (built.error !== undefined || built.status !== 0) {
    throw new SmokeFailure(`pnpm build failed${built.error ? `: ${built.error.message}` : "."}`);
  }
}

async function main(root: string, argv: readonly string[], cwd: string): Promise<number> {
  let work: string | undefined;
  try {
    const options = smokeOptions(argv, cwd);
    build(root);
    work = realpathSync(mkdtempSync(join(tmpdir(), "ledgerlib-smoke-")));
    const report = failureReport(await smoke(root, work, options));
    if (report !== undefined) {
      process.stderr.write(report);
      return 1;
    }
    say("The packed packages passed the smoke test.");
    return 0;
  } catch (error) {
    if (error instanceof SmokeUsage) {
      process.stderr.write(`${error.message}\n`);
      return 2;
    }
    if (!(error instanceof SmokeFailure)) {
      throw error;
    }
    process.stderr.write(`The packed packages failed the smoke test: ${error.message}\n`);
    return 1;
  } finally {
    if (work !== undefined) {
      rmSync(work, { recursive: true, force: true });
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(
    dirname(import.meta.dirname),
    process.argv.slice(2),
    process.env["INIT_CWD"] ?? process.cwd(),
  );
}
