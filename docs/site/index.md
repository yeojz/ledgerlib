---
layout: home
markdownStyles: false

hero:
  text: Plain-text accounting
  tagline: See what you spent, what you owe, and how it all adds up.
  note: ledgerlib reads a documented subset of ledger-cli syntax. Every journal it accepts also works in ledger.
  actions:
    - theme: brand
      text: Write your first journal
      link: /guide/getting-started
    - theme: alt
      text: Build with ledgerlib
      link: /developers/
---

<JournalTrace />

<nav class="home-routes" aria-label="Documentation">
  <section aria-labelledby="home-accounts-title">
    <h2 id="home-accounts-title">Keep your accounts</h2>
    <p>See how to split bills, track spending or compare it with a budget. Run the reports from your terminal or connect an assistant through MCP.</p>

[Explore use cases](use-cases/index.md)
[Browse commands](commands/index.md)

  </section>
  <section aria-labelledby="home-developers-title">
    <h2 id="home-developers-title">Build with ledgerlib</h2>
    <p>Read journals and work with exact amounts in TypeScript. Use the built-in reports or write a plugin for your own checks and reports.</p>

[Try the TypeScript example](orchestrator/index.md#a-first-answer)
[Write a plugin](reference/writing-a-plugin.md)

  </section>
</nav>
