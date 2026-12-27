<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useData, withBase } from "vitepress";
import { movedTo } from "../trace/trace-links.ts";
import {
  activeRow as activeOf,
  announcement,
  litLinesOf,
  litOf,
  movedQuestion,
  outputSegments,
  rowMove,
  rowStop,
  toggledPin,
  type OutputSegment,
  type RowState,
} from "../use-cases/explorer.ts";
import { data } from "../use-cases/use-cases.data.ts";
import type { ExplorerJournal, ExplorerQuestion, UseCaseData } from "../use-cases/use-case-data.ts";

const { params } = useData();

// The route always gives a slug. In docs:dev, an edited source's page data briefly takes the
// page's place, with no slug, until the browser reloads; the explorer shows nothing meanwhile.
const useCase = computed((): UseCaseData | undefined => {
  const slug: unknown = params.value?.slug;
  if (slug === undefined) {
    return undefined;
  }
  const found = data.find((item) => item.slug === slug);
  if (found === undefined) {
    throw new Error(`No use case has the slug ${String(slug)}.`);
  }
  return found;
});

const chosen = ref(0);
const announced = ref("");
const journalBox = ref<HTMLElement | null>(null);

const reportQuestions = computed(
  () => useCase.value?.questions.filter((item) => item.section === "Questions") ?? [],
);
const troubleshooting = computed(() =>
  (useCase.value?.questions ?? [])
    .filter((item) => item.section === "Troubleshooting")
    .map((item) => ({
      ...item,
      journalLines: journalOf(item.file)?.lines ?? [],
      litLines: litLinesOf(item),
    })),
);
const reportJournals = computed(
  () =>
    useCase.value?.journals.filter((journal) =>
      reportQuestions.value.some((item) => item.file === journal.file),
    ) ?? [],
);
const question = computed(() => reportQuestions.value[chosen.value]);

function journalOf(file: string): ExplorerJournal | undefined {
  return useCase.value?.journals.find((journal) => journal.file === file);
}
// A report row of the output is shown by pointing at it or focusing it, and pinned by choosing it;
// with none shown, the whole run's lines read are lit.
const noRow: RowState = { hovered: null, focused: null, pinned: null };
const rows = ref<RowState>(noRow);
const activeRow = computed(() => activeOf(rows.value));

const lit = computed(() =>
  question.value === undefined ? new Set<number>() : litOf(question.value, activeRow.value),
);

const highlightedLines = computed(() => {
  const journal = question.value === undefined ? undefined : journalOf(question.value.file);
  return (
    journal?.lines.flatMap((text, index) => {
      const number = index + 1;
      return lit.value.has(number) ? [{ number, text }] : [];
    }) ?? []
  );
});

// The output's rows take a role, a label and tab stops only once a script runs to work them.
const mounted = ref(false);

function segmentsOf(item: ExplorerQuestion): readonly OutputSegment[] {
  return outputSegments(item.output, item.rows);
}

function clearRows(): void {
  rows.value = noRow;
}

// The page loads its explorer after the router has looked for a link's anchor, such as the
// compatibility page's link to Differences from ledger, so the explorer scrolls to it itself.
function scrollToAnchor(): void {
  void nextTick(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id !== "") {
      document.getElementById(id)?.scrollIntoView();
    }
  });
}

onMounted(() => {
  mounted.value = true;
  scrollToAnchor();
});

watch(
  () => useCase.value?.slug,
  () => {
    chosen.value = 0;
    announced.value = "";
    clearRows();
    scrollToAnchor();
  },
);

/** What a screen reader hears for a row: its text and the lines it lights. */
function announceRow(segment: OutputSegment): void {
  const shown = question.value;
  const row = segment.row === null ? undefined : shown?.rows[segment.row];
  if (shown !== undefined && row !== undefined) {
    announced.value = announcement({
      heading: segment.text.trim().replace(/\s+/g, " "),
      file: shown.file,
      lines: row.lines,
    });
  }
}

function onRowFocus(segment: OutputSegment): void {
  rows.value = { ...rows.value, focused: segment.row };
  announceRow(segment);
}

function pinRow(event: MouseEvent | KeyboardEvent, segment: OutputSegment): void {
  if (segment.row === null) {
    return;
  }
  rows.value = toggledPin(rows.value, segment.row, event.type === "keydown" ? "key" : "pointer");
  announceRow(segment);
  const panel =
    event.currentTarget instanceof HTMLElement ? event.currentTarget.closest(".panel") : null;
  if (panel === null || rows.value.pinned === null) {
    return;
  }
  void nextTick(() => {
    const evidence = panel.querySelector(".mobile-evidence");
    if (evidence?.getClientRects().length) {
      evidence.scrollIntoView({ block: "nearest" });
    }
  });
}

