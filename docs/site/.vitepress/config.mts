import { defineConfig } from "vitepress";
import { pageLinks } from "./page-links.ts";
import { useCaseReload } from "./use-cases/dev-reload.ts";
import { useCaseBlocks } from "./use-cases/render.ts";
import { useCaseSourceReload } from "./use-cases/source-reload.ts";
import { useCaseSlugs, useCasesDirectory } from "./use-cases/use-case-files.ts";

const plugins = [
  "commodities",
  "accounts",
  "balancing",
  "budget",
  "journal-references",
  "prices",
  "balance",
  "register",
  "lots",
  "instruments",
  "tags",
  "uuid",
  "format",
  "print",
];

export default defineConfig({
  title: "ledgerlib",
  description:
    "A TypeScript toolkit for plain-text accounting journals in a documented subset of ledger-cli syntax.",
  cleanUrls: true,
  // Links between pages, and a page's run and journal blocks shown from its snapshot and journals.
  // docs:dev keeps rendered pages by their text unless the cache is off; a build caches regardless.
  markdown: {
    config: (markdown) => {
      markdown.use(pageLinks);
      useCaseBlocks(markdown);
    },
    cache: false,
  },
  // A use case's source is read by the explorer's route, `use-cases/[slug].md`, not built as a page.
  srcExclude: useCaseSlugs(useCasesDirectory).map((slug) => `use-cases/${slug}.md`),
  // docs:dev renders a page again when its snapshot or journal changes, and reloads the browser
  // when a use case's source changes, since VitePress would show the source as the explorer's page.
  vite: { plugins: [useCaseReload(), useCaseSourceReload(useCasesDirectory)] },
  transformPageData(pageData) {
    const { title, summary } = pageData.params ?? {};
    if (typeof title === "string" && typeof summary === "string") {
      pageData.title = title;
      pageData.description = summary;
    }
  },
  // Marks that a script runs, so the landing page's trace shows one stage at a time only then.
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/ledgerlib.svg" }],
    ["script", {}, "document.documentElement.classList.add('js')"],
  ],
  themeConfig: {
    // The site title beside it names the project, so the logo needs no text of its own.
    logo: { src: "/ledgerlib.svg", alt: "" },
    outline: "deep",
    nav: [
      {
        text: "Getting started",
        link: "/guide/getting-started",
        activeMatch: "^/(guide|features|extensions|orchestrator|plugins|reference)/",
      },
      { text: "Use cases", link: "/use-cases/" },
      { text: "Commands", link: "/commands/", activeMatch: "^/commands/" },
      { text: "Source", link: "https://github.com/yeojz/ledgerlib" },
    ],
    sidebar: [
      {
        text: "Getting started",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "Journal syntax", link: "/guide/journal-syntax" },
        ],
      },
      {
        text: "Basic features",
        items: [
          { text: "Overview", link: "/features/" },
          { text: "Transactions", link: "/features/transactions" },
          { text: "Balancing", link: "/features/balancing" },
          { text: "Accounts", link: "/features/accounts" },
          { text: "Commodities and amounts", link: "/features/commodities" },
          { text: "Prices", link: "/features/prices" },
          { text: "Valuation", link: "/features/valuation" },
          { text: "Periods", link: "/features/periods" },
          { text: "Filters and sorting", link: "/features/filters" },
          { text: "Costs", link: "/features/costs" },
          { text: "Lot prices", link: "/features/lot-prices" },
          { text: "Mistakes in a journal", link: "/features/mistakes" },
          { text: "Include lines", link: "/features/include" },
          { text: "Periodic transactions", link: "/features/periodic-transactions" },
        ],
      },
      {
        text: "ledgerlib extensions",
        items: [
          { text: "Overview", link: "/extensions/" },
          { text: "Journal sets", link: "/extensions/journal-sets" },
          { text: "Journal references", link: "/extensions/journal-references" },
          { text: "Frontmatter", link: "/extensions/frontmatter" },
          { text: "Rule severities", link: "/extensions/rule-severities" },
          { text: "Plugin options", link: "/extensions/plugin-options" },
          { text: "Lot booking", link: "/extensions/booking" },
          { text: "Dated instruments", link: "/extensions/instruments" },
        ],
      },
      {
        text: "In a program",
        items: [
          { text: "Overview", link: "/orchestrator/" },
          { text: "Reading", link: "/orchestrator/reading" },
          { text: "Writing", link: "/orchestrator/writing" },
          { text: "Journal stores", link: "/orchestrator/stores" },
          { text: "In a browser", link: "/orchestrator/browser" },
        ],
      },
      {
        text: "Plugins",
        items: [
          { text: "Overview", link: "/plugins/" },
          ...plugins.map((name) => ({ text: name, link: `/plugins/${name}` })),
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Overview", link: "/reference/" },
          { text: "Diagnostics", link: "/reference/diagnostics" },
          { text: "Config", link: "/reference/configuration" },
          { text: "Composing plugins", link: "/reference/composing-plugins" },
          { text: "Importing plugins", link: "/reference/importing-plugins" },
          { text: "Writing a plugin", link: "/reference/writing-a-plugin" },
          { text: "The tables", link: "/reference/tables" },
          { text: "The response", link: "/reference/response" },
          { text: "Compatibility with ledger", link: "/reference/compatibility" },
        ],
      },
      {
        text: "Commands",
        items: [
          { text: "Overview", link: "/commands/" },
          { text: "format", link: "/commands/format" },
          { text: "balance", link: "/commands/balance" },
          { text: "register", link: "/commands/register" },
          { text: "budget", link: "/commands/budget" },
          { text: "lots", link: "/commands/lots" },
          { text: "instruments", link: "/commands/instruments" },
          { text: "transactions", link: "/commands/transactions" },
          { text: "print", link: "/commands/print" },
          { text: "uuid", link: "/commands/uuid" },
          { text: "plugins", link: "/commands/plugins" },
          {
            text: "MCP server",
            link: "/commands/mcp-server",
            items: [
              { text: "Reading reports", link: "/commands/mcp-server/reading" },
              { text: "Writing to a journal", link: "/commands/mcp-server/writing" },
            ],
          },
        ],
      },
    ],
  },
});
