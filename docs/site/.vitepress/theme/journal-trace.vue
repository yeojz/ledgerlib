<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { data } from "../trace/trace.data.ts";
import {
  columnValues,
  key,
  movedTo,
  pluginOfKey,
  splitKey,
  reportLinks,
  trace,
  type Move,
} from "../trace/trace-links.ts";
import type { ReportId } from "../trace/trace-types.ts";
import { NO_ROW } from "../trace/trace-types.ts";
import PluginHere from "./plugin-here.vue";

type Stage = "core" | "plugins" | "report";

const { tables } = data;
const written = columnValues(data);
const opening = key.posting(data.opening.posting);
const firstToken = key.tree(data.lines.flat().find((token) => !token.quiet)?.row ?? 0);
const stages: readonly Stage[] = ["core", "plugins", "report"];
const reports: readonly ReportId[] = ["balance", "register", "market"];
const moves: Readonly<Record<string, Move>> = {
  ArrowLeft: "previous",
  ArrowRight: "next",
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "first",
  End: "last",
};

const stage = ref<Stage>("report");
const report = ref<ReportId>("balance");
const pinned = ref(opening);
const hovered = ref<string | null>(null);
const focused = ref<string | null>(null);
const chosenPlugin = ref(data.opening.plugin);
const tabStops = ref<Readonly<Record<string, string>>>({});
const announced = ref("");
const caption = ref<HTMLElement | null>(null);
const treeBox = ref<HTMLElement | null>(null);

const active = computed(() => hovered.value ?? focused.value ?? pinned.value);
const traced = computed(() => trace(data, report.value, active.value));
const links = computed(() => reportLinks(data, data.reports[report.value]));
const shownPlugin = computed(
  () =>
    data.plugins.find(
      (plugin) => plugin.name === (pluginOfKey(active.value) ?? chosenPlugin.value),
    ) ?? data.plugins[0],
);

function mark(of: string): string {
  if (traced.value.focus.has(of)) {
    return "focus";
  }
  return traced.value.lit.has(of) ? "lit" : "";
}

function stop(group: string, of: string, first: string): number {
  return (tabStops.value[group] ?? first) === of ? 0 : -1;
}

function keyOf(target: EventTarget | null): string | undefined {
  return target instanceof Element
    ? target.closest<HTMLElement>("[data-k]")?.dataset["k"]
    : undefined;
}

// The caption is announced when a piece is focused or pinned, not on every pointer move.
function announce(): void {
  void nextTick(() => {
    announced.value = caption.value?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  });
}

function pin(of: string): void {
  pinned.value = of;
  chosenPlugin.value = pluginOfKey(of) ?? chosenPlugin.value;
  announce();
}

// Pointing traces only where the journal sits beside the stage. In one column the caption above
// the stage changes height as it traces, which moves the pieces under a resting pointer and traces
// the next one in a loop, so there a piece is traced by tapping or focusing it.
function onOver(event: MouseEvent): void {
  if (!window.matchMedia("(min-width: 901px) and (hover: hover)").matches) {
    return;
  }
  hovered.value = keyOf(event.target) ?? null;
}

function onFocusIn(event: FocusEvent): void {
  const of = keyOf(event.target);
  if (of === undefined || !(event.target instanceof HTMLElement)) {
    return;
  }
  focused.value = of;
  const group = event.target.closest<HTMLElement>("[data-group]")?.dataset["group"];
  if (group !== undefined) {
    tabStops.value = { ...tabStops.value, [group]: of };
  }
  announce();
}

function onClick(event: MouseEvent): void {
  const of = keyOf(event.target);
  if (of !== undefined) {
    pin(of);
  }
}

function onKey(event: KeyboardEvent): void {
  const of = keyOf(event.target);
  if (of === undefined || !(event.target instanceof HTMLElement)) {
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    pin(of);
    return;
  }
  const move = moves[event.key];
  const group = event.target.closest("[data-group]");
  if (move === undefined || group === null) {
    return;
  }
  event.preventDefault();
  const items = [...group.querySelectorAll<HTMLElement>("[data-k][data-line]")];
  const to = movedTo(
    items.map((item) => ({ key: item.dataset["k"] ?? "", line: Number(item.dataset["line"]) })),
    of,
    move,
  );
  items.find((item) => item.dataset["k"] === to)?.focus();
}

function choose<Value>(list: readonly Value[], current: Value, event: KeyboardEvent): Value {
  const step = moves[event.key];
  const at = list.indexOf(current);
  if (step === "next") {
    return list[(at + 1) % list.length] ?? current;
  }
  if (step === "previous") {
    return list[(at + list.length - 1) % list.length] ?? current;
  }
  return current;
}

function onStageKey(event: KeyboardEvent): void {
  const next = choose(stages, stage.value, event);
  if (next !== stage.value) {
    event.preventDefault();
    stage.value = next;
    void nextTick(() => document.getElementById(`trace-step-${next}`)?.focus());
  }
}

