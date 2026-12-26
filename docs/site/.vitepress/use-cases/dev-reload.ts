/*
 * In `docs:dev`, a use case's page renders from its snapshot and journals, which are not imports
 * of the page, so Vite does not know the page depends on them. This Vite plugin marks the page
 * changed when one of them changes, so the page renders again from the new files; the site config
 * turns VitePress's page cache off, which would otherwise hand back the old render. Vite is
 * VitePress's own dependency, not this repository's, so the plugin is typed by the part of Vite's
 * plugin shape it uses.
 */

/** What Vite hands the hook, for a module of the type its module graph holds. */
type HotUpdate<PageModule> = {
  readonly file: string;
  readonly server: {
    readonly moduleGraph: {
      getModulesByFile(file: string): ReadonlySet<PageModule> | undefined;
      invalidateModule(module: PageModule): void;
    };
  };
};

type ReloadPlugin = {
  readonly name: string;
  readonly apply: "serve";
  handleHotUpdate<PageModule>(update: HotUpdate<PageModule>): PageModule[] | undefined;
};

// A file directly in a use case's folder: its journals and its snapshot.
const useCaseData =
  /^(.*[\\/]docs[\\/]site[\\/]use-cases[\\/][^\\/]+)[\\/][^\\/]+\.(?:journal|json)$/;

export function useCaseReload(): ReloadPlugin {
  return {
    name: "ledgerlib-use-case-reload",
    apply: "serve",
    handleHotUpdate({ file, server }) {
      const folder = useCaseData.exec(file)?.[1];
      if (folder === undefined) {
        return undefined;
      }
      const pages = [...(server.moduleGraph.getModulesByFile(`${folder}.md`) ?? [])];
      for (const page of pages) {
        server.moduleGraph.invalidateModule(page);
      }
      return pages;
    },
  };
}
