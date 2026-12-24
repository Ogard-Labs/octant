import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  createReleaseFeedVerifier,
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  inspectHeadlessArtifact,
  type ReleaseRing,
  type HeadlessArtifactManifest,
  verifyHeadlessArtifactSignature,
} from "@octant/host-runtime";

/** The nearest directory at or above `path` that holds a node_modules entry. */
export function findNodeModulesAncestor(
  path: string,
  exists: (candidate: string) => boolean = existsSync,
): string | undefined {
  let directory = resolve(path);
  while (true) {
    if (exists(join(directory, "node_modules"))) return directory;
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

export type DownloadedBuildCheck =
  | {
      readonly status: "verified";
      readonly manifest: HeadlessArtifactManifest;
      readonly ring: ReleaseRing;
    }
  | { readonly status: "refused"; readonly reason: string };

/**
 * Checks an unpacked build against this checkout's release keys before the
 * smoke runs anything from it. The install command would check the signature
 * too, but that command is the build's own CLI: a replaced download would
 * already be running as the operator by the time it reported.
 */
export async function verifyDownloadedBuild(
  artifactRoot: string,
  trustedKeys?: Readonly<Record<ReleaseRing, ReadonlyArray<string>>>,
): Promise<DownloadedBuildCheck> {
  let manifestText: string;
  try {
    manifestText = await readFile(join(artifactRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8");
  } catch {
    return { status: "refused", reason: "the build has no readable manifest" };
  }
  let declared;
  try {
    declared = decodeHeadlessArtifactManifest(manifestText);
  } catch {
    return { status: "refused", reason: "the build's manifest is malformed" };
  }
  const inspection = await inspectHeadlessArtifact({
    artifactRoot,
    runtime: {
      platform: declared.target.platform,
      arch: declared.target.arch,
      wireVersion: declared.wireVersion,
    },
  });
  if (!inspection.ok) {
    return {
      status: "refused",
      reason: `the build does not match its manifest (${inspection.rejection.code})`,
    };
  }
  const unlisted = await firstUnlistedEntry(
    artifactRoot,
    new Set([
      HEADLESS_ARTIFACT_MANIFEST_FILENAME,
      HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
      ...inspection.manifest.components.map((component) => component.path),
    ]),
  );
  if (unlisted !== undefined) {
    return {
      status: "refused",
      reason: `the build carries ${unlisted}, which its manifest does not list`,
    };
  }
  let signatureText: string | undefined;
  try {
    signatureText = await readFile(
      join(artifactRoot, HEADLESS_ARTIFACT_SIGNATURE_FILENAME),
      "utf8",
    );
  } catch {
    signatureText = undefined;
  }
  const check = verifyHeadlessArtifactSignature({
    manifest: inspection.manifest,
    signatureText,
    verifier: createReleaseFeedVerifier(trustedKeys),
  });
  return check.status === "refused"
    ? { status: "refused", reason: `the signature is ${check.reason}` }
    : { status: "verified", manifest: inspection.manifest, ring: check.ring };
}

/**
 * The first entry under `root` that is neither a listed file nor a directory
 * holding one. The signature covers listed files only, and the launcher runs
 * from this tree, so an unlisted module beside them could be loaded unsigned.
 */
async function firstUnlistedEntry(
  root: string,
  listed: ReadonlySet<string>,
  prefix = "",
): Promise<string | undefined> {
  for (const name of await readdir(join(root, prefix))) {
    const path = prefix === "" ? name : `${prefix}/${name}`;
    const entry = await lstat(join(root, path));
    if (entry.isDirectory()) {
      const holdsListed = [...listed].some((listedPath) => listedPath.startsWith(`${path}/`));
      if (!holdsListed) return path;
      const nested = await firstUnlistedEntry(root, listed, path);
      if (nested !== undefined) return nested;
    } else if (!listed.has(path)) {
      return path;
    }
  }
  return undefined;
}
