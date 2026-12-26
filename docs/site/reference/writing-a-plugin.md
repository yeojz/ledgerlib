# Writing a plugin

A plugin gives meaning to what the core parsed: it can claim a directive keyword, derive meaning, check entries and produce reports. The core only parses, so every other behaviour is a plugin, including the [ones the command-line tool ships](../plugins/index.md). A plugin you write reaches the command-line tool as a file beside its config file or as an installed package, made by a plugin factory, a function the tool calls with the ledgerlib API; see [Sharing a plugin](#sharing-a-plugin).

## Defining a plugin

`definePlugin` takes an object and returns a plugin. Only `name` is required.

| Field        | What it is                                                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`       | Lowercase letters, digits and single hyphens, starting with a letter, such as [`accounts`](../plugins/accounts.md). `core`, `syntax` and `include` are reserved. |
| `requires`   | Plugins that must be loaded and run before this one. A missing name or a cycle is refused when the host is created.                                              |
| `directives` | A map from a directive keyword to a function that reads it. Two plugins cannot claim one keyword.                                                                |
| `rules`      | A map from a rule id to its description, its default severity (`"error"`, `"warning"` or `"off"`) and, for a rule that keeps ledger's reading, its `floor`.      |
| `reports`    | A map from a report name to a function that returns its text and rows. Two plugins cannot provide one name.                                                      |
| `options`    | Reads this plugin's options, from a journal's frontmatter or from the config. Built with `defineOptions`.                                                        |
| `load`       | Hook for the load phase. May be asynchronous.                                                                                                                    |
| `annotate`   | Hook for the annotate phase.                                                                                                                                     |
| `validate`   | Hook for the validate phase.                                                                                                                                     |

## The phases

A run takes the steps in the table below in fixed order. In `load`, `annotate` and `validate` the host visits plugins in the order their `requires` allow (the config order otherwise), and for each plugin the journals of the set in set order. In `parse` it hands each directive to the plugin that claims its keyword.

The table gives every step, what its hook receives and what the hook may do; steps 3, 4, 5, 6 and 8 are the five phases, `parse`, `load`, `annotate`, `validate` and `report`.

| Step | What the plugin host does                                       | Hook                  | The hook receives                                                                                                                 | The hook may                                                  |
| ---- | --------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1    | reads the journal's frontmatter, in the core                    | none                  |                                                                                                                                   |                                                               |
| 2    | options, for each plugin and each journal                       | `options`             | its declared option keys, the journal's name and the set's names, `diagnose`                                                      | return typed options, kept as a plugin service of the journal |
| 3    | parse: directive parsers, in file order                         | `directives[keyword]` | a `DirectiveView`, `diagnose`, `annotate`                                                                                         | write directive columns, report                               |
| 4    | load, which may await                                           | `load`                | `tables`, `journalName`, `journalNames`, `annotation`, `use`, `useIn`, `diagnose`, `provide`                                      | provide plugin services; return a promise                     |
| 5    | annotate: columns and plugin services                           | `annotate`            | as load, plus `annotate`                                                                                                          | write columns on any annotated table, provide plugin services |
| 6    | validate: diagnostics                                           | `validate`            | `tables`, the journal's names, `annotation`, `use`, `useIn`, `diagnose`                                                           | report                                                        |
| 7    | gives the run result, which the orchestrator keeps in its cache | none                  |                                                                                                                                   |                                                               |
| 8    | report, over the focus journal, on request                      | `reports[name]`       | the focus journal's `tables`, `journalName`, `journalNames`, `annotation`, `use`, `useIn`, `useIfProvided`, `args`, `decimalsMax` | return `{ text, rows }`                                       |

Only `load` may be asynchronous, and each plugin's `load` for each journal is awaited one at a time; the host throws when another hook returns a promise. Before `parse`, the host reads each journal's frontmatter and calls each plugin's `options` function synchronously. A directive no plugin claims is reported as `core/unclaimed-directive`.

A hook's context is sealed when the hook ends, and a later call to `diagnose`, `annotate` or `provide` throws. In `load` that means when the returned promise settles, so await every asynchronous step.

## Journal sets

A run takes a map from journal names to the tables `parse()` reads for each, `parse(text).tables`, and the name of the focus journal. Each hook runs once per journal, in the map's order, so a plugin never loops over the set. The context carries `journalName`, the journal's `tables`, and `journalNames`, the names of every journal of the set in the map's order. Another journal's tables are its `journalTablesKey` plugin service, read with `useIn`. Plugin services and options are kept per journal, and a report is about the focus journal. See [Journal sets](../extensions/journal-sets.md).

## Plugin services

A plugin service is a typed value one plugin provides and later plugins and reports read. Declare a key with `defineService<T>(name)`, as a column is declared with `defineColumn`. Keys compare by identity, so export the key from the providing module.

| Call                      | Where                                   | What it does                                                                                                                                                                                                                                                                                          |
| ------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provide(key, value)`     | `load`, `annotate`                      | Stores the value for the journal being visited. Providing a key twice for a journal throws.                                                                                                                                                                                                           |
| `use(key)`                | `load`, `annotate`, `validate`, reports | Reads the value for the journal being visited. Throws when nothing was provided; list the provider in `requires`.                                                                                                                                                                                     |
| `useIn(journalName, key)` | the same                                | Reads the value for another journal. Within one phase it sees what earlier plugins provided there, not what this plugin has yet to provide for a journal it has not visited.                                                                                                                          |
| `useIfProvided(key)`      | reports                                 | Reads the value for the focus journal, or `undefined` when no loaded plugin provided it, so a report can use the plugin service of an optional plugin without listing it in `requires`. Only reports have it: by then every plugin has run, so the answer never depends on the order plugins load in. |

## The journal tables

Every hook gets the journal it visits as rows and columns, its `tables`, which the host also provides as the plugin service `journalTablesKey`, so `useIn(journalName, journalTablesKey)` reads another journal of the set. The tables list entries by kind, as views, each list in file order:

| Field                     | What it holds                                              |
| ------------------------- | ---------------------------------------------------------- |
| `transactions`            | Every transaction.                                         |
| `directives(keyword)`     | Every directive with that keyword, such as `"account"`.    |
| `commentBlocks(argument)` | Every `comment` or `test` block opened with that argument. |
| `entries`                 | Every entry of the journal, of any kind.                   |

There is no list of postings: walk each transaction's `postings`. `entries` holds transactions, directives, comments, comment blocks and invalid entries, each with its `kind`. A plugin that needs the order in which entries of different kinds interleave walks `entries`, and skips the ones whose `kind` is `"invalid"`, the lines the core could not read. A view has the field names of the entry it stands for, such as a transaction's `date`, `payee` and `postings` or a posting's `account`, `amount`, `lot` and `cost`, with `start`, `end` and `text`, and reads them from the tables each time they are read. A directive function receives its directive's view as its first argument.

A view's getters make a new object on every read, and two lists, such as `entries` and `transactions`, may or may not hold the same object for one entry, so a view's identity means nothing and a view is never a map key: key by its `row`, a number that names the entry within one run and one journal. A row says nothing about which journal it belongs to, so a plugin service that names entries holds their views, never bare rows. Across edits, a transaction is named by its uuid, not its row.

Views are the API a plugin can rely on from one release to the next. The built-in plugins also read the tables' raw columns through `@ledgerlib/core/columns`, for passes that must be fast. That layout, its row numbers, flag bits and exact-quantity table, may change in any release. A plugin the command-line tool loads reads it through `ledgerlib.columns`, and names an exact version of `@ledgerlib/core` as its range; see [Sharing a plugin](#sharing-a-plugin). A pass that walks rows makes the view of one row with that module's `viewsOf(tables)`: write `const views = viewsOf(tables)`, then `views.transaction(row)`, `views.posting(row)` or `views.comment(row)`, where a comment's row is its row in the tree. Each call makes a new view. Rows come through `viewsOf`, lists through the tables. Destructuring, as in `const { transaction } = viewsOf(tables)`, works where no local shares the name.

## Annotations

An annotation is derived meaning attached to a transaction, posting or directive without changing the source, stored as a column: one value per row of that table. Make a key in two steps: `defineColumn(table)` takes the table, `"transaction"`, `"posting"` or `"directive"`, and gives a function that makes that table's keys from a label and the type of the value, as in `defineColumn("directive")<string>("payees/name")`. The label is `<plugin>/<column>`, such as `payees/name`. Keep the function to define several columns of one table:

```ts
const postingColumn = defineColumn("posting");
export const categoryKey = postingColumn<string>("budget/category");
export const envelopeKey = postingColumn<number>("budget/envelope");
```

The key is the column's identity, so export it from the module that defines it; a run refuses two different keys with one label. Directive functions and `annotate` write with `annotate(entry, key, value)`; `load`, `annotate`, `validate` and reports read with `annotation(entry, key)`, which returns `undefined` when nothing was written. The entry is a view of a row of the key's table, and every view of one entry reaches the same value. The key's type names its table, so TypeScript refuses a posting key on a view of another table, as in `annotate(transaction, categoryKey, "rent")`, and refuses a view whose table it cannot tell, such as one typed `AnnotationTarget`: narrow it to the key's table first. A plugin in JavaScript, or one cast past the types, gets the same refusals when it runs: passing anything but a view, a key on an entry of another table, or a table other than the three to `defineColumn`, throws.

The compile-time check has limits, and each is still caught when the plugin runs unless stated:

- A table that is not a literal, such as a variable typed `AnnotatedTable` or a conditional, gives a key of every table it could be, which accepts a view of any of them.
- A key passed through a type you write yourself, or an object literal written in place of a key, loses its table and value types. The table is still checked when it runs, but nothing checks a value's type at run time.
- There is no type for a list of keys of different tables. A list TypeScript infers can be narrowed by `key.table`, and keys of one table with different value types are written one at a time.

## Rules and diagnostics

Declare a rule in `rules` with a plugin-local id of lowercase letters, digits and single hyphens, such as `unused-payee`. A hook reports it with `diagnose(rule, location, message)`, and the host codes the diagnostic `<plugin>/<rule>`, such as `payees/unused-payee`. Pass any `Span`, including `Metadata.span` or a comment block's `bodySpan`, or pass a view directly. A view exposes `start` and `end` as half-open offsets measured in UTF-16 code units into the journal text, and its `text`. The host copies the supplied `start` and `end` into a new diagnostic `span` object. Reporting an undeclared rule throws. The severity is the first that applies: the journal's frontmatter when it makes the rule stricter, the host config's `rules`, then the default. `off` drops the diagnostic. Say what is wrong and what to do.

Give a rule a `floor`, `"warning"` or `"error"`, when lowering it would let ledgerlib read a journal otherwise than ledger without saying so: `"error"` when ledger would read the postings themselves otherwise, `"warning"` when only a value or a report your plugin cannot compute as ledger does would differ. The host refuses a config that sets the rule below its floor, and a floor above the rule's own severity. Most rules have none.

## Options

A journal's frontmatter may set options with `#ledgerlib option <name> <option> <value>` lines, and the host's config may set them under `options.<name>`, which the config file sets with the same option lines. Read them with `defineOptions(key, names, read)`. `names` lists every option key the plugin reads. `read` receives an object with only those keys (empty when none are set), frozen one level deep, and a context holding the journal's `journalName`, the names of the run's journals as `journalNames`, and `diagnose`. It returns a typed value, which the host provides as a plugin service under `key`, so later hooks read it with `use(key)`. The host reports any other key itself as [`core/unknown-option`](diagnostics.md#core), naming the options the plugin has, so a plugin never checks for unknown keys. A value under a declared key can be nested to any depth, so when one has the wrong shape, say what kind of value it is, such as "a list", rather than printing it.

Options that describe one journal, such as the journals it reads prices from or how it is laid out, can be kept out of the config: `defineOptions(key, names, read, { journalOnly: true })`. The host then refuses any config that sets options for the plugin, collecting the issue as `core/journal-only-options` in the `ConfigOptionsError`. To read journal-only options from one journal outside a run, as the [format](../commands/format.md) command does, call `readJournalOptions({ journalName, tables }, plugin, key)` with the `tables` that `parse()` returns: it gives whether the frontmatter uses the plugin, the typed options and the diagnostics, each on its line.

Options that loosen a journal's own rules, such as which journals' unpaired journal postings to leave unreported, can be kept out of the journals instead: `defineOptions(key, names, read, { configOnly: true })`. The host then warns on each of a journal's option lines for the plugin as [`core/frontmatter-config-only-option`](diagnostics.md#core) and reads none of them, so your hook gets the config's options or empty ones. A plugin's options cannot be both.

When the config holds options for a plugin, they replace the journal's frontmatter options for that plugin in every journal of the run; the keys are never merged. Report a bad option with `context.diagnose(rule, message)`. For options from a journal's lines it points at the plugin's first option line, or at the line that says the journal uses it. When every line naming the plugin was refused, such as an option line whose value is not JSON, your hook gets empty options and `diagnose` points at the first refused line. A journal with no line naming the plugin has nothing to point at, so `diagnose` throws there: the defaults must be valid. An issue in options the config set has no line to point at, so `host.run` rejects with a `ConfigOptionsError` listing the journal, rule code and message of each issue. A severity in the config does not soften it.

## Reports

A report is a function from a context to `{ text, rows }`. It gets the readers `validate` gets, plus `args`, the strings the caller passed, `useIfProvided`, and `decimalsMax`, the decimals cap the config sets, 5 by default: carry a row's amounts exactly, as the built-in reports do: in full when the decimals end, and otherwise rounded at the larger of `decimalsMax` and the places your text shows, with the exact value beside it as `fraction`, the `FractionFields` of `AmountFields`. The caller runs it with `result.report(name, args)` and gets the same object back. The command-line tool, the MCP server and the orchestrator offer a fixed list of reports, so only a program that runs the plugin host itself can ask for a plugin's own report.

`text` is what the report prints. `rows` is the same report as plain values, so a program reads the numbers without parsing the text: a list of objects, each with a `kind` of your choosing, such as `"payee"`, and fields holding only strings, numbers, booleans, `null`, lists and objects of those. Write an amount as a commodity and a quantity string rather than a number, so no digit is lost. Give a row of one `kind` the same fields every time. A report with nothing to add returns `rows: []`.

When a report is given arguments it cannot read, throw an error that says what is wrong and what to write instead. The built-in reports throw `ReportArgsError`, exported by `@ledgerlib/plugins`, which the command-line tool and the [MCP server](../commands/mcp-server.md) turn into an issue in the answer.

## An example

This plugin claims a `payee` directive, collects declared payees as a plugin service, warns about one with no transaction, reads a `top` option and provides a `payee-count` report. It is written as a plugin factory, so the command-line tool can load it as it is (see [Sharing a plugin](#sharing-a-plugin)): a function that takes the ledgerlib API and returns the plugin. Its types come from `import type` lines, which leave nothing behind when it is built.

```ts
import type { DirectiveView } from "@ledgerlib/core";
import type { Ledgerlib } from "@ledgerlib/plugins";

export const payees = (ledgerlib: Ledgerlib) => {
  const { defineColumn, defineOptions, definePlugin, defineService } = ledgerlib;
  const directiveColumn = defineColumn("directive");
  const payeeNameKey = directiveColumn<string>("payees/name");
  const declaredPayeesKey = defineService<ReadonlyMap<string, DirectiveView>>("payees/declared");
  const payeeOptionsKey = defineService<{ readonly top: number | undefined }>("payees/options");

  return definePlugin({
    name: "payees",
    directives: {
      payee: (directive, context) => {
        if (directive.argument === "") {
          context.diagnose(
            "missing-payee-name",
            directive,
            'Write the directive as "payee Grocery store".',
          );
          return;
        }
        context.annotate(directive, payeeNameKey, directive.argument);
      },
    },
    rules: {
      "missing-payee-name": { description: "A payee directive has no name.", severity: "error" },
      "invalid-top": {
        description: "The top option is not a whole number of 1 or more.",
        severity: "error",
      },
      "unused-payee": { description: "A declared payee has no transaction.", severity: "warning" },
    },
    options: defineOptions(payeeOptionsKey, ["top"], (options, context) => {
      const { top } = options;
      if (top !== undefined && (typeof top !== "number" || !Number.isInteger(top) || top < 1)) {
        context.diagnose(
          "invalid-top",
          'The payees option "top" must be a whole number of 1 or more.',
        );
        return { top: undefined };
      }
      return { top };
    }),
    annotate: ({ tables, annotation, provide }) => {
      const declared = new Map<string, DirectiveView>();
      for (const directive of tables.directives("payee")) {
        const name = annotation(directive, payeeNameKey);
        if (name !== undefined) {
          declared.set(name, directive);
        }
      }
      provide(declaredPayeesKey, declared);
    },
    validate: ({ tables, use, diagnose }) => {
      const used = new Set(tables.transactions.map((transaction) => transaction.payee));
      for (const [name, directive] of use(declaredPayeesKey)) {
        if (!used.has(name)) {
          diagnose(
            "unused-payee",
            directive,
            `The payee "${name}" is declared but has no transaction.`,
          );
        }
      }
    },
    reports: {
      "payee-count": ({ journalName, journalNames, tables, use, useIn }) => {
        const counts = new Map<string, number>();
        for (const { payee } of tables.transactions) {
          counts.set(payee, (counts.get(payee) ?? 0) + 1);
        }
        const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const { top } = use(payeeOptionsKey);
        const shown = ranked.slice(0, top ?? ranked.length);
        const lines = shown.map(([payee, count]) => `${count}  ${payee}`);
        for (const other of journalNames) {
          if (other !== journalName) {
            lines.push(`(${other} declares ${useIn(other, declaredPayeesKey).size} payees)`);
          }
        }
        return {
          text: lines.join("\n"),
          rows: shown.map(([payee, count]) => ({ kind: "payee", payee, count })),
        };
      },
    },
  });
};
```

A program that builds its own host makes the plugin by calling the factory with `ledgerlib`, the API `@ledgerlib/plugins` exports, and runs it over two journals: `personal` sets `top` in its frontmatter, and `household` has a `payee` directive with no name.

```ts
import { createHost, parse } from "@ledgerlib/core";
import { ledgerlib } from "@ledgerlib/plugins";
import { payees } from "./payees.js";

const personalSource = `#ledgerlib option payees top 2

payee Grocery store
payee Employer
payee Gym

2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries         20.00 USD
    Assets:Bank:Checking

2024-01-12 Grocery store
    Expenses:Groceries         30.00 USD
    Assets:Bank:Checking

2024-01-15 Cafe
    Expenses:Dining            10.00 USD
    Assets:Bank:Checking
`;

const householdSource = `payee Utility company

2024-01-03 Utility company
    Expenses:Utilities         50.00 USD
    Assets:Bank:Checking

payee
`;

const host = createHost({ plugins: [payees(ledgerlib)] });
const result = await host.run({
  focus: "personal",
  journals: new Map([
    ["personal", parse(personalSource).tables],
    ["household", parse(householdSource).tables],
  ]),
});

for (const { journal, severity, code, message } of result.diagnostics) {
  console.log(`${journal}: ${severity}: ${message} [${code}]`);
}
const { text, rows } = result.report("payee-count", []);
console.log(text);
console.log(JSON.stringify(rows));
```

It prints:

```text
household: error: Write the directive as "payee Grocery store". [payees/missing-payee-name]
personal: warning: The payee "Gym" is declared but has no transaction. [payees/unused-payee]
2  Grocery store
1  Cafe
(household declares 1 payees)
[{"kind":"payee","payee":"Grocery store","count":2},{"kind":"payee","payee":"Cafe","count":1}]
```

Each diagnostic names its journal. The report lists the top two payees of `personal` because of its `top` option, and reads what `household` declared with `useIn`. The last line is the report's `rows`, one for each payee listed.

## Sharing a plugin

The command-line tool loads a plugin you write from a file beside its [config file](configuration.md), or from an installed npm package; [Importing plugins](importing-plugins.md) has the rules for both. Either way the module's default export is the plugin factory, so the module that holds the factory above ends with this line:

```ts
export default payees;
```

The tool calls the factory once, with the ledgerlib API, and loads the plugin it returns. It reads the plugin's fields once, when it loads it, and uses those values for the whole run, so a getter on the plugin is never read again. The API holds what a plugin uses at run time, so the plugin needs no ledgerlib package of its own and shares the tool's keys and views wherever it is installed:

| Part                | What it holds                                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ledgerlib`         | What `@ledgerlib/core` exports for plugins, such as `definePlugin`, `defineColumn`, `defineService`, `defineOptions`, `parse` and `journalTablesKey`.             |
| `ledgerlib.columns` | What `@ledgerlib/core/columns` exports: the tables' layout, such as `columnsOf` and `viewsOf`. It may change in any release.                                      |
| `ledgerlib.plugins` | The built-in plugins' keys and helpers that `@ledgerlib/plugins` exports, such as `filledAmountsKey`, `commodityStylesKey`, `ReportArgsError` and `formatAmount`. |
| `ledgerlib.version` | The version of the tool's `@ledgerlib/core`.                                                                                                                      |

The API leaves out what only a program that builds its own host needs: `createHost`, `defineConfig`, `readJournalOptions`, the errors a host throws and the built-in plugins themselves.

The `Ledgerlib` type covers every part but `ledgerlib.columns`, because the tables' layout may change in any release. A plugin that reads the layout names its type from that unstable subpath, and declares an exact version of the core as its peer range, such as `"0.1.4"`:

```ts
import type { Columns } from "@ledgerlib/core/columns";
import type { Ledgerlib } from "@ledgerlib/plugins";

export default (ledgerlib: Ledgerlib & { readonly columns: Columns }) => {
  const { columnsOf } = ledgerlib.columns;
  return ledgerlib.definePlugin({
    name: "transaction-count",
    validate: ({ tables }) => {
      console.log(columnsOf(tables).transactions.count);
    },
  });
};
```

The package must name an entry point under the `default` or `require` condition of `exports`. A package that exports only under `import` cannot be loaded. This `package.json` is enough:

```json
{
  "name": "@example.com/ledgerlib-payees",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "peerDependencies": {
    "@ledgerlib/core": "^0.1.0"
  },
  "peerDependenciesMeta": {
    "@ledgerlib/core": { "optional": true }
  },
  "devDependencies": {
    "@ledgerlib/core": "^0.1.0",
    "@ledgerlib/plugins": "^0.1.0"
  }
}
```

A person uses it by installing it in the project that holds their [config file](configuration.md) and naming it on an [import line](importing-plugins.md). The tool may be installed in that project or elsewhere, such as globally. The package has no dependency on a ledgerlib package at run time, because its types come from `import type` lines, which leave nothing in the built file, and everything else comes from the API. The ledgerlib packages its types come from are development dependencies. It names the versions of `@ledgerlib/core` it was made for as an optional peer dependency: optional, so a package manager never installs a copy of the core for it, and a range, so a tool whose core is outside the range refuses the plugin on its import line, naming both, before any of its code runs. Below 1.0, a release that breaks a plugin raises the minor version, so `^0.1.0` takes every 0.1 release and no other. That promise covers the `Ledgerlib` type and what it names, and not `ledgerlib.columns`. A factory that returns a plugin made by a copy of `@ledgerlib/core` it imported itself is refused on its import line ([`core/second-copy`](diagnostics.md#core)), since that copy cannot share keys and views with the tool; take `definePlugin` from the API instead.

```text
#ledgerlib plugin import @example.com/ledgerlib-payees
```

A plugin kept as a file needs no package: built to JavaScript and saved beside the config file, it is imported with `./` and its path, such as `#ledgerlib plugin import ./payees.mjs`. The file must stay inside the config file's folder, and its default export is the factory, as a package's is. A file has no peer dependencies, so no range is checked; it can compare `ledgerlib.version` itself.

::: details Full journal: `household.journal`

```text
payee Grocery store
payee Employer
payee Gym

2024-01-02 Employer
    Assets:Bank:Checking     1,000.00 USD
    Income:Salary

2024-01-05 Grocery store
    Expenses:Groceries         20.00 USD
    Assets:Bank:Checking
```

:::

```sh
ledgerlib plugins
```

```text
Config file: config.ledgerlib
  commodities
  accounts
  balancing
  budget (reports: budget)
  journal-references
  tags
  prices
  uuid (reports: transactions)
  balance (reports: balance)
  register (reports: register)
  lots (reports: lots)
  instruments (reports: instruments)
  format
  print (reports: print)
  payees (reports: payee-count)
```

An imported plugin is added after the built-in ones, and its rules and options work like theirs. The command-line tool has no command for a plugin's own reports, so the plugin shows up through its diagnostics and by changing what other commands print.

```sh
ledgerlib balance household.journal
```

```text
household.journal:3:1: warning: The payee "Gym" is declared but has no transaction. [payees/unused-payee]
          980.00 USD  Assets:Bank:Checking
           20.00 USD  Expenses:Groceries
       -1,000.00 USD  Income:Salary
--------------------
                   0
```

A plugin whose name a built-in plugin already uses is refused, unless the config file turns that built-in off with `#ledgerlib plugin disable <name>`, so the import takes its place. A program that embeds ledgerlib calls the factory itself, with the `ledgerlib` that `@ledgerlib/plugins` exports, and passes the plugin in its own config instead.