function onRowKey(event: KeyboardEvent, segment: OutputSegment): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    pinRow(event, segment);
    return;
  }
  const move = rowMove(event.key);
  const group =
    event.currentTarget instanceof HTMLElement ? event.currentTarget.closest("pre") : null;
  if (move === undefined || group === null || segment.row === null) {
    return;
  }
  event.preventDefault();
  const items = [...group.querySelectorAll<HTMLElement>("[data-row]")];
  const keys = items.map((item) => ({
    key: item.dataset["row"] ?? "",
    line: Number(item.dataset["row"]),
  }));
  const to = movedTo(keys, String(segment.row), move);
  items.find((item) => item.dataset["row"] === to)?.focus();
}

function tabId(index: number): string {
  return `use-case-question-${String(index)}`;
}

function panelId(index: number): string {
  return `use-case-panel-${String(index)}`;
}

function choose(index: number): void {
  chosen.value = index;
  clearRows();
  const next = reportQuestions.value[index];
  announced.value = next === undefined ? "" : announcement(next);
}

function onKey(event: KeyboardEvent): void {
  const count = reportQuestions.value.length;
  const next = count === 0 ? undefined : movedQuestion(chosen.value, event.key, count);
  if (next !== undefined) {
    event.preventDefault();
    choose(next);
    void nextTick(() => document.getElementById(tabId(next))?.focus());
  }
}

// The first lit line is scrolled into the shown journal's box, unless the reader is in it or over
// it: scrolling under the pointer would move the text they are reading.
watch([chosen, activeRow], () => {
  void nextTick(() => {
    const box = journalBox.value?.querySelector<HTMLElement>(".journal.is-active .source") ?? null;
    if (box === null || box.contains(document.activeElement) || box.matches(":hover")) {
      return;
    }
    const first = box.querySelector<HTMLElement>(".is-lit");
    box.scrollTop = first === null ? 0 : Math.max(0, first.offsetTop - box.clientHeight / 4);
  });
});
</script>

