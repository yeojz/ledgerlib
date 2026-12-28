/*
 * The published packages' manifests: one version for all of them, every dependency on another of
 * them exact, and one copy of the core in an install. A library takes the core as a peer, so it uses
 * the copy the program or project installed; a program supplies that copy as a dependency of its own.
 * The store holds nothing the core's identity matters to, so it names no package of ours, and the
 * packages that use it take it as a dependency. Each names the repository and the folder it is
 * built from, which npm's provenance check matches against the repository the publish runs in. Each
 * says on npm that ledgerlib is a double-entry, plain-text accounting system, based on a subset of
 * ledger-cli's journal syntax.
 * The package with the plain name ledgerlib only runs the command-line tool, so it needs that one
 * package at its own version: npx fetches a new tool only when the version it runs has changed.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Manifest = {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly keywords?: readonly string[];
  readonly private?: boolean;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly sideEffects?: unknown;
  readonly engines?: Readonly<Record<string, string>>;
  readonly repository?: unknown;
  readonly homepage?: unknown;
  readonly bugs?: unknown;
  readonly files?: readonly string[];
  readonly bin?: Readonly<Record<string, string>>;
};

const packagesFolder = join(import.meta.dirname, "..", "packages");
const folders: ReadonlyMap<Manifest, string> = new Map(
  readdirSync(packagesFolder).map((folder) => [
    JSON.parse(readFileSync(join(packagesFolder, folder, "package.json"), "utf8")) as Manifest,
    folder,
  ]),
);
const published = [...folders.keys()].filter((manifest) => manifest.private !== true);
const repository = "https://github.com/yeojz/ledgerlib";
const identity =
  "a double-entry, plain-text accounting system in TypeScript, based on a documented subset of [ledger-cli](https://ledger-cli.org)'s journal syntax, with extensions of its own.";
const workspace = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
) as Manifest;
const core = "@ledgerlib/core";
const libraries = ["@ledgerlib/plugins", "@ledgerlib/orchestrator", "@ledgerlib/fs-node"];
const programs = ["@ledgerlib/cli", "@ledgerlib/mcp"];
const store = "@ledgerlib/store";
const storeUsers = ["@ledgerlib/orchestrator", "@ledgerlib/fs-node", "@ledgerlib/cli"];
const plainName = "ledgerlib";
const nodeOnly = ["@ledgerlib/cli", "@ledgerlib/mcp", "@ledgerlib/fs-node", plainName];
const runtimeNeutral = [core, store, "@ledgerlib/plugins", "@ledgerlib/orchestrator"];

function manifestOf(name: string): Manifest {
  const manifest = published.find((candidate) => candidate.name === name);
  if (manifest === undefined) {
    throw new Error(`No published package is named ${name}.`);
  }
  return manifest;
}

describe("the published packages", () => {
  it("are the core, the store, the libraries, the programs and the plain name", () => {
    expect(published.map((manifest) => manifest.name).toSorted()).toEqual(
      [core, store, ...libraries, ...programs, plainName].toSorted(),
    );
  });

  it.each(nodeOnly)("%s declares the Node version the workspace builds and tests on", (name) => {
    expect(manifestOf(name).engines).toEqual({ node: workspace.engines?.["node"] });
  });

  // An engines field would make a browser or edge build that checks it refuse these packages.
  it.each(runtimeNeutral)(
    "%s declares no engines, since it runs on any JavaScript runtime",
    (name) => {
      expect(manifestOf(name).engines).toBeUndefined();
    },
  );

  it("are each either Node-only or runtime-neutral", () => {
    expect(published.map((manifest) => manifest.name).toSorted()).toEqual(
      [...nodeOnly, ...runtimeNeutral].toSorted(),
    );
  });

  it.each(published.map((manifest) => [manifest.name, manifest] as const))(
    "%s names the repository and the folder it is published from, and where to report a bug",
    (_name, manifest) => {
      const folder = `packages/${folders.get(manifest)}`;
      expect(manifest.repository).toEqual({
        type: "git",
        url: `git+${repository}.git`,
        directory: folder,
      });
      expect(manifest.homepage).toBe(`${repository}/tree/main/${folder}#readme`);
      expect(manifest.bugs).toEqual({ url: `${repository}/issues` });
    },
  );

  // tsc writes a declaration map beside each declaration for go-to-definition in the workspace; it
  // points at a source file the tarball does not hold, so only the declarations are published.
  it.each(
    published
      .filter((manifest) => manifest.name !== plainName)
      .map((manifest) => [manifest.name, manifest] as const),
  )(
    "%s publishes its dist folder without the declaration maps, and its NOTICE",
    (_name, manifest) => {
      expect(manifest.files).toEqual(["dist", "!dist/**/*.d.ts.map", "NOTICE"]);
    },
  );

  it("give the plain name one file, which runs the command-line tool, and nothing else to install", () => {
    const manifest = manifestOf(plainName);
    expect(manifest.files).toEqual(["bin.js", "NOTICE"]);
    expect(manifest.bin).toEqual({ ledgerlib: "./bin.js" });
    expect(manifest.dependencies).toEqual({ "@ledgerlib/cli": "workspace:*" });
    expect(manifestOf("@ledgerlib/cli").bin).toEqual({ ledgerlib: "./dist/bin.js" });
  });

  it.each(published.map((manifest) => [manifest.name, manifest] as const))(
    "%s can be found on npm as plain-text accounting for ledger-cli journals",
    (_name, manifest) => {
      expect(manifest.description).toContain(
        "ledgerlib, a double-entry, plain-text accounting system in TypeScript, based on a subset of ledger-cli's journal syntax",
      );
      expect(manifest.keywords).toEqual(
        expect.arrayContaining(["accounting", "ledger-cli", "plain-text-accounting"]),
      );
      expect(manifest.keywords).toEqual([...new Set(manifest.keywords)].toSorted());
    },
  );

  it.each(published.map((manifest) => [manifest.name, manifest] as const))(
    "%s says in its README what ledgerlib is, in the words the repository's README opens with",
    (_name, manifest) => {
      const folder = join(packagesFolder, folders.get(manifest) ?? "");
      expect(readFileSync(join(folder, "README.md"), "utf8")).toContain(`, ${identity} `);
      expect(readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8")).toContain(
        `\nledgerlib is ${identity} `,
      );
    },
  );

  it("share one version", () => {
    expect(new Set(published.map((manifest) => manifest.version)).size).toBe(1);
  });

  it("depend on each other at the exact version they are published with", () => {
    const names = new Set(published.map((manifest) => manifest.name));
    for (const manifest of published) {
      for (const field of ["dependencies", "peerDependencies", "devDependencies"] as const) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (names.has(name)) {
            expect(range, `${manifest.name} ${field} ${name}`).toBe("workspace:*");
          }
        }
      }
    }
  });

  it.each(libraries)(
    "%s takes the core as a peer, and installs it only to build and test",
    (name) => {
      const manifest = manifestOf(name);
      expect(manifest.peerDependencies?.[core]).toBe("workspace:*");
      expect(manifest.devDependencies?.[core]).toBe("workspace:*");
      expect(manifest.dependencies?.[core]).toBeUndefined();
    },
  );

  it("let a bundler keep the core's claim to be the one copy, which its tables make as they load", () => {
    expect([undefined, true]).toContain(manifestOf(core).sideEffects);
  });

  it.each(programs)("%s supplies the copy of the core its libraries share", (name) => {
    const manifest = manifestOf(name);
    expect(manifest.dependencies?.[core]).toBe("workspace:*");
    expect(manifest.peerDependencies?.[core]).toBeUndefined();
  });

  it("name the core nowhere but in their dependencies, peers and development dependencies", () => {
    for (const manifest of published) {
      const fields = Object.entries(manifest as Readonly<Record<string, unknown>>).filter(
        ([field, value]) =>
          !["dependencies", "peerDependencies", "devDependencies", "name"].includes(field) &&
          JSON.stringify(value).includes(core),
      );
      expect(
        fields.map(([field]) => field),
        manifest.name,
      ).toEqual([]);
    }
  });

  it("give the store no package of theirs, the core included", () => {
    const names = new Set(published.map((manifest) => manifest.name));
    const manifest = manifestOf(store);
    for (const field of ["dependencies", "peerDependencies", "devDependencies"] as const) {
      expect(
        Object.keys(manifest[field] ?? {}).filter((name) => names.has(name)),
        field,
      ).toEqual([]);
    }
  });

  it.each(storeUsers)("%s takes the store as a dependency, never a peer", (name) => {
    const manifest = manifestOf(name);
    expect(manifest.dependencies?.[store]).toBe("workspace:*");
    expect(manifest.peerDependencies?.[store]).toBeUndefined();
  });

  it("take no other package of theirs as a peer", () => {
    for (const manifest of published) {
      expect(Object.keys(manifest.peerDependencies ?? {}), manifest.name).toEqual(
        libraries.includes(manifest.name) ? [core] : [],
      );
    }
  });
});
