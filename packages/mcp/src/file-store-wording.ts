/**
 * What an agent is told about the file store, in its own words: an address is a path inside the
 * folder, the listing reads the folder and its direct subfolders, and a write can create a file.
 * The server takes this as its `StoreWording` when it serves the file store, so nothing else in it
 * speaks of files.
 */
export function fileStoreWordingOf(extensions: readonly string[]): {
  readonly address: string;
  readonly listing: string;
  readonly creates: string;
} {
  const endings = extensions.join(" or ");
  return {
    address:
      "In this server an address is a path relative to the folder it was started on, such as personal.journal.",
    listing: `The journal files in the server's folder and its direct subfolders whose names end in ${endings}.`,
    creates: "A missing file in an existing folder is created; folders are not created.",
  };
}
