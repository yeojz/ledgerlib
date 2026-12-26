import { describe, expect, it } from "vitest";
import { fileStoreWordingOf } from "./file-store-wording.js";

describe("fileStoreWordingOf", () => {
  it("says an address is a path in the folder, and names the listed extensions", () => {
    const wording = fileStoreWordingOf([".journal", ".ledger"]);
    expect(wording.address).toContain("a path relative to the folder");
    expect(wording.listing).toBe(
      "The journal files in the server's folder and its direct subfolders whose names end in .journal or .ledger.",
    );
    expect(wording.creates).toBe(
      "A missing file in an existing folder is created; folders are not created.",
    );
  });
});
