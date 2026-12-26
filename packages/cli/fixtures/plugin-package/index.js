export default (ledgerlib) =>
  ledgerlib.definePlugin({
    name: "transaction-count",
    requires: ["accounts"],
    reports: {
      "transaction-count": (context) => {
        const count = context.tables.transactions.length;
        return { text: `${count} transactions\n`, rows: [{ kind: "count", transactions: count }] };
      },
    },
  });