<template>
  <article v-if="useCase !== undefined" class="use-case" aria-labelledby="use-case-title">
    <header class="use-case-head">
      <p class="crumb"><a :href="withBase('/use-cases/')">Use cases</a></p>
      <h1 id="use-case-title">{{ useCase.title }}</h1>
      <p class="summary" v-html="useCase.summaryHtml"></p>
      <section v-if="reportQuestions[0]" class="lead-answer" aria-labelledby="main-question">
        <h2 id="main-question" v-html="reportQuestions[0].headingHtml"></h2>
        <p class="caption" v-html="reportQuestions[0].captionHtml"></p>
      </section>
    </header>

    <div class="explorer">
      <div class="explorer-questions">
        <div
          class="tabs"
          role="tablist"
          aria-label="Main report and follow-up questions"
          @keydown="onKey"
        >
          <button
            v-for="(item, index) in reportQuestions"
            :id="tabId(index)"
            :key="item.id"
            type="button"
            role="tab"
            :aria-selected="index === chosen"
            :aria-controls="panelId(index)"
            :tabindex="index === chosen ? 0 : -1"
            :class="{ 'is-active': index === chosen }"
            @click="choose(index)"
          >
            <span v-if="index === 0">Main report</span>
            <span v-else v-html="item.headingHtml"></span>
          </button>
        </div>

        <div
          v-for="(item, index) in reportQuestions"
          :id="panelId(index)"
          :key="item.id"
          class="panel"
          :class="{ 'is-active': index === chosen }"
          role="tabpanel"
          :aria-labelledby="tabId(index)"
          tabindex="0"
        >
          <h3 v-if="index > 0" class="panel-title" v-html="item.headingHtml"></h3>
          <p v-if="index > 0" class="caption" v-html="item.captionHtml"></p>
          <p v-if="mounted && item.rows.length > 0" class="report-help">
            Select a report row to see the journal lines behind it.
          </p>
          <div class="terminal">
            <pre
              class="output"
              :aria-label="
                mounted && item.rows.length > 0
                  ? 'Output: choose a row to light the lines it read'
                  : undefined
              "
              :role="mounted && item.rows.length > 0 ? 'group' : undefined"
              @mouseleave="rows = { ...rows, hovered: null }"
            ><code><template
              v-for="(segment, at) in segmentsOf(item)"
              :key="at"
            ><span
              v-if="segment.row !== null"
              class="output-row"
              :class="{ 'is-active': index === chosen && segment.row === activeRow, 'is-pinned': index === chosen && segment.row === rows.pinned }"
              :data-row="segment.row"
              :tabindex="mounted ? (index === chosen ? rowStop(segment.row, rows.pinned) : -1) : undefined"
              @mouseenter="rows = { ...rows, hovered: segment.row }"
              @focus="onRowFocus(segment)"
              @blur="rows = { ...rows, focused: null }"
              @click="pinRow($event, segment)"
              @keydown="onRowKey($event, segment)"
            >{{ segment.text }}</span><span v-else class="output-rest">{{ segment.text }}</span>{{ at + 1 < segmentsOf(item).length ? "\n" : "" }}</template></code></pre>
          </div>
          <div v-if="index === chosen && activeRow !== null" class="mobile-evidence">
            <p class="evidence-title">Journal lines for this row</p>
            <div v-if="highlightedLines.length > 0" :key="activeRow" class="source evidence-lines">
              <div v-for="line in highlightedLines" :key="line.number" class="source-line is-lit">
                <span class="line-number" aria-hidden="true">{{ line.number }}</span
                ><span class="line-text">{{ line.text || " " }}</span>
              </div>
            </div>
            <p v-else class="report-help">This row has no matching journal lines.</p>
          </div>
          <p class="mobile-journal-link">
            <a :href="`#use-case-file-${item.file}`">View the full journal</a>
          </p>
          <details class="run-command">
            <summary>Command to run</summary>
            <pre class="command"><code>{{ item.command }}</code></pre>
          </details>
        </div>
        <p class="visually-hidden" aria-live="polite">{{ announced }}</p>
      </div>

      <div ref="journalBox" class="explorer-journal">
        <section
          v-for="journal in reportJournals"
          :key="journal.file"
          class="journal"
          :class="{ 'is-active': journal.file === question?.file }"
          :aria-labelledby="`use-case-file-${journal.file}`"
        >
          <h2 :id="`use-case-file-${journal.file}`" class="journal-title">
            Journal <code>{{ journal.file }}</code>
          </h2>
          <p
            v-if="journal.captionHtml !== null"
            class="journal-caption"
            v-html="journal.captionHtml"
          ></p>
          <div class="source">
            <div
              v-for="(line, at) in journal.lines"
              :key="at"
              class="source-line"
              :class="{ 'is-lit': journal.file === question?.file && lit.has(at + 1) }"
            >
              <span class="line-number" aria-hidden="true">{{ at + 1 }}</span
              ><span class="line-text">{{ line === "" ? " " : line }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>

    <section v-if="troubleshooting.length > 0" class="notes" aria-labelledby="troubleshooting">
      <h2 id="troubleshooting">Troubleshooting</h2>
      <details v-for="item in troubleshooting" :key="item.id" class="diagnostic">
        <summary v-html="item.headingHtml"></summary>
        <div class="diagnostic-body">
          <p class="caption" v-html="item.captionHtml"></p>
          <div class="terminal">
            <pre class="command"><code>{{ item.command }}</code></pre>
            <pre class="output"><code>{{ item.output.join("\n") }}</code></pre>
          </div>
          <p v-if="item.status !== 0" class="status">
            The command ends with exit status {{ item.status }}.
          </p>
          <details class="run-command">
            <summary>View {{ item.file }}</summary>
            <div class="source diagnostic-source">
              <div
                v-for="(line, index) in item.journalLines"
                :key="index"
                class="source-line"
                :class="{ 'is-lit': item.litLines.has(index + 1) }"
              >
                <span class="line-number" aria-hidden="true">{{ index + 1 }}</span
                ><span class="line-text">{{ line || " " }}</span>
              </div>
            </div>
          </details>
        </div>
      </details>
    </section>

    <section v-if="useCase.limitsHtml.length > 0" class="notes" aria-labelledby="cannot-answer">
      <h2 id="cannot-answer">What this journal cannot answer</h2>
      <ul>
        <li v-for="(limit, index) in useCase.limitsHtml" :key="index" v-html="limit"></li>
      </ul>
    </section>

    <section
      v-if="useCase.differences.length > 0"
      class="notes"
      aria-labelledby="differences-from-ledger"
    >
      <h2 id="differences-from-ledger">Differences from ledger</h2>
      <div class="table">
        <table>
          <thead>
            <tr>
              <th scope="col">Case</th>
              <th scope="col">ledger</th>
              <th scope="col">ledgerlib</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in useCase.differences" :key="index">
              <th scope="row" v-html="row.caseHtml"></th>
              <td v-html="row.ledgerHtml"></td>
              <td v-html="row.ledgerlibHtml"></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <p class="try-it">
      Want to try it with your own accounts?
      <a :href="withBase('/guide/getting-started')">Write your first journal</a>.
    </p>
  </article>
</template>

<style scoped>
.use-case {
  display: grid;
  gap: 48px;
  padding: clamp(32px, 6vw, 72px) 24px 72px;
  color: var(--vp-c-text-1);
}

.use-case > * {
  width: 100%;
  max-width: 1280px;
  margin-left: auto;
  margin-right: auto;
  min-width: 0;
}

@media (min-width: 640px) {
  .use-case {
    padding-left: 48px;
    padding-right: 48px;
  }
}

@media (min-width: 960px) {
  .use-case {
    padding-left: 64px;
    padding-right: 64px;
  }
}

p {
  margin: 0;
}

a {
  color: var(--vp-c-brand-1);
  text-decoration: underline;
  text-underline-offset: 2px;
}

code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.9em;
}

