export type ArgumentIo = {
  readonly isDirectory: (path: string) => boolean;
};

export type ParsedArguments =
  | { readonly kind: "run"; readonly folder: string; readonly configPath: string | null }
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | { readonly kind: "usage"; readonly message: string };

export const usageText = [
  "Usage: ledgerlib-mcp <folder> [--config <path>]",
  "",
  "Serves the journals in <folder> to an MCP client over standard input and output.",
  "",
  "Options:",
  "  --config <path>  Read the plugins and the server's settings from this config file.",
  "                   Without it, every built-in plugin runs with its defaults.",
  "  --help, -h       Print this text and exit.",
  "  --version        Print the version, then the build it is: the version and the commit, and exit.",
  "",
].join("\n");

// The settings these flags held are now set lines in the config file.
const movedOptions: Readonly<Record<string, string>> = {
  "--timeout": "timeout",
  "--extension": "extensions",
};

function usage(message: string): ParsedArguments {
  return { kind: "usage", message };
}

function unknownOptionMessage(argument: string): string {
  const key = movedOptions[argument];
  if (key !== undefined) {
    return `Unknown option "${argument}". Write #ledgerlib set mcp ${key} <value> in the config file instead, and pass the file with --config <path>.`;
  }
  return `Unknown option "${argument}". The only option is --config <path>; remove the other one.`;
}

export function parseArguments(argv: readonly string[], io: ArgumentIo): ParsedArguments {
  if (argv.includes("--help") || argv.includes("-h")) {
    return { kind: "help" };
  }
  if (argv.includes("--version")) {
    return { kind: "version" };
  }
  let folder: string | undefined;
  let configPath: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (argument === "--config") {
      if (configPath !== undefined) {
        return usage("--config was given twice. Keep one --config <path>.");
      }
      const value = argv[index + 1];
      if (value === undefined) {
        return usage(
          "--config needs the path of a config file. Write it as --config <path>, for example --config config.ledgerlib.",
        );
      }
      configPath = value;
      index += 1;
    } else if (argument.startsWith("-")) {
      return usage(unknownOptionMessage(argument));
    } else if (folder !== undefined) {
      return usage(
        `Got a second folder, "${argument}". ledgerlib-mcp serves one folder; write it as ledgerlib-mcp <folder>.`,
      );
    } else {
      folder = argument;
    }
  }
  if (folder === undefined) {
    return usage(
      "Missing the folder that holds your journals. Write it as ledgerlib-mcp <folder>, for example ledgerlib-mcp ~/accounts.",
    );
  }
  if (!io.isDirectory(folder)) {
    return usage(
      `"${folder}" is not a directory. Give the folder that holds your journals, for example ledgerlib-mcp ~/accounts.`,
    );
  }
  return { kind: "run", folder, configPath: configPath ?? null };
}
