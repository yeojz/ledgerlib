// A journal name stands in for one account segment, so it must survive being written in a posting.
const hardSeparator = /  |\t/;
const postingMarker = /^[([*!]/;

export function isJournalName(name: string): boolean {
  return (
    name !== "" &&
    !name.includes(":") &&
    !hardSeparator.test(name) &&
    name.trim() === name &&
    !postingMarker.test(name)
  );
}
