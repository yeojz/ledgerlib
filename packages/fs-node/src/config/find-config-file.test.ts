import { describe, expect, it } from "vitest";
import { findConfigFile } from "./find-config-file.js";

function filesIn(...paths: string[]): (path: string) => boolean {
  return (path) => paths.includes(path);
}

describe("findConfigFile", () => {
  it("finds the file in the starting directory", () => {
    expect(
      findConfigFile("/home/example/books", filesIn("/home/example/books/config.ledgerlib")),
    ).toBe("/home/example/books/config.ledgerlib");
  });

  it("walks up to the nearest ancestor holding the file", () => {
    expect(
      findConfigFile(
        "/home/example/books/2025/q1",
        filesIn("/home/example/config.ledgerlib", "/config.ledgerlib"),
      ),
    ).toBe("/home/example/config.ledgerlib");
  });

  it("checks the filesystem root", () => {
    expect(findConfigFile("/home/example", filesIn("/config.ledgerlib"))).toBe("/config.ledgerlib");
  });

  it("returns undefined when no directory holds the file", () => {
    expect(findConfigFile("/home/example", filesIn())).toBeUndefined();
  });
});
