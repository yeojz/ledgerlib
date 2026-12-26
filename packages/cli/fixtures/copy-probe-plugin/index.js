// An invented third-party plugin written as a factory, as the plugin guide asks: it imports nothing
// at run time and takes the core, its columns and the built-in plugins from the API the tool hands
// it. Each check below works only when what it takes is the tool's own copy; the plugin says what
// it found in one warning.
function attempt(name, check) {
  try {
    const failure = check();
    return failure === undefined ? `${name} ok` : `${name} failed: ${failure}`;
  } catch (error) {
    return `${name} failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export default (ledgerlib) => {
  const { defineColumn, definePlugin, defineService, parse } = ledgerlib;
  const { columnsOf } = ledgerlib.columns;
  const { commodityStylesKey, filledAmountsKey } = ledgerlib.plugins;

  const seenKey = defineColumn("transaction")("copy-probe/seen");
  const viewCheckKey = defineService("copy-probe/view-check");

  return definePlugin({
    name: "copy-probe",
    requires: ["commodities", "balancing"],
    rules: {
      result: { description: "What the copy probe found.", severity: "warning" },
    },
    annotate: (context) => {
      const [first] = context.tables.transactions;
      if (first !== undefined) {
        context.annotate(first, seenKey, true);
      }
      // A view of tables this plugin parsed itself: the host refuses it, since it is not of this run.
      const [foreign] = parse("2024-01-01 Elsewhere\n    Assets:Cash  1 USD\n    Equity:Opening\n")
        .tables.transactions;
      context.provide(
        viewCheckKey,
        attempt("view instanceof", () => {
          try {
            context.annotate(foreign, seenKey, true);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return message.includes("not a journal of this run") ? undefined : message;
          }
          return "a view of other tables was accepted";
        }),
      );
    },
    validate: (context) => {
      const [first] = context.tables.transactions;
      if (first === undefined) {
        return;
      }
      const results = [
        attempt("service key", () =>
          context.use(commodityStylesKey).has("USD") ? undefined : "no style for USD",
        ),
        attempt("column key", () =>
          Array.isArray(context.annotation(first.postings[1], filledAmountsKey))
            ? undefined
            : "no filled amount for the elided posting",
        ),
        attempt("columnsOf", () =>
          columnsOf(context.tables).transactions.count === context.tables.transactions.length
            ? undefined
            : "a count that differs from the views'",
        ),
        context.use(viewCheckKey),
      ];
      context.diagnose("result", first, results.join("; "));
    },
  });
};