.use-case-head {
  display: grid;
  gap: 12px;
  justify-items: start;
}

.crumb {
  font-size: 14px;
}

h1 {
  margin: 0;
  font-size: clamp(32px, 4.4vw, 48px);
  line-height: 1.1;
  font-weight: 650;
  letter-spacing: -0.024em;
}

.summary {
  font-size: 18px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  max-width: 62ch;
}

.lead-answer {
  display: grid;
  gap: 6px;
  max-width: 66ch;
  margin-top: 8px;
  padding-left: 16px;
  border-left: 3px solid var(--vp-c-brand-1);
}

.lead-answer h2 {
  margin: 0;
  font-size: clamp(20px, 3vw, 26px);
  line-height: 1.25;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.explorer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: clamp(20px, 3vw, 40px);
  align-items: start;
  padding: clamp(18px, 3vw, 32px);
  border-radius: 20px;
  background: var(--vp-c-bg-soft);
}

@media (max-width: 900px) {
  .explorer {
    grid-template-columns: minmax(0, 1fr);
  }

  .source {
    max-height: 60vh;
    overflow-y: auto;
  }
}

.explorer-questions {
  display: grid;
  gap: 16px;
  min-width: 0;
}

.notes h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tabs button {
  display: grid;
  gap: 2px;
  padding: 8px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  font-size: 14px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
}

.tabs button:hover {
  color: var(--vp-c-text-1);
  border-color: var(--vp-c-brand-1);
}

.tabs button.is-active {
  color: var(--vp-c-text-1);
  border-color: var(--vp-c-brand-1);
  box-shadow: inset 0 0 0 1px var(--vp-c-brand-1);
}

.tabs button:focus-visible,
.panel:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.panel {
  display: grid;
  gap: 14px;
  min-width: 0;
  border-radius: 12px;
}

.panel-title {
  display: grid;
  gap: 2px;
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.caption {
  line-height: 1.6;
}

.terminal {
  border-radius: 12px;
  background: var(--vp-c-bg);
  box-shadow: var(--ll-shadow);
  overflow: hidden;
}

pre {
  margin: 0;
  padding: 12px 16px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.6;
}

pre code {
  font-size: inherit;
}

.run-command {
  border-top: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
}

.run-command summary {
  width: fit-content;
  padding: 8px 0;
  font-size: 14px;
  cursor: pointer;
}

.command {
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
}

.report-help,
.try-it {
  color: var(--vp-c-text-2);
}

.report-help {
  font-size: 14px;
  line-height: 1.5;
}

.output {
  color: var(--vp-c-text-2);
}

/* The site sizes boxes by their border, so a row reaches past the padding it takes back. */
.output-row {
  display: inline-block;
  min-width: calc(100% + 32px);
  margin: 0 -16px;
  padding: 0 16px;
  border-radius: 4px;
}

.mobile-evidence,
.mobile-journal-link {
  display: none;
}

@media (max-width: 900px) {
  .output {
    max-height: 14rem;
    overflow-y: auto;
  }

  .mobile-evidence {
    display: grid;
    gap: 6px;
  }

  .evidence-title {
    font-size: 14px;
    font-weight: 600;
  }

  .evidence-lines {
    max-height: 11rem;
  }

  .mobile-journal-link {
    display: block;
    font-size: 14px;
  }
}

.explorer-journal {
  position: relative;
  display: grid;
  gap: 16px;
  min-width: 0;
}

/* Beside the questions, the journal stays in view and only its lines scroll, under its name and caption. */
@media (min-width: 901px) {
  .explorer-journal {
    position: sticky;
    top: calc(var(--vp-nav-height) + 16px);
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - var(--vp-nav-height) - 32px);
  }

  .journal {
    min-height: 0;
  }

  .source {
    min-height: 0;
    overflow-y: auto;
  }
}

