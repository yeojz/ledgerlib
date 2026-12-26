/** A sub-directive line as these read it: the part of a directive line view they need. */
export type DeclarationLine = { readonly keyword: string; readonly text: string };

/** What ledger reads as a sub-directive's argument: everything after the keyword, a trailing comment included. */
export function ledgerArgument(line: DeclarationLine): string {
  return line.text.trim().slice(line.keyword.length).trim();
}

/** A sentence for a line whose argument holds a comment, which ledger reads as part of the argument; empty otherwise. */
export function commentNote(line: DeclarationLine): string {
  // A `;` joined to the word before it, as in a payee pattern `Shop;Cafe`, is part of the argument, not a comment.
  if (!/\s;/.test(ledgerArgument(line))) {
    return "";
  }
  return ` ledger reads everything after "${line.keyword}" on this line, comments included, as its argument, so move a comment to a line of its own.`;
}
