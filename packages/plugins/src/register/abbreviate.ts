import { remoteSeparator } from "../resolved-account/resolved-account.js";
import { displayWidth, keepLeadingColumns, keepTrailingColumns } from "../text-width/text-width.js";

const abbreviatedSegmentColumns = 2;
const ellipsisColumns = 2;
const ellipsis = ".".repeat(ellipsisColumns);

export function truncatePayee(payee: string, width: number): string {
  if (displayWidth(payee) <= width) {
    return payee;
  }
  return keepLeadingColumns(payee, width - ellipsisColumns) + ellipsis;
}

function ellipsizeStart(text: string, width: number): string {
  return ellipsis + keepTrailingColumns(text, width - ellipsisColumns);
}

// ledger drops spaces left at the end of a segment it cut, so the result can be narrower than the column.
function cutSegmentTo(segment: string, columns: number): string {
  return keepLeadingColumns(segment, columns).replace(/ +$/, "");
}

function abbreviateSegment(segment: string): string {
  return cutSegmentTo(segment, Math.min(displayWidth(segment), abbreviatedSegmentColumns));
}

function cutSegmentBy(segment: string, columns: number): string {
  return cutSegmentTo(segment, displayWidth(segment) - columns);
}

// Stand-in: ledger's split of the cuts across three or more segments was not observed, so the
// earliest segment loses columns first. Replace once ledger's split is observed.
function distributeCutsEarliestFirst(segments: string[], overflow: number): string[] {
  let remaining = overflow;
  const shortened = segments.slice(0, -1).map((segment) => {
    const width = displayWidth(segment);
    const target = Math.max(width - remaining, Math.min(width, abbreviatedSegmentColumns));
    remaining -= width - target;
    return cutSegmentTo(segment, target);
  });
  return [...shortened, segments[segments.length - 1] ?? ""];
}

function shortestForm(segments: readonly string[]): string {
  const last = segments[segments.length - 1] ?? "";
  return [...segments.slice(0, -1).map(abbreviateSegment), last].join(":");
}

// Returns `width` columns when the account is wider, except that spaces ledger trims after a cut
// segment make the result narrower.
export function abbreviateAccount(account: string, width: number): string {
  const accountWidth = displayWidth(account);
  if (accountWidth <= width) {
    return account;
  }
  const segments = account.split(":");
  if (segments.length === 1) {
    return ellipsizeStart(account, width);
  }
  const last = segments[segments.length - 1] ?? "";
  const minimal = shortestForm(segments);
  const minimalWidth = displayWidth(minimal);
  if (minimalWidth > width) {
    return ellipsizeStart(minimal, width);
  }
  if (minimalWidth === width) {
    return minimal;
  }
  const overflow = accountWidth - width;
  if (segments.length === 2) {
    return `${cutSegmentBy(segments[0] ?? "", overflow)}:${last}`;
  }
  return distributeCutsEarliestFirst(segments, overflow).join(":");
}

const remoteMarker = `${ellipsis}${remoteSeparator}`;

/**
 * Keeps a resolved account marked as one when it is cut: `..:@:` and the tail of the remote
 * account, after the other journal's name when the remote account starts with it, so two
 * journals' postings to accounts of one name stay apart when cut.
 */
export function abbreviateResolvedAccount(
  account: string,
  remoteAccount: string,
  width: number,
  remoteJournal?: string,
): string {
  if (displayWidth(shortestForm(account.split(":"))) > width) {
    const kept = remoteJournal === undefined ? "" : `${remoteJournal}:`;
    const room = width - displayWidth(remoteMarker) - displayWidth(kept);
    if (kept !== "" && remoteAccount.startsWith(kept) && room > 0) {
      const rest = remoteAccount.slice(kept.length);
      const tail = displayWidth(rest) <= room ? rest : keepTrailingColumns(rest, room);
      return remoteMarker + kept + (tail.startsWith(":") ? tail.slice(1) : tail);
    }
    return shortenedRemote(remoteAccount, width);
  }
  return abbreviateAccount(account, width);
}

// `..:@:` and as much of the end of the remote account as fits.
function shortenedRemote(remoteAccount: string, width: number): string {
  const room = width - displayWidth(remoteMarker);
  // keepTrailingColumns pads a short text with dots, which would read as part of the name.
  const tail =
    displayWidth(remoteAccount) <= room ? remoteAccount : keepTrailingColumns(remoteAccount, room);
  // A tail cut just before a colon would read as `:@::`, an empty segment after the marker.
  return remoteMarker + (tail.startsWith(":") ? tail.slice(1) : tail);
}