.journal {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.journal-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.journal-title code {
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 400;
}

.journal-caption {
  font-size: 15px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.source {
  position: relative;
  padding: 10px 0;
  border-radius: 12px;
  background: var(--vp-c-bg);
  box-shadow: var(--ll-shadow);
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.6;
}

.source-line {
  display: flex;
  width: max-content;
  min-width: 100%;
  padding-right: 16px;
  white-space: pre;
}

.line-number {
  flex: none;
  width: 3.5em;
  padding-right: 1em;
  text-align: right;
  color: var(--vp-c-text-3);
  user-select: none;
}

.source-line.is-lit {
  background: var(--vp-c-brand-soft);
  box-shadow: inset 3px 0 0 var(--vp-c-brand-1);
}

.source-line.is-lit .line-number {
  color: var(--vp-c-brand-1);
}

/* An anchor scrolled to stops below the site's navigation bar. */
.use-case [id] {
  scroll-margin-top: calc(var(--vp-nav-height) + 24px);
}

.notes {
  display: grid;
  gap: 16px;
}

.diagnostic {
  padding: 12px 16px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
}

.diagnostic > summary {
  font-weight: 600;
  cursor: pointer;
}

.diagnostic-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding-top: 12px;
  max-width: 80ch;
}

.diagnostic .terminal {
  border: 1px solid var(--vp-c-divider);
}

.diagnostic .command {
  border-bottom: 1px solid var(--vp-c-divider);
}

.diagnostic-source {
  margin-top: 4px;
  max-height: 20rem;
  overflow-y: auto;
}

.status {
  color: var(--vp-c-text-2);
  font-size: 14px;
}

.notes ul {
  display: grid;
  gap: 8px;
  margin: 0;
  padding-left: 20px;
  list-style: disc;
  line-height: 1.6;
  max-width: 80ch;
}

.table {
  overflow-x: auto;
}

table {
  width: 100%;
  min-width: 36rem;
  border-collapse: collapse;
  font-size: 15px;
  line-height: 1.5;
}

th,
td {
  padding: 10px 14px 10px 0;
  border-bottom: 1px solid var(--vp-c-divider);
  text-align: left;
  vertical-align: top;
}

thead th {
  font-size: 13px;
  color: var(--vp-c-text-2);
}

tbody th {
  font-weight: 500;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (prefers-reduced-motion: no-preference) {
  .source-line,
  .tabs button {
    transition:
      background-color 140ms ease,
      border-color 140ms ease,
      color 140ms ease;
  }
}
</style>

<style>
/* Without a script the questions and journals stand one under another, unlit; with one, the chosen
   question is shown beside its journal, its lines lit. */
html:not(.js) .use-case .tabs,
html.js .use-case .panel-title,
html.js .use-case .panel:not(.is-active),
html.js .use-case .journal:not(.is-active) {
  display: none;
}

/* A row answers the pointer only where a script works it. */
html.js .use-case .output-row {
  cursor: pointer;
}

html.js .use-case .output-row:hover,
html.js .use-case .output-row.is-active {
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-text-1);
}

html.js .use-case .output-row.is-pinned {
  box-shadow: inset 3px 0 0 var(--vp-c-brand-1);
}

html.js .use-case .output-row:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -2px;
}

html:not(.js) .use-case .explorer {
  grid-template-columns: minmax(0, 1fr);
}

html:not(.js) .use-case .explorer-journal {
  position: static;
  display: grid;
  max-height: none;
  order: -1;
}

html:not(.js) .use-case .source {
  max-height: none;
}

html:not(.js) .use-case .source-line.is-lit {
  background: none;
  box-shadow: none;
}

html:not(.js) .use-case .source-line.is-lit .line-number {
  color: var(--vp-c-text-3);
}
</style>
