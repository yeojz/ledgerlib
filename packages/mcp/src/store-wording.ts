/**
 * What the server tells an agent about the store it serves, each one or two sentences in the
 * store's own words: the host that attached the store passes them, so the server itself names no
 * file or folder. `fileStoreWordingOf` gives the file store's.
 */
export type StoreWording = {
  /** What an address is, with an example. */
  readonly address: string;
  /** What the journal address listing lists. */
  readonly listing: string;
  /** What a write to an address that holds nothing does. */
  readonly creates: string;
};
