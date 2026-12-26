---
layout: home
markdownStyles: false

hero:
  text: Plain-text accounting in TypeScript
  tagline: A ledger-cli compatible, TypeScript-first parser and toolkit.
  note: A library, a command-line tool and an MCP server. It reads a documented subset of ledger's journal syntax, and every journal it accepts stays valid ledger input.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: See how it works
      link: "#trace"
---

<JournalTrace />

<section class="home-facts" aria-labelledby="home-facts-title">
  <h2 id="home-facts-title">What you get</h2>
  <dl>
    <div>
      <dt>Your journals stay ledger's</dt>
      <dd>Every journal ledgerlib accepts is still valid ledger input. What ledgerlib adds lives in comments and tags that ledger ignores.</dd>
    </div>
    <div>
      <dt>Exact amounts</dt>
      <dd>An amount is a whole number and a scale, never a floating-point guess, and every report row carries its amounts exactly.</dd>
    </div>
    <div>
      <dt>Behaviour is plugins</dt>
      <dd>The core only parses. Balancing, prices, lots and each report are plugins, and you can write your own column, rule, report or option.</dd>
    </div>
    <div>
      <dt>A command-line tool</dt>
      <dd>Reports such as <code>balance</code>, <code>register</code> and <code>budget</code>, and <code>format</code> to tidy a file. <a href="/commands/">Commands</a> lists them all.</dd>
    </div>
    <div>
      <dt>An MCP server</dt>
      <dd>Through the Model Context Protocol, an AI assistant can check your journals, read the same reports and add a transaction. A change that would leave an error is refused.</dd>
    </div>
    <div>
      <dt>Runs where JavaScript runs</dt>
      <dd>The core, the plugins, the orchestrator and the store use no Node.js built-in, so they can run in a browser or an edge function.</dd>
    </div>
  </dl>
  <nav class="home-routes" aria-label="Into the docs">

[Getting started](guide/getting-started.md)
[Journal syntax](guide/journal-syntax.md)
[Use cases](use-cases/index.md)
[Commands](commands/index.md)
[Writing a plugin](reference/writing-a-plugin.md)
[Compatibility with ledger](reference/compatibility.md)

  </nav>
</section>
