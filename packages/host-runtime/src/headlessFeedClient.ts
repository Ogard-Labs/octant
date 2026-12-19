import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type {
  AppReleaseRing,
  HeadlessBuildRelease,
  HeadlessBuildTarget,
} from "@octant/contracts/app-updates";
import { resolveHeadlessBuildOffer } from "@octant/domain";
import {
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  type HeadlessArtifactManifest,
} from "./artifactManifest";
import { inspectHeadlessArtifact } from "./artifactInspection";
import {
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
  verifyHeadlessArtifactSignature,
} from "./artifactSignature";
import {
  fetchReleaseFeedDocument,
  fetchVerifiedArtifact,
  headlessBuildFeedRelativePath,
  headlessBuildVersionFeedRelativePath,
} from "./releaseFeedFetch";
import {
  createReleaseFeedVerifier,
  RELEASE_TRUSTED_KEYS,
  type ReleaseRing,
} from "./updateReleaseKeys";

const execFileAsync = promisify(execFile);
const MAX_HEADLESS_BUILD_BYTES = 1024 * 1024 * 1024;
const FEED_USER_AGENT = "Octant";

export type HeadlessFeedCheckResult =
  | { readonly status: "offer"; readonly release: HeadlessBuildRelease }
  | {
      readonly status: "refused";
      readonly reason:
        | "unreachable"
        | "malformed"
        | "untrusted-signature"
        | "wrong-platform"
        | "wrong-ring"
        | "wrong-version";
      readonly message: string;
    };

/**
 * Fetches and verifies a signed headless release listing (either the latest
 * listing for `ring` or the exact per-version listing when `version` is set).
 * Shared by the CLI and server so both enforce identical trust checks.
 */
