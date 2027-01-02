import { parse, type CommodityStyle, type DecimalMark } from "@ledgerlib/core";
import { formatAmount, type FormatStyle } from "@ledgerlib/plugins";
import { amountGapOf, lineIndentOf } from "@ledgerlib/plugins/internal";
import { amountOf } from "./amount-of.js";
import { failed, succeeded, type Outcome } from "../outcome.js";
import { checkAmountLengths } from "./check-amount-lengths.js";
import { checkTransactionReadsBack } from "./check-transaction-reads-back.js";
import type { AmountFields, PostingFields, TagFields, TransactionFields } from "../types.js";

/** The uuid and the comment that writes it: `UUID: <uuid>` for a new transaction, or a replaced transaction's own comment as written, which may be a typed tag. */
export type UuidLine = {
  readonly uuid: string;
  readonly body: string;
};

export type TransactionRendering = {
  readonly fields: TransactionFields;
  readonly identity: UuidLine;
  readonly styles: ReadonlyMap<string, CommodityStyle>;
  readonly layout: FormatStyle;
  readonly lineEnding: string;
  /** The journal's decimal mark, which amounts with no style are written in and the text is read back with. */
  readonly decimalMark: DecimalMark;
};

// A quantity with more decimals than the commodity's style keeps is written in full, never rounded.
// A commodity with no style yet is written as the request gives its quantity, a plain decimal with
// no groups, in the journal's decimal mark, so the journal reads it as that quantity.
function renderAmount({
  fields,
  styles,
  decimalMark,
}: {
  fields: AmountFields;
  styles: ReadonlyMap<string, CommodityStyle>;
  decimalMark: DecimalMark;
}): string {
  const style = styles.get(fields.commodity);
  if (style === undefined) {
    const quantity = decimalMark === "." ? fields.quantity : fields.quantity.replace(".", ",");
    return `${quantity} ${fields.commodity}`;
  }
  const amount = amountOf(fields);
  const precision = Math.max(style.precision, amount.scale);
  return formatAmount(amount, new Map([[fields.commodity, { ...style, precision }]]));
}

function renderHeader({ date, status, code, payee, note }: TransactionFields): string {
  const marks = { cleared: "*", pending: "!" } as const;
  const header = [
    date,
    ...(status === undefined ? [] : [marks[status]]),
    ...(code === undefined ? [] : [`(${code})`]),
    payee,
  ].join(" ");
  return note === undefined ? header : `${header}  ; ${note}`;
}

function renderTags({
  tags = [],
  layout,
}: {
  tags: readonly TagFields[] | undefined;
  layout: FormatStyle;
}): readonly string[] {
  return tags.map(({ key, value }) => `${lineIndentOf(layout)}; ${key}: ${value}`);
}

function renderCost({
  cost,
  styles,
  decimalMark,
}: {
  cost: PostingFields["cost"];
  styles: ReadonlyMap<string, CommodityStyle>;
  decimalMark: DecimalMark;
}): string {
  const price = cost?.unit ?? cost?.total;
  if (cost === undefined || price === undefined) {
    return "";
  }
  const marker = cost.unit === undefined ? "@@" : "@";
  return ` ${marker} ${renderAmount({ fields: price, styles, decimalMark })}`;
}

// The posting is laid out as the format plugin lays out every posting, so a written transaction is already formatted.
function renderPosting({
  posting,
  styles,
  layout,
  decimalMark,
}: {
  posting: PostingFields;
  styles: ReadonlyMap<string, CommodityStyle>;
  layout: FormatStyle;
  decimalMark: DecimalMark;
}): readonly string[] {
  let line = `${lineIndentOf(layout)}${posting.account}`;
  if (posting.amount !== undefined) {
    const amount = renderAmount({ fields: posting.amount, styles, decimalMark });
    line += `${amountGapOf(layout, line, amount)}${amount}`;
    line += renderCost({ cost: posting.cost, styles, decimalMark });
  }
  return [
    posting.note === undefined ? line : `${line}  ; ${posting.note}`,
    ...renderTags({ tags: posting.tags, layout }),
  ];
}

function renderTransaction({
  fields,
  identity,
  styles,
  layout,
  lineEnding,
  decimalMark,
}: TransactionRendering): string {
  return [
    renderHeader(fields),
    `${lineIndentOf(layout)}; ${identity.body}`,
    ...renderTags({ tags: fields.tags, layout }),
    ...fields.postings.flatMap((posting) =>
      renderPosting({ posting, styles, layout, decimalMark }),
    ),
  ].join(lineEnding);
}

/**
 * Why a transaction would not read back as its fields: the message naming the field, and whether its
 * amounts alone would not either. Only the amounts follow the journal's styles and decimal mark, so
 * only a failure of theirs may be the journal's; any other field holding ledger syntax is the request's.
 */
export type ReadBackRefusal = { readonly message: string; readonly amounts: boolean };

function readsBack(rendering: TransactionRendering): Outcome<string, string> {
  const text = renderTransaction(rendering);
  const readBack = checkTransactionReadsBack({
    fields: rendering.fields,
    identity: rendering.identity,
    parsed: parse(text, { decimalMark: rendering.decimalMark }),
  });
  return readBack.ok ? succeeded(text) : readBack;
}

const aloneUuid = "00000000-0000-4000-8000-000000000000";

function postingAlone({ amount, cost }: PostingFields, position: number): PostingFields {
  return {
    account: `Assets:Account${position + 1}`,
    ...(amount !== undefined && { amount }),
    ...(cost !== undefined && { cost }),
  };
}

// The postings' amounts and costs under a header, accounts and a uuid that hold no ledger syntax, with no notes or tags.
function amountsAlone(rendering: TransactionRendering): TransactionRendering {
  const [first, second, ...rest] = rendering.fields.postings;
  return {
    ...rendering,
    fields: {
      date: "2000-01-01",
      payee: "Amounts",
      postings: [
        postingAlone(first, 0),
        postingAlone(second, 1),
        ...rest.map((posting, position) => postingAlone(posting, position + 2)),
      ],
    },
    identity: { uuid: aloneUuid, body: `UUID: ${aloneUuid}` },
  };
}

function amountLengths({
  fields: { postings },
  styles,
  decimalMark,
}: TransactionRendering): Outcome<undefined, string> {
  const amounts = postings.flatMap(({ account, amount, cost }) => [
    { field: `amount of "${account}"`, fields: amount },
    { field: `cost of "${account}"`, fields: cost?.unit ?? cost?.total },
  ]);
  const checks = amounts.map(({ field, fields }) =>
    fields === undefined
      ? succeeded(undefined)
      : checkAmountLengths({
          written: renderAmount({ fields, styles, decimalMark }),
          commodity: fields.commodity,
          field,
        }),
  );
  return checks.find((check) => !check.ok) ?? succeeded(undefined);
}

/** The transaction as ledger text without a final line ending, once it is known to read back as the fields given and to hold no amount longer than ledger reads. */
export function renderCheckedTransaction(
  rendering: TransactionRendering,
): Outcome<string, ReadBackRefusal> {
  const rendered = readsBack(rendering);
  if (rendered.ok) {
    const lengths = amountLengths(rendering);
    return lengths.ok ? rendered : failed({ message: lengths.failure, amounts: false });
  }
  return failed({ message: rendered.failure, amounts: !readsBack(amountsAlone(rendering)).ok });
}
