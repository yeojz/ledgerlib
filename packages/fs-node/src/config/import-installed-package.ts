import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The package name is only known at run time, from the config file, so it cannot be a static import.
export async function importInstalledPackage(
  specifier: string,
  configPath: string,
): Promise<unknown> {
  const resolved = createRequire(configPath).resolve(specifier);
  return import(pathToFileURL(resolved).href);
}
