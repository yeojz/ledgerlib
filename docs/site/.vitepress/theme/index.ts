import { defineAsyncComponent, h } from "vue";
import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import HeroNote from "./hero-note.vue";
import "./style.css";

// Only the landing page shows these, so other pages do not load them or the trace's data.
const HeroOutput = defineAsyncComponent(() => import("./hero-output.vue"));
const JournalTrace = defineAsyncComponent(() => import("./journal-trace.vue"));
// Only the use cases' gallery and explorer pages show these, and the use cases' data with them.
const UseCaseGallery = defineAsyncComponent(() => import("./use-case-gallery.vue"));
const UseCaseExplorer = defineAsyncComponent(() => import("./use-case-explorer.vue"));

/** The default theme, with the landing page's hero pieces and trace, and the use cases' pages. */
const theme: Theme = {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "home-hero-info-after": () => h(HeroNote),
      "home-hero-image": () => h(HeroOutput),
    }),
  enhanceApp({ app }) {
    app.component("JournalTrace", JournalTrace);
    app.component("UseCaseGallery", UseCaseGallery);
    app.component("UseCaseExplorer", UseCaseExplorer);
  },
};

export default theme;
