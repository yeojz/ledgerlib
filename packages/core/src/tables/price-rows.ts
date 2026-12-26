import type { Amount } from "../amount/amount.js";
import type { CalendarDate } from "../parser/date.js";
import type { ClockTime } from "../parser/clock-time.js";
import { parseClockTime } from "../parser/clock-time.js";
import { parseCalendarDate } from "../parser/date.js";
import { TOKEN_KIND } from "./row-kinds.js";
import { NONE, childOfKind, textOfRow } from "./table-columns.js";
import type { TableColumns } from "./table-columns.js";

/**
 * What a `P` directive's fields are, decoded once from its directive row: its date, its time
 * when one is written, the commodity it prices, and the amount row of its price. A price
 * directive's view reads these, so a hot pass and a view decode a price line the same way.
 */
export type PriceRowFields = {
  readonly date: CalendarDate;
  readonly time?: ClockTime;
  readonly commodity: string;
  readonly priceAmountRow: number;
};

/**
 * The exact amount at amount row `row`: a quantity of more than 15 digits is in `exactQuantities`.
 * A row outside the amounts table, such as `NONE`, throws, rather than reading as an amount.
 */
export function amountOfRow(columns: TableColumns, row: number): Amount {
  const { amounts, exactQuantities, names } = columns;
  if (!Number.isInteger(row) || row < 0 || row >= amounts.count) {
    throw new RangeError(`Amount row ${String(row)} is not in the amounts table`);
  }
  return {
    quantity: exactQuantities.get(row) ?? BigInt(amounts.quantity[row] ?? 0),
    scale: amounts.scale[row] ?? 0,
    commodity: names[amounts.commodity[row] ?? 0] ?? "",
  };
}

function tokenText(columns: TableColumns, row: number, kind: number): string | undefined {
  const token = childOfKind(columns.tree, row, kind);
  return token === NONE ? undefined : textOfRow(columns, token);
}

/**
 * The commodity that the `P` directive at directive row `directive` prices, with nothing else
 * decoded, or undefined when the directive is not a price.
 */
export function pricedCommodityOfRow(columns: TableColumns, directive: number): string | undefined {
  if ((columns.directives.price[directive] ?? NONE) === NONE) {
    return undefined;
  }
  const row = columns.directives.row[directive] ?? 0;
  return tokenText(columns, row, TOKEN_KIND.commodity) ?? "";
}

/** The fields of the `P` directive at directive row `directive`, or undefined when it is not a price. */
export function priceFieldsOfRow(
  columns: TableColumns,
  directive: number,
): PriceRowFields | undefined {
  const priceAmountRow = columns.directives.price[directive] ?? NONE;
  if (priceAmountRow === NONE) {
    return undefined;
  }
  const row = columns.directives.row[directive] ?? 0;
  const date = parseCalendarDate(tokenText(columns, row, TOKEN_KIND.date) ?? "");
  const timeText = tokenText(columns, row, TOKEN_KIND.time);
  const time = timeText === undefined ? undefined : parseClockTime(timeText);
  return {
    date: date ?? { year: 0, month: 0, day: 0 },
    ...(time === undefined ? {} : { time }),
    commodity: pricedCommodityOfRow(columns, directive) ?? "",
    priceAmountRow,
  };
}
