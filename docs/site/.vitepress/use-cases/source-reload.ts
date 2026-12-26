/*
 * In `docs:dev`, VitePress treats any changed Markdown file as a page and sends the browser its
 * page data for the path the file names. A use case's source names the same path as its explorer
 * page, `use-cases/<slug>.md`, so an edit to it would replace the explorer's page data with the
 * source's. This Vite plugin reloads the browser instead, which builds the explorer again from the
 * data loader's fresh data. A journal or snapshot is not Markdown, and the loader's watch list
 * carries its changes. Vite is VitePress's own dependency, not this repository's, so the plugin is
 * typed by the part of Vite's plugin shape it uses.
 */
import { join } from "node:path";

type HotUpdate = {
  readonly file: string;
  readonly server: { readonly ws: { send(message: { readonly type: "full-reload" }): void } };
};

type ReloadPlugin = {
  readonly name: string;
  readonly apply: "serve";
  handleHotUpdate(update: HotUpdate): [] | undefined;
};

/** Reloads the browser when a use case's source, directly in `directory`, changes. */
export function useCaseSourceReload(directory: string): ReloadPlugin {
  return {
    name: "ledgerlib-use-case-source-reload",
    apply: "serve",
    handleHotUpdate({ file, server }) {
      const name = file.slice(join(directory, "/").length);
      const source =
        file.startsWith(join(directory, "/")) && /^[^/\\[]+\.md$/.test(name) && name !== "index.md";
      if (!source) {
        return undefined;
      }
      server.ws.send({ type: "full-reload" });
      return [];
    },
  };
}
