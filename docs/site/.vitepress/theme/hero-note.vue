<script setup lang="ts">
import { useData } from "vitepress";

const { frontmatter } = useData();
</script>

<template>
  <p v-if="frontmatter.hero?.note" class="hero-note">{{ frontmatter.hero.note }}</p>
</template>

<style scoped>
.hero-note {
  margin-top: 16px;
  max-width: 46ch;
  font-size: 17px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}
</style>