function setReport(id: ReportId): void {
  report.value = id;
  if (splitKey(pinned.value).kind === "rr") {
    pinned.value = opening;
  }
}

function onReportKey(event: KeyboardEvent): void {
  const next = choose(reports, report.value, event);
  if (next !== report.value) {
    event.preventDefault();
    setReport(next);
    void nextTick(() => document.getElementById(`trace-report-${next}`)?.focus());
  }
}

// A traced tree row is scrolled into the tree table's box, unless the reader is in it: scrolling
// under the pointer would move another row beneath it and trace that one.
watch(active, (of) => {
  const box = treeBox.value;
  if (
    box === null ||
    splitKey(of).kind !== "t" ||
    box.contains(document.activeElement) ||
    box.matches(":hover")
  ) {
    return;
  }
  const row = box.querySelector<HTMLElement>(`tr[data-k="${of}"]`);
  if (row !== null) {
    box.scrollTop = row.offsetTop - box.clientHeight / 3;
  }
});
</script>

<template>
  <section id="trace" class="trace-section" aria-labelledby="trace-title">
    <div class="trace-head">
      <h2 id="trace-title">Follow one journal through ledgerlib</h2>
      <p>
        A journal is a plain text file of dated transactions. Here are
        {{ data.lines.length }} lines of an invented household one, and what ledgerlib makes of
        them. Point at any piece, tap it, or tab to it, and see where it goes.
      </p>
    </div>

    <div
      class="trace"
      @mouseover="onOver"
      @mouseleave="hovered = null"
      @focusin="onFocusIn"
      @focusout="focused = null"
      @click="onClick"
      @keydown="onKey"
    >
      <div class="trace-journal">
        <div class="file">
          <div id="trace-file" class="file-name">{{ data.file }}</div>
          <div class="source" role="group" aria-labelledby="trace-file" data-group="journal">
            <div v-for="(line, at) in data.lines" :key="at" class="source-line">
              <span class="line-number" aria-hidden="true">{{ at + 1 }}</span
              ><span
                v-for="token in line"
                :key="token.row"
                :data-k="key.tree(token.row)"
                :data-line="token.quiet ? undefined : at"
                :tabindex="
                  token.quiet ? undefined : stop('journal', key.tree(token.row), firstToken)
                "
                :class="[mark(key.tree(token.row)), { token: !token.quiet }]"
                >{{ token.text }}</span
              >
            </div>
          </div>
        </div>

        <p ref="caption" class="caption">
          <template v-if="traced.caption?.type === 'posting'">
            Posting row {{ traced.caption.index }}: {{ traced.caption.account
            }}<template v-if="traced.caption.amount !== null"
              >, {{ traced.caption.amount }}</template
            >, in the {{ traced.caption.date }} transaction "{{ traced.caption.payee }}".
            <template v-for="value in traced.caption.written" :key="value.column">
              <template v-if="traced.caption.amount === null">
                You left its amount out; the <code>{{ value.plugin }}</code>
              </template>
              <template v-else
                >The <code>{{ value.plugin }}</code></template
              >
              plugin wrote {{ value.text ?? "a value" }} in its
              <code>{{ value.column }}</code> column.
            </template>
            <template v-if="traced.caption.reportRows.length > 0">
              <template v-if="traced.caption.report === 'register'">
                It is row {{ traced.caption.reportRows[0]?.index }} of the register.
              </template>
              <template v-else>
                The balance counts it in
                <template v-for="(row, index) in traced.caption.reportRows" :key="row.index"
                  ><template v-if="index > 0"> and </template>{{ row.account }}</template
                >.
              </template>
            </template>
          </template>
          <template v-else-if="traced.caption?.type === 'transaction'">
            Transaction row {{ traced.caption.index }}: {{ traced.caption.date }},
            {{ traced.caption.status }}, "{{ traced.caption.payee }}", with posting rows
            {{ traced.caption.postings.join(" and ") }}.
            <template v-for="value in traced.caption.written" :key="value.column">
              The <code>{{ value.plugin }}</code> plugin wrote {{ value.text ?? "a value" }} in its
              <code>{{ value.column }}</code> column, so a report row can point back to it after the
              file is edited.
            </template>
          </template>
          <template v-else-if="traced.caption?.type === 'amount'">
            Amount row {{ traced.caption.index }}: {{ traced.caption.text }}, held as the whole
            number {{ traced.caption.quantity }} with scale {{ traced.caption.scale }}.
            <template v-if="traced.caption.role === 'price'">
              It is the price of directive row {{ traced.caption.of }}.
            </template>
            <template v-else-if="traced.caption.role === 'cost'">
              It is the cost of posting row {{ traced.caption.of }}.
            </template>
            <template v-else-if="traced.caption.role === 'lotPrice'">
              It is the lot price of posting row {{ traced.caption.of }}.
            </template>
            <template v-else-if="traced.caption.role === 'amount'">
              It is the amount of posting row {{ traced.caption.of }}.
            </template>
          </template>
          <template v-else-if="traced.caption?.type === 'directive'">
            Directive row {{ traced.caption.index }}: a
            <code>{{ traced.caption.keyword }}</code> line. The core only names it<template
              v-if="traced.caption.claimedBy.length > 0"
              >; the <code>{{ traced.caption.claimedBy.join(", ") }}</code> plugin claims
              <code>{{ traced.caption.keyword }}</code> lines and decides what they mean.</template
            ><template v-else>; no loaded plugin claims it.</template>
          </template>
          <template v-else-if="traced.caption?.type === 'name'">
            Name {{ traced.caption.index }}: "{{ traced.caption.name }}", stored once and referred
            to by number from {{ traced.caption.uses }}
            {{ traced.caption.uses === 1 ? "row" : "rows" }}.
          </template>
          <template v-else-if="traced.caption?.type === 'plugin'">
            The <code>{{ traced.caption.plugin.name }}</code> plugin
            <template v-if="traced.caption.plugin.requires.length > 0">
              runs after
              <template v-for="(name, index) in traced.caption.plugin.requires" :key="name"
                ><template v-if="index > 0">{{
                  index === traced.caption.plugin.requires.length - 1 ? " and " : ", "
                }}</template
                ><code>{{ name }}</code></template
              >.
            </template>
            <template v-else>needs no other plugin.</template>
            It
            <template v-if="traced.caption.plugin.claims.length > 0">
              claims
              {{ traced.caption.plugin.claims.map((claim) => claim.keyword).join(", ") }} lines,
            </template>
            declares {{ traced.caption.plugin.rules }}
            {{ traced.caption.plugin.rules === 1 ? "rule" : "rules" }}
            <template v-if="traced.caption.plugin.reports.length > 0">
              and provides the
              {{ traced.caption.plugin.reports.map((answer) => answer.name).join(", ") }}
              report</template
            >.
          </template>
          <template v-else-if="traced.caption?.type === 'report-row'">
            <template v-if="traced.caption.row.kind === 'grand-total'">
              The grand total, over all {{ traced.caption.postings.length }} postings:
              <template v-if="traced.caption.row.amounts.length === 0">0</template
              ><template v-for="(amount, index) in traced.caption.row.amounts" :key="index"
                ><template v-if="index > 0"> and </template>{{ amount.quantity }}
                {{ amount.commodity }}</template
              >.
            </template>
            <template v-else-if="traced.caption.report === 'register'">
              Register row {{ traced.caption.index }}: {{ traced.caption.row.account }},
              <template v-for="(amount, index) in traced.caption.row.amounts" :key="index"
                ><template v-if="index > 0">, </template>{{ amount.quantity }}
                {{ amount.commodity }}</template
              >, from posting row {{ traced.caption.postings.join(", ") }}. The total is the running
              total after it.
            </template>
            <template v-else>
              Balance row {{ traced.caption.index }}: {{ traced.caption.row.account }} holds
              <template v-for="(amount, index) in traced.caption.row.amounts" :key="index"
                ><template v-if="index > 0"> and </template>{{ amount.quantity }}
                {{ amount.commodity }}</template
              >, added up from posting
              {{ traced.caption.postings.length === 1 ? "row" : "rows" }}
              {{ traced.caption.postings.join(", ") }}.
              <template v-if="traced.caption.report === 'market'">
                Amounts are shown at market value, from the price the journal records.
              </template>
            </template>
          </template>
          <template v-else-if="traced.caption?.type === 'tree'">
            Tree row {{ traced.caption.row }}:
            <template v-if="traced.caption.branch">
              the {{ traced.caption.kind }} that encloses rows {{ traced.caption.row + 1 }} to
              {{ traced.caption.lastChild }},
            </template>
            <template v-else
              >{{ /^[aeiou]/.test(traced.caption.kind) ? "an" : "a" }}
              {{ traced.caption.kind }} token,</template
            >
            characters {{ traced.caption.start }} to {{ traced.caption.end }}.
            <template v-if="traced.caption.owner !== null">
              It belongs to {{ traced.caption.owner.table }} row {{ traced.caption.owner.index
              }}<template v-if="traced.caption.amount !== NO_ROW"
                >, amount row {{ traced.caption.amount }}</template
              >.
            </template>
          </template>
        </p>
        <p class="visually-hidden" aria-live="polite">{{ announced }}</p>
      </div>

      <div class="trace-stages">
        <div class="steps" role="tablist" aria-label="Stage" @keydown="onStageKey">
          <button
            id="trace-step-core"
            type="button"
            role="tab"
            :aria-selected="stage === 'core'"
            aria-controls="trace-stage-core"
            :tabindex="stage === 'core' ? 0 : -1"
            @click="stage = 'core'"
          >
            <b>Parsed into tables</b><small>@ledgerlib/core</small>
          </button>
          <button
            id="trace-step-plugins"
            type="button"
            role="tab"
            :aria-selected="stage === 'plugins'"
            aria-controls="trace-stage-plugins"
            :tabindex="stage === 'plugins' ? 0 : -1"
            @click="stage = 'plugins'"
          >
            <b>Given meaning</b><small>@ledgerlib/plugins</small>
          </button>
          <button
            id="trace-step-report"
            type="button"
            role="tab"
            :aria-selected="stage === 'report'"
            aria-controls="trace-stage-report"
            :tabindex="stage === 'report' ? 0 : -1"
            @click="stage = 'report'"
          >
            <b>Answered as a report</b><small>@ledgerlib/orchestrator</small>
          </button>
        </div>

        <div
          id="trace-stage-core"
          class="stage stage-core"
          :class="{ 'is-active': stage === 'core' }"
          role="tabpanel"
          aria-labelledby="trace-step-core"
        >
          <h3 class="stage-title">Parsed into tables</h3>
          <p>
            The core knows ledger's grammar and nothing about money. It turns the text into rows of
            numbers. A name is stored once and referred to by number; an underlined number points at
            another row.
          </p>
          <p class="gloss">
            <b>Transaction:</b> a dated entry and its indented lines. <b>Posting:</b> one of those
            lines, an account and usually an amount. <b>Directive:</b> any other line with a
            meaning, such as <code>account</code> or <code>P</code>, which records a price.
            <b>Tree row:</b> the row of the tree table an entry starts at.
          </p>

          <div class="tables">
            <div class="table wide" data-group="postings">
              <table>
                <caption>
                  Postings
                  <small>the account is a name; amounts are amount rows</small>
                </caption>
                <thead>
                  <tr>
                    <th>row</th>
                    <th>tree row</th>
                    <th>transaction</th>
                    <th>account</th>
                    <th>amount</th>
                    <th>lot price</th>
                    <th>cost</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(posting, index) in tables.postings"
                    :key="index"
                    :data-k="key.posting(index)"
                    :data-line="index"
                    :tabindex="stop('postings', key.posting(index), key.posting(0))"
                    :class="mark(key.posting(index))"
                  >
                    <td>{{ index }}</td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.tree(posting.row)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ posting.row }}</span
                      >
                    </td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.transaction(posting.transaction)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ posting.transaction }}</span
                      >
                    </td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.name(posting.account)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ posting.account }}</span
                      ><span class="decoded">{{ tables.names[posting.account] }}</span>
                    </td>
                    <td v-for="amount in [posting.amount, posting.lotPrice, posting.cost]">
                      <span v-if="amount === NO_ROW" class="none">none</span>
                      <span
                        v-else
                        class="ref"
                        :data-k="key.amount(amount)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ amount }}</span
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="table wide" data-group="amounts">
              <table>
                <caption>
                  Amounts
                  <small>a whole number and a scale</small>
                </caption>
                <thead>
                  <tr>
                    <th>row</th>
                    <th>tree row</th>
                    <th>quantity</th>
                    <th>scale</th>
                    <th>commodity</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(amount, index) in tables.amounts"
                    :key="index"
                    :data-k="key.amount(index)"
                    :data-line="index"
                    :tabindex="stop('amounts', key.amount(index), key.amount(0))"
                    :class="mark(key.amount(index))"
                  >
                    <td>{{ index }}</td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.tree(amount.row)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ amount.row }}</span
                      >
                    </td>
                    <td>
                      {{ amount.quantity }}<span class="decoded">{{ amount.text }}</span>
                    </td>
                    <td>{{ amount.scale }}</td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.name(amount.commodity)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ amount.commodity }}</span
                      ><span class="decoded">{{ tables.names[amount.commodity] }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="table wide" data-group="transactions">
              <table>
                <caption>
                  Transactions
                  <small>the date is one packed number</small>
                </caption>
                <thead>
                  <tr>
                    <th>row</th>
                    <th>tree row</th>
                    <th>date</th>
                    <th>status</th>
                    <th>posting rows</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(transaction, index) in tables.transactions"
                    :key="index"
                    :data-k="key.transaction(index)"
                    :data-line="index"
                    :tabindex="stop('transactions', key.transaction(index), key.transaction(0))"
                    :class="mark(key.transaction(index))"
                  >
                    <td>{{ index }}</td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.tree(transaction.row)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ transaction.row }}</span
                      >
                    </td>
                    <td>
                      {{ transaction.date }}<span class="decoded">{{ transaction.dateText }}</span>
                    </td>
                    <td>
                      {{ transaction.status
                      }}<span class="decoded">{{ transaction.statusText }}</span>
                    </td>
                    <td>
                      <template v-for="(posting, at) in transaction.postings" :key="posting"
                        ><template v-if="at > 0">, </template
                        ><span
                          class="ref"
                          :data-k="key.posting(posting)"
                          :data-line="index"
                          tabindex="-1"
                          >{{ posting }}</span
                        ></template
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="table" data-group="directives">
              <table>
                <caption>
                  Directives
                  <small>named, and nothing computed</small>
                </caption>
                <thead>
                  <tr>
                    <th>row</th>
                    <th>tree row</th>
                    <th>keyword</th>
                    <th>price</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(directive, index) in tables.directives"
                    :key="index"
                    :data-k="key.directive(index)"
                    :data-line="index"
                    :tabindex="stop('directives', key.directive(index), key.directive(0))"
                    :class="mark(key.directive(index))"
                  >
                    <td>{{ index }}</td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.tree(directive.row)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ directive.row }}</span
                      >
                    </td>
                    <td>
                      <span
                        class="ref"
                        :data-k="key.name(directive.keyword)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ directive.keyword }}</span
                      ><span class="decoded">{{ tables.names[directive.keyword] }}</span>
                    </td>
                    <td>
                      <span v-if="directive.price === NO_ROW" class="none">none</span>
                      <span
                        v-else
                        class="ref"
                        :data-k="key.amount(directive.price)"
                        :data-line="index"
                        tabindex="-1"
                        >{{ directive.price }}</span
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="table" data-group="names">
              <table>
                <caption>
                  Names
                  <small>each stored once</small>
                </caption>
                <thead>
                  <tr>
                    <th>number</th>
                    <th>name</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(name, index) in tables.names"
                    :key="index"
                    :data-k="key.name(index)"
                    :data-line="index"
                    :tabindex="stop('names', key.name(index), key.name(0))"
                    :class="mark(key.name(index))"
                  >
                    <td>{{ index }}</td>
                    <td>{{ name }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="tree">
            <p id="trace-tree-caption" class="tree-caption">
              Tree table <small>{{ tables.tree.length }} rows, in a box of its own</small>
            </p>
            <p class="note">
              One row for every token and for every piece of syntax that encloses tokens. No row
              stores text: it is cut from the file by start and end when read, so nothing you wrote
              is lost.
            </p>
            <div
              ref="treeBox"
              class="tree-box"
              role="region"
              aria-labelledby="trace-tree-caption"
              data-group="tree"
            >
              <table>
                <thead>
                  <tr>
                    <th class="number">row</th>
                    <th>kind</th>
                    <th class="number">start</th>
                    <th class="number">end</th>
                    <th class="number">next</th>
                    <th>text</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(row, index) in tables.tree"
                    :key="index"
                    :data-k="key.tree(index)"
                    :data-line="index"
                    :tabindex="stop('tree', key.tree(index), key.tree(0))"
                    :class="mark(key.tree(index))"
                  >
                    <td class="number">{{ index }}</td>
                    <td
                      class="kind"
                      :class="{ branch: row.branch }"
                      :style="{ paddingLeft: `${8 + row.depth * 10}px` }"
                    >
                      {{ row.kind }}
                    </td>
                    <td class="number">{{ row.start }}</td>
                    <td class="number">{{ row.end }}</td>
                    <td class="number">{{ row.next }}</td>
                    <td>
                      {{
                        row.branch
                          ? ""
                          : JSON.stringify(data.source.slice(row.start, row.end)).slice(1, -1)
                      }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div
          id="trace-stage-plugins"
          class="stage"
          :class="{ 'is-active': stage === 'plugins' }"
          role="tabpanel"
          aria-labelledby="trace-step-plugins"
        >
          <h3 class="stage-title">Given meaning</h3>
          <p>
            A plugin is the part that knows what something in a journal means. Balancing, prices,
            lots and the reports themselves are plugins. {{ data.plugins.length }} run over the
            tables, in this order, each after the plugins it needs. Choose one to see what it does,
            and what it did with this journal.
          </p>
          <div
            class="pills"
            role="tablist"
            aria-label="Plugins, in the order they run"
            data-group="plugins"
          >
            <button
              v-for="(plugin, index) in data.plugins"
              :id="`trace-pill-${plugin.name}`"
              :key="plugin.name"
              type="button"
              role="tab"
              :aria-selected="shownPlugin?.name === plugin.name"
              aria-controls="trace-plugin-panel"
              :data-k="key.plugin(plugin.name)"
              data-line="0"
              :tabindex="stop('plugins', key.plugin(plugin.name), key.plugin(chosenPlugin))"
              :class="mark(key.plugin(plugin.name))"
            >
              <span class="pill-number">{{ index + 1 }}</span
              >{{ plugin.name }}
            </button>
          </div>
          <div
            v-if="shownPlugin !== undefined"
            id="trace-plugin-panel"
            class="plugin-panel"
            role="tabpanel"
            :aria-labelledby="`trace-pill-${shownPlugin.name}`"
          >
            <span class="plugin-name">{{ shownPlugin.name }}</span>
            <span class="plugin-does"
              ><template v-for="(piece, at) in shownPlugin.does" :key="at"
                ><code v-if="piece.code">{{ piece.text }}</code
                ><template v-else>{{ piece.text }}</template></template
              ></span
            >
            <PluginHere class="plugin-did" :plugin="shownPlugin" />
          </div>
          <details class="all-plugins">
            <summary>All {{ data.plugins.length }} at once</summary>
            <dl>
              <div v-for="plugin in data.plugins" :key="plugin.name">
                <dt>{{ plugin.name }}</dt>
                <dd>
                  <template v-for="(piece, at) in plugin.does" :key="at"
                    ><code v-if="piece.code">{{ piece.text }}</code
                    ><template v-else>{{ piece.text }}</template></template
                  >
                  <PluginHere :plugin="plugin" />
                </dd>
              </div>
            </dl>
            <p class="gloss">A plugin may also add a column of its own beside the core's:</p>
            <div class="table" data-group="columns">
              <table>
                <thead>
                  <tr>
                    <th>plugin</th>
                    <th>column</th>
                    <th>on</th>
                    <th>value</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(value, index) in written"
                    :key="index"
                    :data-k="key.column(index)"
                    :data-line="index"
                    :tabindex="stop('columns', key.column(index), key.column(0))"
                    :class="mark(key.column(index))"
                  >
                    <td>{{ value.plugin }}</td>
                    <td>{{ value.column }}</td>
                    <td>{{ value.table }} row {{ value.row }}</td>
                    <td>{{ value.text ?? "" }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </div>

        <div
          id="trace-stage-report"
          class="stage"
          :class="{ 'is-active': stage === 'report' }"
          role="tabpanel"
          aria-labelledby="trace-step-report"
        >
          <h3 class="stage-title">Answered as a report</h3>
          <p>
            The orchestrator is the one set of functions every client calls. It answers with rows,
            each amount exact, and the text rendered from them.
          </p>
          <div class="segments" role="tablist" aria-label="Report" @keydown="onReportKey">
            <button
              id="trace-report-balance"
              type="button"
              role="tab"
              :aria-selected="report === 'balance'"
              aria-controls="trace-report"
              :tabindex="report === 'balance' ? 0 : -1"
              @click="setReport('balance')"
            >
              balance
            </button>
            <button
              id="trace-report-register"
              type="button"
              role="tab"
              :aria-selected="report === 'register'"
              aria-controls="trace-report"
              :tabindex="report === 'register' ? 0 : -1"
              @click="setReport('register')"
            >
              register
            </button>
            <button
              id="trace-report-market"
              type="button"
              role="tab"
              :aria-selected="report === 'market'"
              aria-controls="trace-report"
              :tabindex="report === 'market' ? 0 : -1"
              @click="setReport('market')"
            >
              balance -V
            </button>
          </div>
          <div
            id="trace-report"
            class="report"
            role="tabpanel"
            :aria-labelledby="`trace-report-${report}`"
          >
            <p v-if="report === 'balance'" class="gloss">
              Each account's balance, with totals for each parent account.
            </p>
            <p v-else-if="report === 'register'" class="gloss">
              Each posting with a running total.
            </p>
            <p v-else class="gloss">
              The balance with amounts at market value, in the commodity their latest price is
              written in.
            </p>
            <div class="table" data-group="rows">
              <table>
                <thead v-if="report === 'register'">
                  <tr>
                    <th>kind</th>
                    <th>date</th>
                    <th>payee</th>
                    <th>account</th>
                    <th class="number">amounts</th>
                    <th class="number">total</th>
                  </tr>
                </thead>
                <thead v-else>
                  <tr>
                    <th>kind</th>
                    <th>account</th>
                    <th class="number">depth</th>
                    <th class="number">amounts</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(row, index) in data.reports[report].rows"
                    :key="`${report}-${index}`"
                    :data-k="key.reportRow(index)"
                    :data-line="index"
                    :tabindex="stop(`rows-${report}`, key.reportRow(index), key.reportRow(0))"
                    :class="mark(key.reportRow(index))"
                  >
                    <td>{{ row.kind }}</td>
                    <template v-if="report === 'register'">
                      <td>{{ row.date }}</td>
                      <td>{{ row.payee }}</td>
                      <td>{{ row.account }}</td>
                    </template>
                    <template v-else>
                      <td>{{ row.account }}</td>
                      <td class="number">{{ row.depth }}</td>
                    </template>
                    <td class="number">
                      <span v-if="row.amounts.length === 0" class="none">0</span>
                      <template v-for="(amount, at) in row.amounts" :key="at"
                        ><br v-if="at > 0" />{{ amount.quantity }} {{ amount.commodity }}</template
                      >
                    </td>
                    <td v-if="report === 'register'" class="number">
                      <span v-if="(row.total ?? []).length === 0" class="none">0</span>
                      <template v-for="(amount, at) in row.total" :key="at"
                        ><br v-if="at > 0" />{{ amount.quantity }} {{ amount.commodity }}</template
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="printed">
              <h4>As the command-line tool prints it</h4>
              <pre
                class="out"
              ><span class="command">$ ledgerlib {{ report === "market" ? "balance -V" : report }} {{ data.file }}</span>
<template v-for="(line, index) in links.lines" :key="index"><span v-if="line.row !== null" class="line" :data-k="key.reportRow(line.row)" :class="mark(key.reportRow(line.row))">{{ line.text || " " }}</span><span v-else class="line">{{ line.text }}</span>
</template></pre>
            </div>
            <details class="json">
              <summary>As rows, for a program or an assistant</summary>
              <p class="note">
                The same rows are what <code>--json</code> prints and what the MCP server answers a
                tool call with.
              </p>
              <pre
                class="out"
              ><template v-for="(row, index) in data.reports[report].rows" :key="index"><span class="line" :data-k="key.reportRow(index)" :class="mark(key.reportRow(index))">{{ row.json }}</span>
</template></pre>
            </details>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.trace-section {
  padding: clamp(32px, 6vw, 72px) 24px 0;
  color: var(--vp-c-text-1);
}

.trace-section > * {
  max-width: 1152px;
  margin-left: auto;
  margin-right: auto;
}

@media (min-width: 640px) {
  .trace-section {
    padding-left: 48px;
    padding-right: 48px;
  }
}

@media (min-width: 960px) {
  .trace-section {
    padding-left: 64px;
    padding-right: 64px;
  }
}

.trace-head {
  display: grid;
  gap: 12px;
  margin-bottom: 32px;
}

h2 {
  margin: 0;
  font-size: clamp(28px, 3.6vw, 40px);
  line-height: 1.12;
  font-weight: 650;
  letter-spacing: -0.022em;
  text-wrap: balance;
}

.trace-head p {
  margin: 0;
  font-size: 18px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  max-width: 58ch;
}

p {
  margin: 0;
}

code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.9em;
}

.trace {
  background: var(--vp-c-bg-soft);
  border-radius: 20px;
  padding: clamp(18px, 3.2vw, 40px);
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  gap: clamp(20px, 3.5vw, 48px);
  align-items: start;
}

@media (max-width: 900px) {
  .trace {
    grid-template-columns: minmax(0, 1fr);
  }
}

.trace-journal,
.trace-stages,
.stage {
  display: grid;
  gap: 16px;
  min-width: 0;
}

/* A grid item is as wide as its longest unbreakable line unless told otherwise, which would widen
   the stage past the page; long lines scroll or wrap inside their own box instead. */
.stage > *,
.report > *,
.all-plugins dl > div {
  min-width: 0;
}

.all-plugins dd,
.plugin-panel {
  overflow-wrap: anywhere;
}

.file {
  background: var(--vp-c-bg);
  border-radius: 12px;
  box-shadow: var(--ll-shadow);
  overflow: hidden;
}

.file-name {
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  padding: 10px 16px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.source {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  line-height: 1.9;
  white-space: pre;
  overflow-x: auto;
  padding: 14px 16px;
}

.source-line {
  min-height: 1.9em;
}

.line-number {
  display: inline-block;
  width: 2.4em;
  color: var(--vp-c-text-2);
  opacity: 0.7;
  user-select: none;
}

.token {
  border-radius: 3px;
  cursor: pointer;
}

.caption {
  font-size: 15px;
  line-height: 1.55;
  min-height: 4.6em;
}

.lit {
  background: var(--ll-tint);
}

.source .focus {
  background: var(--vp-c-brand-1);
  color: var(--ll-on-accent);
}

tr.lit > td {
  background: var(--ll-tint);
}

tr.focus > td {
  background: var(--ll-tint-strong);
}

tr.focus > td:first-child {
  box-shadow: inset 2px 0 0 var(--vp-c-brand-1);
}

.out .line.lit,
.out .line.focus {
  background: var(--ll-tint);
}

.out .line.focus {
  background: var(--ll-tint-strong);
}

.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 28px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.steps button {
  display: grid;
  gap: 1px;
  padding: 0 0 12px;
  margin-bottom: -1px;
  text-align: left;
  color: var(--vp-c-text-2);
  border-bottom: 2px solid transparent;
  cursor: pointer;
}

.steps b {
  font-weight: 600;
  font-size: 15.5px;
}

.steps small {
  font-family: var(--vp-font-family-mono);
  font-size: 11.5px;
}

.steps button[aria-selected="true"] {
  color: var(--vp-c-text-1);
  border-bottom-color: var(--vp-c-brand-1);
}

.stage > p {
  color: var(--vp-c-text-2);
  font-size: 15px;
  max-width: 54ch;
}

.stage-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.gloss,
.note {
  font-size: 14px;
  color: var(--vp-c-text-2);
  max-width: 54ch;
}

.gloss b {
  color: var(--vp-c-text-1);
  font-weight: 600;
}

.tables {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 22px 28px;
  align-items: start;
}

.tables .wide {
  grid-column: 1 / -1;
}

@media (max-width: 640px) {
  .tables {
    grid-template-columns: minmax(0, 1fr);
  }
}

.table {
  overflow-x: auto;
  min-width: 0;
}

table {
  display: table;
  width: 100%;
  margin: 0;
  border-collapse: collapse;
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

caption {
  text-align: left;
  font-family: var(--vp-font-family-base);
  font-weight: 600;
  font-size: 14px;
  padding-bottom: 6px;
}

caption small {
  font-weight: 400;
  color: var(--vp-c-text-2);
  font-size: 13px;
  margin-left: 6px;
}

th,
td {
  border: 0;
  border-bottom: 1px solid var(--vp-c-divider);
  text-align: left;
  white-space: nowrap;
}

th {
  font-family: var(--vp-font-family-base);
  font-size: 12px;
  color: var(--vp-c-text-2);
  font-weight: 500;
  padding: 6px 9px;
  line-height: 1.4;
}

td {
  padding: 4px 9px;
  line-height: 1.5;
}

tr {
  background: none;
  border: 0;
}

tbody tr:last-child td {
  border-bottom: 0;
}

tbody tr[data-k] {
  cursor: pointer;
}

.number {
  text-align: right;
}

.decoded {
  color: var(--vp-c-text-2);
  font-family: var(--vp-font-family-base);
  font-size: 12px;
  margin-left: 8px;
}

.ref {
  text-decoration: underline;
  text-decoration-color: var(--vp-c-brand-1);
  text-underline-offset: 3px;
  cursor: pointer;
}

.none {
  color: var(--vp-c-text-2);
}

details summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 14px;
}

details > p,
details > .table {
  margin-top: 10px;
}

.tree {
  display: grid;
  gap: 8px;
}

.tree-caption {
  font-weight: 600;
  font-size: 14px;
}

.tree-caption small {
  font-weight: 400;
  color: var(--vp-c-text-2);
  font-size: 13px;
  margin-left: 6px;
}

/* On a wide, tall enough screen the journal and its caption stay in view, under the site's bar,
   while the stage scrolls; in a shorter window they would be cut off, so they scroll with it. */
@media (min-width: 901px) and (min-height: 640px) {
  .trace-journal {
    position: sticky;
    top: calc(var(--vp-nav-height) + 16px);
  }
}

.tree-box {
  max-height: 280px;
  overflow: auto;
  margin-top: 10px;
  background: var(--vp-c-bg);
  border-radius: 10px;
}

.tree-box thead th {
  position: sticky;
  top: 0;
  background: var(--vp-c-bg);
}

td.kind.branch {
  font-weight: 500;
  color: var(--vp-c-brand-1);
}

tr.focus td.kind.branch {
  color: inherit;
}

.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pills button {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  background: var(--vp-c-bg);
  border-radius: 999px;
  padding: 6px 14px;
  border: 1.5px solid transparent;
  cursor: pointer;
  color: var(--vp-c-text-1);
}

.pills button.lit {
  background: var(--ll-tint);
}

.pills button[aria-selected="true"],
.pills button.focus {
  border-color: var(--vp-c-brand-1);
}

.pill-number {
  color: var(--vp-c-text-2);
  margin-right: 8px;
  font-size: 11.5px;
}

.plugin-panel {
  background: var(--vp-c-bg);
  border-radius: 12px;
  padding: 16px 18px;
  display: grid;
  gap: 4px;
  align-content: start;
  min-height: 9em;
}

.plugin-name {
  font-family: var(--vp-font-family-mono);
  font-size: 14px;
  font-weight: 500;
}

.plugin-does {
  font-size: 16px;
}

.plugin-did {
  font-size: 14.5px;
  color: var(--vp-c-text-2);
}

.all-plugins dl {
  margin: 12px 0 0;
  display: grid;
  gap: 10px;
}

.all-plugins dt {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  font-weight: 500;
}

.all-plugins dd {
  margin: 0;
  font-size: 14px;
  color: var(--vp-c-text-2);
}

.all-plugins .gloss {
  margin-top: 14px;
}

.segments {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  justify-self: start;
  max-width: 100%;
  background: var(--vp-c-bg);
  border-radius: 999px;
  padding: 4px;
}

.segments button {
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 999px;
  color: var(--vp-c-text-2);
  cursor: pointer;
}

.segments button[aria-selected="true"] {
  background: var(--vp-c-text-1);
  color: var(--vp-c-bg);
}

.report {
  display: grid;
  gap: 16px;
  min-width: 0;
}

.printed {
  display: grid;
  gap: 8px;
  min-width: 0;
}

h4 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

pre.out {
  margin: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  line-height: 1.6;
  background: var(--vp-c-bg);
  border-radius: 12px;
  padding: 14px 16px;
  overflow-x: auto;
}

pre.out .line {
  display: inline-block;
  min-width: 100%;
  border-radius: 3px;
}

pre.out .line[data-k] {
  cursor: pointer;
}

pre.out .command {
  color: var(--vp-c-text-2);
  /* The command may wrap on a narrow screen; the printed output keeps its columns. */
  white-space: pre-wrap;
}

details.json pre {
  margin-top: 10px;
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
  .lit,
  .focus,
  td,
  .token {
    transition:
      background-color 140ms ease,
      color 140ms ease;
  }
}
</style>

<style>
/* Without a script the stages stand one under another; with one, the chosen stage is shown. */
html:not(.js) .trace-stages .steps,
html:not(.js) .trace-stages .segments,
html.js .trace-stages .stage-title,
html.js .trace-stages .stage:not(.is-active) {
  display: none;
}
</style>
