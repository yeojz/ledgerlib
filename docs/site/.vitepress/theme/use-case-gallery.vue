<script setup lang="ts">
import { withBase } from "vitepress";
import { data } from "../use-cases/use-cases.data.ts";

const featured = data.find((useCase) => useCase.slug === "everyday-ledger");
const firstQuestion = featured?.questions[0];
const groups = [
  { title: "Personal", slugs: ["dinner-with-friends", "travel-currencies", "investments"] },
  { title: "Household", slugs: ["shared-expenses", "subscriptions", "monthly-budget", "mortgage"] },
].map(({ title, slugs }) => ({
  title,
  cases: slugs.flatMap((slug) => data.filter((useCase) => useCase.slug === slug)),
}));
</script>

<template>
  <main class="gallery">
    <header class="gallery-head">
      <h1>Keeping accounts in everyday life</h1>
      <p>
        See who still owes you, where last month's money went, or which bill cost more than
        expected. Each example starts with a question and shows the report and journal behind the
        answer.
      </p>
    </header>

    <section v-if="featured && firstQuestion" class="featured" aria-labelledby="featured-title">
      <div class="featured-story">
        <h2 id="featured-title">See where your money went</h2>
        <p>
          Follow a household's rent and groceries from journal entries to a spending report, then
          see what's left on the card.
        </p>
        <a class="featured-link" :href="withBase(`/use-cases/${featured.slug}`)">
          Explore the everyday ledger <span aria-hidden="true">→</span>
        </a>
      </div>
      <div class="featured-answer">
        <h3>{{ firstQuestion.heading }}</h3>
        <p v-html="firstQuestion.captionHtml"></p>
      </div>
    </section>

    <section v-for="group in groups" :key="group.title" class="case-group">
      <h2>{{ group.title }}</h2>
      <ul class="cards">
        <li v-for="useCase in group.cases" :key="useCase.slug">
          <a class="card" :href="withBase(`/use-cases/${useCase.slug}`)">
            <span class="card-title">{{ useCase.title }}</span>
            <span class="card-summary" v-html="useCase.summaryHtml"></span>
            <span class="card-arrow" aria-hidden="true">→</span>
          </a>
        </li>
      </ul>
    </section>

    <p class="start">
      Ready to record something of your own?
      <a :href="withBase('/guide/getting-started')">Write your first journal</a>.
    </p>
  </main>
</template>

<style scoped>
.gallery {
  display: grid;
  gap: clamp(32px, 5vw, 56px);
  max-width: 1248px;
  margin: 0 auto;
  padding: clamp(40px, 7vw, 88px) clamp(24px, 6vw, 80px) 72px;
}

.gallery-head {
  display: grid;
  gap: 16px;
}

h1,
h2,
h3,
p {
  margin: 0;
}

h1 {
  max-width: 18ch;
  font-size: clamp(38px, 6.4vw, 72px);
  line-height: 1.02;
  font-weight: 650;
  letter-spacing: -0.044em;
}

.gallery-head p {
  max-width: 58ch;
  color: var(--vp-c-text-2);
  font-size: clamp(17px, 2vw, 20px);
  line-height: 1.6;
}

.featured {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
  gap: clamp(20px, 4vw, 48px);
  align-items: center;
  padding: clamp(22px, 4vw, 48px);
  border: 1px solid var(--vp-c-divider);
  border-radius: 20px;
  background: var(--vp-c-bg-soft);
}

.featured-story {
  display: grid;
  justify-items: start;
  gap: 12px;
}

.featured-story h2 {
  font-size: clamp(26px, 3.6vw, 42px);
  line-height: 1.1;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.featured-story p,
.featured-answer p {
  color: var(--vp-c-text-2);
  line-height: 1.6;
}

.featured-link {
  margin-top: 4px;
  padding: 8px 14px;
  border-radius: 8px;
  background: var(--vp-button-brand-bg);
  color: var(--vp-button-brand-text);
  font-weight: 600;
}

.featured-link:hover {
  background: var(--vp-button-brand-hover-bg);
}

.featured-answer {
  display: grid;
  gap: 8px;
  padding: clamp(16px, 3vw, 28px);
  border-radius: 12px;
  background: var(--vp-c-bg);
  box-shadow: var(--ll-shadow);
}

.featured-answer h3 {
  font-size: 15px;
  font-weight: 600;
}

.featured-answer :deep(strong) {
  color: var(--vp-c-text-1);
}

.case-group {
  display: grid;
  gap: 16px;
}

.case-group h2 {
  font-size: clamp(22px, 3vw, 30px);
  font-weight: 650;
  letter-spacing: -0.025em;
}

.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px 16px;
  align-content: start;
  height: 100%;
  padding: 18px 20px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  color: inherit;
}

.card:hover {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-bg-soft);
}

.card-title {
  font-size: 18px;
  font-weight: 600;
}

.card-arrow {
  grid-area: 1 / 2;
  color: var(--vp-c-brand-1);
}

.card-summary {
  grid-column: 1;
  color: var(--vp-c-text-2);
  line-height: 1.5;
}

.start {
  padding-top: 18px;
  border-top: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
}

.start a {
  color: var(--vp-c-brand-1);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.gallery a:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 3px;
}

@media (max-width: 640px) {
  .featured,
  .cards {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
