import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PackageFetch } from "./packageHttps";
import { extractConnectorFiles } from "./connectorPackageArchive";
import {
  DEFAULT_NPM_REGISTRY_URL,
  downloadNpmTarball,
  fetchPinnedTarballUrl,
  verifyNpmTarballIntegrity,
} from "./npmRegistry";

export interface PinnedConnectorPackage {
  readonly name: string;
  readonly version: string;
  /** The integrity the bundled catalog pins; the registry's own answer never replaces it. */
  readonly integrity: string;
}

/**
 * Put one pinned npm package into `<folder>/node_modules/<name>`. The tarball
 * is accepted only when its bytes match the catalog's integrity, so a registry
 * that serves other bytes for the same version installs nothing. Nothing from
 * the package runs here: no install scripts, no dependency resolution.
 */
export type InstallConnectorPackage = (input: {
  readonly package: PinnedConnectorPackage;
  readonly folder: string;
}) => Promise<void>;

export function createConnectorPackageInstaller(options: {
  readonly fetch: PackageFetch;
  /** False when the person turned package downloads off: no request leaves the host. */
  readonly isFetchAllowed: () => boolean;
  readonly registryUrl?: string;
}): InstallConnectorPackage {
  const registryUrl = options.registryUrl ?? DEFAULT_NPM_REGISTRY_URL;
  return async ({ package: pinned, folder }) => {
    if (!options.isFetchAllowed()) {
      throw new Error(
        "Downloads from the package registry are turned off, so this connector cannot be installed.",
      );
    }
    const url = await fetchPinnedTarballUrl({
      fetch: options.fetch,
      registryUrl,
      packageName: pinned.name,
      requestedVersion: pinned.version,
    });
    const tarball = await downloadNpmTarball({
      fetch: options.fetch,
      registryUrl,
      url,
    });
    verifyNpmTarballIntegrity(tarball, pinned.integrity);
    const root = join(folder, "node_modules", ...pinned.name.split("/"));
    for (const entry of extractConnectorFiles(tarball)) {
      const target = join(root, entry.path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, entry.content, { mode: 0o600 });
    }
  };
}
