<script setup lang="ts">
import { withBase } from "vitepress";
import { data } from "../use-cases/use-cases.data.ts";
</script>

<template>
  <section class="gallery" aria-labelledby="gallery-title">
    <div class="gallery-head">
      <h1 id="gallery-title">Use cases</h1>
      <p>
        Each use case is one way of keeping accounts with ledgerlib: an invented journal, the
        questions you would ask of it, and the commands that answer them. Pick one to go through its
        questions and see which lines of the journal each answer reads.
      </p>
      <p class="covered-note">
        Covered says <b>Fully</b> when ledgerlib answers every question the use case asks, and
        <b>Partly</b> when it answers only some. Each use case ends with what its journal cannot
        answer.
      </p>
    </div>

    <ul class="cards">
      <li v-for="useCase in data" :key="useCase.slug">
        <a class="card" :href="withBase(`/use-cases/${useCase.slug}`)">
          <span class="card-title">{{ useCase.title }}</span>
          <span class="card-summary" v-html="useCase.summaryHtml"></span>
          <span class="card-meta">
            <span class="commands">
              <code v-for="command in useCase.commands" :key="command">{{ command }}</code>
            </span>
            <span class="covered" :class="`covered-${useCase.covered.toLowerCase()}`"
              >Covered: {{ useCase.covered }}</span
            >
          </span>
          <span v-if="useCase.cannotAnswerHtml !== null" class="card-limit"
            ><b>Cannot answer:</b> <span v-html="useCase.cannotAnswerHtml"></span
          ></span>
        </a>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.gallery {
  padding: clamp(32px, 6vw, 72px) 24px 72px;
  color: var(--vp-c-text-1);
}

.gallery > * {
  max-width: 1152px;
  margin-left: auto;
  margin-right: auto;
}

@media (min-width: 640px) {
  .gallery {
    padding-left: 48px;
    padding-right: 48px;
  }
}

@media (min-width: 960px) {
  .gallery {
    padding-left: 64px;
    padding-right: 64px;
  }
}

.gallery-head {
  display: grid;
  gap: 12px;
  margin-bottom: 40px;
}

h1 {
  margin: 0;
  font-size: clamp(32px, 4.4vw, 48px);
  line-height: 1.1;
  font-weight: 650;
  letter-spacing: -0.024em;
}

.gallery-head p {
  margin: 0;
  font-size: 18px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  max-width: 62ch;
}

.gallery-head .covered-note {
  font-size: 15px;
}

.gallery-head b {
  color: var(--vp-c-text-1);
  font-weight: 600;
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 20px;
  margin: 0 auto;
  padding: 0;
  list-style: none;
}

.card {
  display: grid;
  gap: 10px;
  align-content: start;
  height: 100%;
  padding: 22px 24px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  background: var(--vp-c-bg-soft);
  color: inherit;
  text-decoration: none;
  transition: border-color 140ms ease;
}

.card:hover,
.card:focus-visible {
  border-color: var(--vp-c-brand-1);
}

.card:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.card-title {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.card-summary {
  color: var(--vp-c-text-2);
  line-height: 1.6;
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 6px;
}

.card-limit {
  padding-top: 10px;
  border-top: 1px solid var(--vp-c-divider);
  font-size: 14px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
}

.card-limit b {
  color: var(--vp-c-text-1);
  font-weight: 600;
}

.commands {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

code {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
}

.covered {
  font-size: 13px;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: 999px;
}

.covered-fully {
  background: var(--vp-c-success-soft);
  color: var(--vp-c-success-1);
}

.covered-partly {
  background: var(--vp-c-warning-soft);
  color: var(--vp-c-warning-1);
}
</style>
