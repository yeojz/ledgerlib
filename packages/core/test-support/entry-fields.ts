import type { Amount } from "../src/amount/amount.js";
import type { CommodityStyle } from "../src/amount/commodity-style.js";
import type { CalendarDate } from "../src/parser/date.js";
import type { ClockTime } from "../src/parser/clock-time.js";
import type { Metadata } from "../src/parser/comment.js";
import type { TransactionStatus } from "../src/tables/table-columns.js";
import type { Span } from "../src/diagnostics/span.js";

/**
 * The fields plugins read from today's objects, as plain data, so a differential test can
 * compare them with what views over the tables return. Every function reads only
 * the named fields, never `children`, so it projects an object and a view alike.
 */
type SpanLike = { readonly start: number; readonly end: number; readonly text: string };

type AmountLike = SpanLike & { readonly value: Amount; readonly style: CommodityStyle };

type CommentLike = SpanLike & {
  readonly marker: string;
  readonly body: string;
  readonly metadata?: Metadata | undefined;
};

type PostingLike = SpanLike & {
  readonly account: string;
  readonly amount?: AmountLike | undefined;
  readonly lot?:
    | {
        readonly price?: { readonly amount: AmountLike; readonly fixated: boolean } | undefined;
        readonly date?: CalendarDate | undefined;
        readonly note?: string | undefined;
      }
    | undefined;
  readonly cost?:
    | { readonly kind: "unit" | "total"; readonly amount: AmountLike; readonly fixated: boolean }
    | undefined;
  readonly comments: readonly CommentLike[];
  readonly metadata: readonly Metadata[];
};

type TransactionLike = SpanLike & {
  readonly date: CalendarDate;
  readonly status: TransactionStatus;
  readonly code?: string | undefined;
  readonly payee: string;
  readonly comments: readonly CommentLike[];
  readonly metadata: readonly Metadata[];
  readonly postings: readonly PostingLike[];
};

type PeriodicTransactionLike = SpanLike & {
  readonly period: string;
  readonly comments: readonly CommentLike[];
  readonly metadata: readonly Metadata[];
  readonly postings: readonly PostingLike[];
};

type DirectiveLike = SpanLike & {
  readonly keyword: string;
  readonly argument: string;
  readonly comments: readonly CommentLike[];
  readonly body: readonly (SpanLike & { readonly keyword: string; readonly argument: string })[];
  readonly price?:
    | {
        readonly date: CalendarDate;
        readonly time?: ClockTime | undefined;
        readonly commodity: string;
        readonly price: AmountLike;
      }
    | undefined;
};

type CommentBlockLike = SpanLike & {
  readonly keyword: string;
  readonly argument: string;
  readonly body: string;
  readonly bodySpan: Span;
};

const spanOf = (element: SpanLike): SpanLike => ({
  start: element.start,
  end: element.end,
  text: element.text,
});

const metadataOf = (metadata: Metadata): Metadata => ({
  key: metadata.key,
  value: metadata.value,
  span: { start: metadata.span.start, end: metadata.span.end },
});

export function fieldsOfAmount(amount: AmountLike): unknown {
  return { ...spanOf(amount), value: { ...amount.value }, style: { ...amount.style } };
}

export function fieldsOfComment(comment: CommentLike): unknown {
  return {
    ...spanOf(comment),
    marker: comment.marker,
    body: comment.body,
    metadata: comment.metadata === undefined ? undefined : metadataOf(comment.metadata),
  };
}

export function fieldsOfPosting(posting: PostingLike): unknown {
  const { lot, cost } = posting;
  return {
    ...spanOf(posting),
    account: posting.account,
    amount: posting.amount === undefined ? undefined : fieldsOfAmount(posting.amount),
    lot:
      lot === undefined
        ? undefined
        : {
            price:
              lot.price === undefined
                ? undefined
                : { amount: fieldsOfAmount(lot.price.amount), fixated: lot.price.fixated },
            date: lot.date === undefined ? undefined : { ...lot.date },
            note: lot.note,
          },
    cost:
      cost === undefined
        ? undefined
        : { kind: cost.kind, amount: fieldsOfAmount(cost.amount), fixated: cost.fixated },
    comments: posting.comments.map(fieldsOfComment),
    metadata: posting.metadata.map(metadataOf),
  };
}

export function fieldsOfTransaction(transaction: TransactionLike): unknown {
  return {
    ...spanOf(transaction),
    date: { ...transaction.date },
    status: transaction.status,
    code: transaction.code,
    payee: transaction.payee,
    comments: transaction.comments.map(fieldsOfComment),
    metadata: transaction.metadata.map(metadataOf),
    postings: transaction.postings.map(fieldsOfPosting),
  };
}

export function fieldsOfPeriodicTransaction(periodic: PeriodicTransactionLike): unknown {
  return {
    ...spanOf(periodic),
    period: periodic.period,
    comments: periodic.comments.map(fieldsOfComment),
    metadata: periodic.metadata.map(metadataOf),
    postings: periodic.postings.map(fieldsOfPosting),
  };
}

export function fieldsOfDirective(directive: DirectiveLike): unknown {
  const { price } = directive;
  return {
    ...spanOf(directive),
    keyword: directive.keyword,
    argument: directive.argument,
    comments: directive.comments.map(fieldsOfComment),
    body: directive.body.map((line) => ({
      ...spanOf(line),
      keyword: line.keyword,
      argument: line.argument,
    })),
    price:
      price === undefined
        ? undefined
        : {
            date: { ...price.date },
            time: price.time === undefined ? undefined : { ...price.time },
            commodity: price.commodity,
            price: fieldsOfAmount(price.price),
          },
  };
}

export function fieldsOfCommentBlock(block: CommentBlockLike): unknown {
  return {
    ...spanOf(block),
    keyword: block.keyword,
    argument: block.argument,
    body: block.body,
    bodySpan: { start: block.bodySpan.start, end: block.bodySpan.end },
  };
}
