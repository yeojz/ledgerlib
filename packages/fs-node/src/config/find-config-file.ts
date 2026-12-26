import { dirname, join } from "node:path";

export const configFileName = "config.ledgerlib";

export function findConfigFile(
  startDirectory: string,
  isFile: (path: string) => boolean,
): string | undefined {
  for (let directory = startDirectory; ; directory = dirname(directory)) {
    const candidate = join(directory, configFileName);
    if (isFile(candidate)) {
      return candidate;
    }
    if (dirname(directory) === directory) {
      return undefined;
    }
  }
}