export async function checkHeadlessFeed(input: {
  readonly baseUrl: string;
  readonly ring: AppReleaseRing;
  readonly target: HeadlessBuildTarget;
  readonly version?: string;
  readonly trustedKeys?: Readonly<Record<ReleaseRing, ReadonlyArray<string>>>;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<HeadlessFeedCheckResult> {
  const relativePath =
    input.version === undefined
      ? headlessBuildFeedRelativePath({ ring: input.ring, target: input.target })
      : headlessBuildVersionFeedRelativePath({ version: input.version, target: input.target });
  let baseEnd = input.baseUrl.length;
  while (baseEnd > 0 && input.baseUrl.charCodeAt(baseEnd - 1) === 47) baseEnd -= 1;
  const trimmedBase = input.baseUrl.slice(0, baseEnd);
  const fetched = await fetchReleaseFeedDocument(
    `${trimmedBase}/${relativePath}`,
    {
      method: "GET",
      headers: { accept: "application/json", "user-agent": FEED_USER_AGENT },
      redirect: "manual",
      credentials: "omit",
    },
    input.fetchImpl,
    input.signal,
  );
  if (fetched.kind !== "fetched") {
    return {
      status: "refused",
      reason: fetched.kind === "malformed" ? "malformed" : "unreachable",
      message:
        fetched.kind === "malformed"
          ? "The signed release listing was malformed."
          : input.version === undefined
            ? `Could not reach the ${input.ring} headless release listing for ${input.target}.`
            : `Could not find a signed headless release listing for version ${input.version} (${input.target}).`,
    };
  }
  const verifier = createReleaseFeedVerifier(input.trustedKeys ?? RELEASE_TRUSTED_KEYS);
  const offer = resolveHeadlessBuildOffer({
    document: fetched.document,
    target: input.target,
    ring: input.ring,
    verifySignature: verifier.verify,
  });
  if (offer.kind !== "offer") {
    return {
      status: "refused",
      reason: offer.refusal,
      message: `The headless release listing was refused (${offer.refusal}).`,
    };
  }
  if (input.version !== undefined && String(offer.release.version) !== input.version) {
    return {
      status: "refused",
      reason: "wrong-version",
      message: `The signed listing named ${String(offer.release.version)}, not ${input.version}.`,
    };
  }
  return { status: "offer", release: offer.release };
}

export type HeadlessTarballDownloadResult =
  | {
      readonly status: "ready";
      readonly tarPath: string;
      readonly manifest: HeadlessArtifactManifest;
      readonly ring: ReleaseRing;
    }
  | {
      readonly status: "refused";
      readonly reason: "unreachable" | "digest-mismatch" | "build-unverified";
      readonly message: string;
    };

/**
 * Downloads a headless build named by a verified `HeadlessBuildRelease`, checks
 * its SHA-256 digest, unpacks into a private temporary directory, validates
 * every file digest and its Ed25519 signature against `trustedKeys`, and only
 * then renames the verified tarball into `destinationDirectory`.
 */
export async function downloadVerifiedHeadlessTarball(input: {
  readonly release: HeadlessBuildRelease;
  readonly destinationDirectory: string;
  readonly trustedKeys?: Readonly<Record<ReleaseRing, ReadonlyArray<string>>>;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly signal?: AbortSignal;
}): Promise<HeadlessTarballDownloadResult> {
  const artifact = await fetchVerifiedArtifact(
    {
      url: input.release.url,
      sha256: input.release.sha256,
      maxBytes: MAX_HEADLESS_BUILD_BYTES,
    },
    input.fetchImpl,
    input.signal,
  );
  if (artifact.kind === "unreachable") {
    return {
      status: "refused",
      reason: "unreachable",
      message: `Could not download Octant ${String(input.release.version)}.`,
    };
  }
  if (artifact.kind === "corrupt") {
    return {
      status: "refused",
      reason: "digest-mismatch",
      message: "The downloaded archive did not match its signed SHA-256 digest; nothing was kept.",
    };
  }
  const actualHash = createHash("sha256").update(artifact.bytes).digest("hex");
  if (actualHash !== input.release.sha256) {
    return {
      status: "refused",
      reason: "digest-mismatch",
      message: "The downloaded archive digest did not match the signed release.",
    };
  }

  await mkdir(input.destinationDirectory, { recursive: true, mode: 0o700 });
  const staged = join(input.destinationDirectory, `.download-${randomUUID()}`);
  const unpackWork = await mkdtemp(join(tmpdir(), "octant-headless-verify-"));
  try {
    const handle = await open(staged, "wx", 0o600);
    try {
      await handle.writeFile(artifact.bytes);
    } finally {
      await handle.close();
    }
    try {
      await execFileAsync("tar", ["-xzf", staged, "-C", unpackWork, "--no-same-owner"]);
    } catch {
      return {
        status: "refused",
        reason: "build-unverified",
        message: "The downloaded archive could not be unpacked for verification.",
      };
    }
    const entries = await readdir(unpackWork);
    const [top] = entries;
    if (top === undefined || entries.length !== 1) {
      return {
        status: "refused",
        reason: "build-unverified",
        message: "The downloaded archive does not hold a single build directory.",
      };
    }
    const root = join(unpackWork, top);
    let manifest: HeadlessArtifactManifest;
    try {
      manifest = decodeHeadlessArtifactManifest(
        await readFile(join(root, HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
      );
    } catch {
      return {
        status: "refused",
        reason: "build-unverified",
        message: "The downloaded archive has no readable manifest.",
      };
    }
    const [platform = "", arch = ""] = input.release.target.split("-");
    const inspection = await inspectHeadlessArtifact({
      artifactRoot: root,
      runtime: { platform, arch, wireVersion: "1" },
    });
    if (!inspection.ok) {
      return {
        status: "refused",
        reason: "build-unverified",
        message: `The downloaded archive failed manifest inspection (${inspection.rejection.code}).`,
      };
    }
    const sigText = await readFile(join(root, HEADLESS_ARTIFACT_SIGNATURE_FILENAME), "utf8").catch(
      () => undefined,
    );
    const verifier = createReleaseFeedVerifier(input.trustedKeys ?? RELEASE_TRUSTED_KEYS);
    const sigCheck = verifyHeadlessArtifactSignature({
      manifest: inspection.manifest,
      signatureText: sigText,
      verifier,
    });
    if (sigCheck.status === "refused") {
      return {
        status: "refused",
        reason: "build-unverified",
        message: `The downloaded archive signature was ${sigCheck.reason}.`,
      };
    }
    if (
      manifest.artifactVersion !== String(input.release.version) ||
      sigCheck.ring !== input.release.ring ||
      `${manifest.target.platform}-${manifest.target.arch}` !== input.release.target
    ) {
      return {
        status: "refused",
        reason: "build-unverified",
        message: "The downloaded archive metadata does not match the signed listing.",
      };
    }
    const finalPath = join(
      input.destinationDirectory,
      `octant-${String(input.release.version)}-${input.release.target}.tar.gz`,
    );
    await rename(staged, finalPath);
    return { status: "ready", tarPath: finalPath, manifest, ring: sigCheck.ring };
  } finally {
    await rm(staged, { force: true }).catch(() => undefined);
    await rm(unpackWork, { recursive: true, force: true }).catch(() => undefined);
  }
}
