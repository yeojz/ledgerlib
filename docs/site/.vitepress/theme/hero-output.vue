<script setup lang="ts">
import { data } from "../trace/trace.data.ts";
</script>

<template>
  <figure class="hero-output">
    <pre><span class="command">$ ledgerlib balance -V {{ data.file }}</span>
{{ data.reports.market.output.replace(/\n$/, "") }}</pre>
    <figcaption class="visually-hidden">
      A market-value balance of the journal followed below, as the command-line tool prints it.
    </figcaption>
  </figure>
</template>

<style scoped>
.hero-output {
  margin: 0;
  background: var(--vp-c-bg-soft);
  border-radius: 16px;
  padding: 22px 26px;
  overflow-x: auto;
  max-width: 100%;
}

pre {
  margin: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--vp-c-text-1);
}

.command {
  color: var(--vp-c-text-2);
  /* The command may wrap on a narrow screen; the printed output keeps its columns. */
  white-space: pre-wrap;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
