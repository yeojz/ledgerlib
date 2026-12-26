# Reading

**In short:** when you ask for a report, the orchestrator reads every journal you named, with every file its include lines reach. The core turns each into tables, the plugins check them, and one plugin writes the report. An orchestrator that is asked again while nothing has changed reuses the checked result and runs only the report. That helps an orchestrator that lives on, such as the MCP server's; the command-line tool builds an orchestrator for each run, so it reuses nothing.

A read is a report or `validate`. The orchestrator and the MCP server offer `validate`; the command-line tool has no `validate` command, and checks a journal as part of every report.

## Words used on this page

- A **run** is the core and the plugins working through a journal set once: parse, load, annotate, validate. What it settles is the **run result**.
- The **run result cache** is the orchestrator's memory of its most recent run result. It holds one. Its **key** is what must be the same for that result to be used again.
- A **part** is one text a journal is read from: the file you named, the top part, and each file an include line reads. A **reading** is one time a part is read. See [Parts](parts.md).
- The **read memo** remembers, within one request, what the journal store answered for an address, so every address is read once and the journals of one answer agree on a part's text.
- A **canonical address** is the store's own spelling of an address.
- A journal's or a reading's **identity** is its address and version, or its text when the request gave the journal as text.
- An **include finding** is what the orchestrator decided at an include line that it could not follow, such as a missing part. It becomes a diagnostic at that line.

Every journal is read with every part its include lines reach, then parsed from those parts. Runs happen one at a time, so a request that misses the cache while another run is being built waits for it, and uses it when its key is the same.

## The steps

1. **The surface sends a request**: the command, the journal set with the focus journal first, and the patterns and flags. A journal is named by its address in the store, or carried in the request as text.
2. **The orchestrator checks the request**: its shape and words, and that the config's plugins fit together into a plugin host.
3. **The orchestrator reads each journal of the set, in set order.**
   1. It asks the journal store to `read(address)`, through the request's read memo, and gets back the canonical address, the text and the version. The memory store hashes each text once, when it is first read or compared, or when it is written.
   2. For each part reached, depth first in reading order, it asks the core to `readIncludeLines(text of the part)`, which answers each include line's path, line, column and any mistake in its shape. For the parts of the last run, the orchestrator keeps what it found at each address with the version it was found at, and asks again only when a part's version differs.
   3. For each include line the orchestrator may follow, it asks the store to `resolveInclude({ from: the part's address, path })`, which answers part addresses or a refusal, then reads each part address through the memo for its text and version.
   4. A refusal, a cycle or a passed limit is an include finding at its line. A failed store stops the request with `store/failed`.
   5. A journal given as text has no address to resolve from, so each of its include lines is the finding `include/not-allowed`.
4. **The orchestrator looks in the run result cache.** The key is each journal's name and identity, every reading's identity, and every include line's outcome.
5. **On a hit, the orchestrator takes the run result it holds and goes on to step 6.**
6. **On a miss, the journals are parsed and run.**
   1. For each journal, the core's `parseParts(top part with its parts)` answers the tables, with the parts tables, and the syntax diagnostics.
   2. The orchestrator calls the plugin host: `run({ focus, journals: name to tables, raised: include findings })`.
   3. The plugin host reads each journal's frontmatter, then reports the raised findings under the include rules.
   4. The plugin host runs the plugins' steps: the options hooks; the parse phase, each claimed directive to its parser; load, which may be asynchronous; annotate, for columns and plugin services; validate, for diagnostics.
   5. The plugin host answers a run result: diagnostics, annotations, plugin services and `report()`. The orchestrator keeps it in the cache in place of the one it held, so asking for a different journal set and then the first again runs every step again.
7. **The orchestrator locates every diagnostic in its part** with `tables.locate`.
8. **For a report with no error diagnostic**, the orchestrator calls `result.report(command, args)`. The plugin host runs the report hook over the focus journal, and the plugin answers the text and the report rows. This step runs on a hit and on a miss.
9. **The orchestrator returns the response**, and the surface renders it: text and diagnostics, JSON, or an MCP tool result.

[Writing a plugin](../site/reference/writing-a-plugin.md) describes the steps of 6.4, and [The response](../site/reference/response.md) the answer of step 9.

## Why the cache is safe

A plugin reads nothing outside the journal set before the report phase, so a cached run result holds the diagnostics a fresh run would give.

Include lines are resolved again on every request, because a new file that a wildcard matches changes the journal while no version changes.

After a write, the cache holds the run of the journal as written only when a read of the written file gives back the text the write sent, under the version that read gives. A store that saves other text than it was sent, such as one that changes its line endings, is read afresh on the next request.

One orchestrator keeps the cache for its own config, plugins and ledgerlib version. The MCP server's orchestrator lives as long as the server, so its second question about unchanged journals is a hit. The command-line tool builds an orchestrator for each run, so every run is a miss.

## What a report keeps on a run result

A hit skips the parse and the run, but step 8 runs every time, so a report that walks every posting would walk them again for each question. The balance report keeps its **balance folds** on the run result instead: for each selection of postings, by period, payee patterns and cost basis, each account's exact totals in each commodity. A run's first balance folds only what it shows and keeps nothing, as a command-line run asks one question. From the second balance of a run on, a selection not kept is folded for every account and kept, and a later balance over the same selection reads no posting. Account patterns, depth, sorting, a flat list and valuation are applied to the fold it keeps, so `balance`, `balance Expenses`, `balance --depth 2`, `balance --flat` and `balance -V` over one period share one fold.

It keeps the four selections it used last for each journal, and drops the one used longest ago for a fifth. The folds go when the run result goes, so a changed journal is folded again, and the command-line tool, which builds a run for each command, does what it did before. Lots and the price table keep their work on the run result in the same way, the first time something reads them, and a `lots` request asked a page at a time keeps its open lots and disposals, and the styles they are shown in, for the four requests asked last.

The register keeps a **register index** on the run result for each request asked a page at a time: how many rows the register shows, and the running total every 1,000 rows, with the order of a sorted register's rows and where each interval of a register by interval starts. The first page builds it by reading every posting the request selects; a later page of the same request starts from the running total nearest it and reads at most a thousand rows before its own. It is named by every word of the request but the moment given with `--now`, which a register never reads since it values each row at its own date, and by the decimals cap, so a request that differs in any of them builds its own, and each journal keeps the four used last. It goes when the run result goes, as the folds do; a register asked whole builds none.

The command-line tool asks for the register a page of 1,000 rows at a time and prints each page as it comes, so it holds one page and the register index rather than every row, and a register longer than one piece of text can be still prints. Its store reads each journal once for the command, so every page reads the same text and a file changed while the pages print changes nothing printed. What it prints is the whole register, byte for byte; with `--json` it walks the pages twice, once for the text and once for the rows, since the answer holds the whole text before the first row.
