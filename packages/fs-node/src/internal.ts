// What the command-line tool and the MCP server share with fs-node and users should not rely on:
// it may change in any release. The public entry is index.ts.
export {
  ConfigError,
  loadConfig,
  loadNamedConfig,
  loadNamedConfigFile,
  type ConfigIo,
} from "./config/load-config.js";
export { createNodeConfigIo } from "./create-node-config-io.js";
export {
  createNodeFolderIo,
  type FolderIo,
  type FolderRead,
  type PathFailure,
  type RealPath,
} from "./create-node-folder-io.js";
export { resolveIncludeInFolders, type DiskSpace } from "./resolve-include-in-folders.js";
export { decodeUtf8Strictly } from "./strict-utf8.js";
