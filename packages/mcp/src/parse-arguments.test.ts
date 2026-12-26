import { describe, expect, it } from "vitest";
import { parseArguments, usageText } from "./parse-arguments.js";

const directories = new Set(["/home/user/accounts", "/home/user/other"]);
const io = { isDirectory: (path: string) => directories.has(path) };

describe("parseArguments", () => {
  it("takes the folder", () => {
    expect(parseArguments(["/home/user/accounts"], io)).toEqual({
      kind: "run",
      folder: "/home/user/accounts",
      configPath: null,
    });
  });

  it("takes --config before or after the folder", () => {
    const expected = {
      kind: "run",
      folder: "/home/user/accounts",
      configPath: "ledgerlib.json",
    };
    expect(parseArguments(["/home/user/accounts", "--config", "ledgerlib.json"], io)).toEqual(
      expected,
    );
    expect(parseArguments(["--config", "ledgerlib.json", "/home/user/accounts"], io)).toEqual(
      expected,
    );
  });

  it("asks for the usage text with --help or -h, whatever else is given", () => {
    expect(parseArguments(["--help"], io)).toEqual({ kind: "help" });
    expect(parseArguments(["/home/user/missing", "-h"], io)).toEqual({ kind: "help" });
  });

  it("asks for the version with --version, whatever else is given, unless help is asked for too", () => {
    expect(parseArguments(["--version"], io)).toEqual({ kind: "version" });
    expect(parseArguments(["/home/user/missing", "--version"], io)).toEqual({ kind: "version" });
    expect(parseArguments(["--version", "--help"], io)).toEqual({ kind: "help" });
  });

  it("documents --version in the usage text", () => {
    expect(usageText).toContain(
      "  --version        Print the version, then the build it is: the version and the commit, and exit.",
    );
  });

  it("reports a missing folder with what to do next", () => {
    expect(parseArguments([], io)).toEqual({
      kind: "usage",
      message:
        "Missing the folder that holds your journals. Write it as ledgerlib-mcp <folder>, for example ledgerlib-mcp ~/accounts.",
    });
  });

  it("reports a missing folder when only --config is given", () => {
    const outcome = parseArguments(["--config", "ledgerlib.json"], io);
    expect(outcome.kind).toBe("usage");
  });

  it("reports an extra argument", () => {
    expect(parseArguments(["/home/user/accounts", "/home/user/other"], io)).toEqual({
      kind: "usage",
      message:
        'Got a second folder, "/home/user/other". ledgerlib-mcp serves one folder; write it as ledgerlib-mcp <folder>.',
    });
  });

  it("reports an unknown option", () => {
    expect(parseArguments(["/home/user/accounts", "--verbose"], io)).toEqual({
      kind: "usage",
      message:
        'Unknown option "--verbose". The only option is --config <path>; remove the other one.',
    });
  });

  it.each([
    ["--timeout", "timeout"],
    ["--extension", "extensions"],
  ])("points %s at the configuration file", (option, key) => {
    expect(parseArguments(["/home/user/accounts", option, "60"], io)).toEqual({
      kind: "usage",
      message: `Unknown option "${option}". Write #ledgerlib set mcp ${key} <value> in the config file instead, and pass the file with --config <path>.`,
    });
  });

  it("reports --config without a path", () => {
    expect(parseArguments(["/home/user/accounts", "--config"], io)).toEqual({
      kind: "usage",
      message:
        "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
    });
  });

  it("reports --config given twice", () => {
    expect(
      parseArguments(["/home/user/accounts", "--config", "a.json", "--config", "b.json"], io),
    ).toEqual({
      kind: "usage",
      message: "--config was given twice. Keep one --config <path>.",
    });
  });

  it("reports a folder that is not a directory", () => {
    expect(parseArguments(["/home/user/missing"], io)).toEqual({
      kind: "usage",
      message:
        '"/home/user/missing" is not a directory. Give the folder that holds your journals, for example ledgerlib-mcp ~/accounts.',
    });
  });

  it("states the usage in a short text", () => {
    expect(usageText).toContain("Usage: ledgerlib-mcp <folder> [--config <path>]");
    expect(usageText).not.toContain("--timeout");
  });
});
