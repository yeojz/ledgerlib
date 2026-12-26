import semver from "semver";

/**
 * Why a host whose core is `hostVersion` refuses the package `packageName`, whose manifest names
 * `range` for @ledgerlib/core among its peer dependencies, or undefined when the range includes
 * that version, by npm's own range rules. A host run from its sources has no version to compare,
 * so it refuses no range.
 */
export function coreRangeIssue(
  packageName: string,
  range: string,
  hostVersion: string,
): string | undefined {
  if (semver.valid(hostVersion) === null) {
    return undefined;
  }
  const quotedName = JSON.stringify(packageName);
  const quotedRange = JSON.stringify(range);
  if (semver.validRange(range) === null) {
    return `The package ${quotedName} names @ledgerlib/core ${quotedRange} in its peerDependencies, which is not a version range. Write a range such as "^${hostVersion}".`;
  }
  if (semver.satisfies(hostVersion, range)) {
    return undefined;
  }
  return `The package ${quotedName} is made for @ledgerlib/core ${quotedRange}, and this ledgerlib is ${hostVersion}, outside that range. Install a version of the package made for ${hostVersion}, or a ledgerlib its range includes.`;
}
