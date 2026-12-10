import { isAtLeastProviderRelease } from "@octant/domain";

/**
 * Whether a runtime's reported version is at least `floor`, as a release:
 * a prerelease such as `0.145.0-alpha.1` predates `0.145.0`. Shared by the
 * drivers and Settings UI through `@octant/domain`.
 */
export function isAtLeastRelease(
  version: string,
  floor: readonly [number, number, number],
): boolean {
  return isAtLeastProviderRelease(version, floor);
}
