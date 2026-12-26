<script setup lang="ts">
import type { PluginFacts } from "../trace/trace-types.ts";

defineProps<{ plugin: PluginFacts }>();
</script>

<template>
  <span class="plugin-here">
    <span class="sentence"
      ><template v-for="(piece, at) in plugin.here" :key="at"
        ><code v-if="piece.code">{{ piece.text }}</code
        ><template v-else>{{ piece.text }}</template></template
      ></span
    >
    <span class="facts">
      <template v-for="claim in plugin.claims" :key="claim.keyword">
        <template v-if="claim.directives.length > 0">
          Handed {{ claim.directives.length }} <code>{{ claim.keyword }}</code>
          {{ claim.directives.length === 1 ? "line" : "lines" }}.
        </template>
      </template>
      <template v-for="value in plugin.columns" :key="`${value.column}:${value.row}`">
        Wrote <template v-if="value.text !== null">{{ value.text }}</template
        ><template v-else>a value</template> on {{ value.table }} row {{ value.row }}.
      </template>
      <template v-for="answer in plugin.reports" :key="answer.name">
        Answered {{ answer.rows }} report {{ answer.rows === 1 ? "row" : "rows" }}.
      </template>
      <template v-if="plugin.rules > 0">
        {{ plugin.rules }} {{ plugin.rules === 1 ? "rule" : "rules" }}, no diagnostic found.
      </template>
      <template v-if="plugin.requires.length > 0">
        Runs after {{ plugin.requires.join(", ") }}.
      </template>
    </span>
  </span>
</template>

<style scoped>
.plugin-here {
  display: grid;
  gap: 4px;
}

.facts {
  font-size: 0.86em;
  color: var(--vp-c-text-2);
}
</style>
