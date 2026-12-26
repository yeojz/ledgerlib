import { brand } from "../one-copy.js";
import { kebabCase } from "./plugin-names.js";
import type { AnnotatedTable, ColumnKey, ServiceKey } from "./types.js";

// Each call returns a fresh object: hosts compare keys by identity, never by name. It carries this
// copy's brand, so another copy handed it can say so.
export function defineService<T>(name: string): ServiceKey<T> {
  return brand({ kind: "service", name });
}

// A label is a plugin name and a column id, both kebab-case like plugin names and rule ids.
const isColumnLabel = (name: string): boolean => {
  const parts = name.split("/");
  return parts.length === 2 && parts.every((part) => kebabCase.test(part));
};
// The run-time list of the annotated tables, which the compiler holds to the registry: a table
// missing here, or one the registry lacks, fails to compile.
const annotatedTableList = {
  transaction: true,
  posting: true,
  directive: true,
} as const satisfies Record<AnnotatedTable, true>;
const annotatedTables: ReadonlySet<unknown> = new Set(Object.keys(annotatedTableList));

/** The annotated tables for a message, in registry order: "transaction, posting or directive". */
function tableChoices(): string {
  const names = Object.keys(annotatedTableList);
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} or ${names.slice(-1).join("")}`;
}

/**
 * Defines plugin columns on an annotated table: `defineColumn("posting")` gives a
 * function that makes that table's keys, so `defineColumn("posting")<T>(name)` defines one
 * column, and the function may be kept to define several. Each column holds one value per row,
 * allocated the first time it is written. `name` labels it in messages as `<plugin>/<column>`,
 * in the convention of rule codes; the returned key, not the label, is its identity.
 */
export function defineColumn<Table extends AnnotatedTable>(
  table: Table,
): <T>(name: string) => ColumnKey<T, Table> {
  // A plugin written in JavaScript, or cast past the types, can name any table.
  if (!annotatedTables.has(table)) {
    throw new TypeError(
      `A plugin column belongs to the ${tableChoices()} table, not ${JSON.stringify(table)}`,
    );
  }
  return <T>(name: string): ColumnKey<T, Table> => {
    if (!isColumnLabel(name)) {
      throw new TypeError(
        `A column is labelled <plugin>/<column>, such as "balancing/filled-amounts", not ${JSON.stringify(name)}`,
      );
    }
    return brand({ kind: "column", name, table });
  };
}
