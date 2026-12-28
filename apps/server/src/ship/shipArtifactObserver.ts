import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  decodeCodeRepositoryTestDefinitionFile,
  isValidShipArtifactDirectory,
  type CodeTestPackageManager,
  type UtcTimestamp,
} from "@octant/contracts";
import type { RepositoryTestProcessInput } from "../checkout/repositoryTestProcessPort";
import type { RepositoryTestProcessResult } from "../checkout/repositoryTestRunner";

const MAX_ARTIFACT_FILES = 10_000;
const MAX_ARTIFACT_BYTES = 128 * 1024 * 1024;
const MAX_ARTIFACT_DEPTH = 32;
const MAX_OBSERVED_ENTRIES = 256;
const DEFAULT_BUILD_TIMEOUT_MS = 10 * 60 * 1_000;
const MAX_DISCOVERY_FILE_BYTES = 1_048_576;
const PACKAGE_MANAGERS: ReadonlyArray<CodeTestPackageManager> = ["bun", "npm", "pnpm", "yarn"];

export interface ObservedBuildRecord {
  readonly checkoutRoot: string;
  readonly revision: string;
  readonly artifactDirectory: string;
  readonly observedDigest: string;
  readonly producedByRunId: string;
  readonly observedAt: UtcTimestamp;
}

export interface VerifiedObservedArtifact {
  /** The digest measured on disk right now. */
  readonly digest: string;
  /** The digest measured when the host-watched build run completed. */
  readonly observedDigest: string;
  readonly producedByRunId: string;
}

export interface ShipBuildCommand {
  readonly argv: ReadonlyArray<string>;
  readonly cwd: string;
  readonly timeoutMs: number;
}

export type ShipBuildRunOutcome =
  | {
      readonly status: "observed";
      readonly runId: string;
      readonly revision: string;
      readonly artifactDirectory: string;
      readonly artifactDigest: string;
      readonly observedAt: UtcTimestamp;
    }
  | {
      readonly status: "failed";
      readonly reason: "checkout-dirty" | "artifact-unobserved" | "publish-failed";
      readonly message: string;
    };

export interface ShipArtifactObserverOptions {
  readonly executeBuild?: (
    input: RepositoryTestProcessInput,
    signal?: AbortSignal,
  ) => Promise<RepositoryTestProcessResult>;
  readonly observeHeadAndClean: (
    checkoutRoot: string,
  ) => Promise<{ readonly headRevision: string; readonly clean: boolean } | undefined>;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
}

/**
 * Deterministically hashes every regular file under `artifactDirectory` inside
 * `checkoutRoot`, excluding `.git` and refusing symlinks, escapes, special
 * files, empty output directories, or runs that exceed size/entry bounds.
 */
export async function hashArtifactDirectory(
  checkoutRoot: string,
  artifactDirectory: string,
): Promise<string | undefined> {
  if (!isAbsolute(checkoutRoot) || !isValidShipArtifactDirectory(artifactDirectory)) {
    return undefined;
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(checkoutRoot);
    const rootStat = await lstat(canonicalRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return undefined;
  } catch {
    return undefined;
  }

  // Verify every component between canonicalRoot and artifactDirectory is a real
  // directory (never a symlink) so nothing can redirect reads outside the checkout.
  const segments = artifactDirectory.split("/");
  let currentPath = canonicalRoot;
  for (const segment of segments) {
    currentPath = join(currentPath, segment);
    try {
      const st = await lstat(currentPath);
      if (st.isSymbolicLink() || !st.isDirectory()) return undefined;
    } catch {
      return undefined;
    }
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = await realpath(currentPath);
  } catch {
    return undefined;
  }
  const relFromRoot = relative(canonicalRoot, canonicalTarget);
  if (
    relFromRoot === "" ||
    relFromRoot === ".." ||
    relFromRoot.startsWith(`..${sep}`) ||
    isAbsolute(relFromRoot)
  ) {
    return undefined;
  }

  const hash = createHash("sha256");
  const budget = { files: 0, bytes: 0 };

  const walk = async (directory: string, relPrefix: string, depth: number): Promise<boolean> => {
    if (depth > MAX_ARTIFACT_DEPTH) return false;
    let names: string[];
    try {
      names = await readdir(directory);
    } catch {
      return false;
    }
    // Byte/code-unit order is locale-independent across every OS.
    names.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

    for (const name of names) {
      if (name === ".git") continue;
      const fullPath = join(directory, name);
      const relPath = relPrefix === "" ? name : `${relPrefix}/${name}`;
      let entryStat;
      try {
        entryStat = await lstat(fullPath);
      } catch {
        return false;
      }
      if (entryStat.isSymbolicLink()) return false;
      if (entryStat.isDirectory()) {
        hash.update(`D\0${relPath}\0`);
        if (!(await walk(fullPath, relPath, depth + 1))) return false;
        continue;
      }
      if (!entryStat.isFile()) return false;

      budget.files += 1;
      if (budget.files > MAX_ARTIFACT_FILES) return false;

      const bytes = await readRegularFileNoFollow(fullPath, MAX_ARTIFACT_BYTES - budget.bytes);
      if (bytes === undefined) return false;
      budget.bytes += bytes.byteLength;
      if (budget.bytes > MAX_ARTIFACT_BYTES) return false;

      hash.update(`F\0${relPath}\0${String(bytes.byteLength)}\0`);
      hash.update(bytes);
      hash.update("\0");
    }
    return true;
  };

  if (!(await walk(canonicalTarget, "", 0))) return undefined;
  if (budget.files === 0) return undefined;
  return `sha256:${hash.digest("hex")}`;
}

async function readRegularFileNoFollow(
  fullPath: string,
  remainingBytes: number,
): Promise<Buffer | undefined> {
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  let handle;
  try {
    handle = await open(fullPath, fsConstants.O_RDONLY | noFollow);
  } catch {
    return undefined;
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > remainingBytes) return undefined;
    const buffer = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < opened.size) {
      const read = await handle.read(buffer, offset, opened.size - offset, offset);
      if (read.bytesRead === 0) return undefined;
      offset += read.bytesRead;
    }
    return buffer;
  } catch {
    return undefined;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Discovers a build command authored by the repository itself, never one
 * supplied by a renderer or agent. Checks `.octant/tests.json` for a `"build"`
 * entry first, then `package.json`'s `scripts.build`.
 */
export async function discoverRepositoryBuildCommand(
  checkoutRoot: string,
): Promise<ShipBuildCommand | undefined> {
  if (!isAbsolute(checkoutRoot)) return undefined;
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(checkoutRoot);
  } catch {
    return undefined;
  }

  const octantTests = await readConfinedJson(canonicalRoot, ".octant/tests.json");
  if (octantTests !== undefined) {
    try {
      const parsed = decodeCodeRepositoryTestDefinitionFile(octantTests);
      const buildEntry = parsed.tests.find(
        (entry) => entry.id === "build" || entry.name.trim().toLowerCase() === "build",
      );
      if (buildEntry !== undefined) {
        const cwd = resolve(canonicalRoot, buildEntry.cwd);
        const rel = relative(canonicalRoot, cwd);
        if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
          return {
            argv: buildEntry.argv,
            cwd,
            timeoutMs: buildEntry.timeoutMs,
          };
        }
      }
    } catch {
      // Invalid .octant/tests.json falls through to package.json.
    }
  }

  const packageJson = await readConfinedJson(canonicalRoot, "package.json");
  if (
    isRecord(packageJson) &&
    isRecord(packageJson.scripts) &&
    typeof packageJson.scripts.build === "string" &&
    packageJson.scripts.build.trim().length > 0
  ) {
    const pm = packageManagerOf(packageJson);
    return {
      argv: [pm, "run", "build"],
      cwd: canonicalRoot,
      timeoutMs: DEFAULT_BUILD_TIMEOUT_MS,
    };
  }

  return undefined;
}

async function readConfinedJson(
  canonicalRoot: string,
  relativePath: string,
): Promise<unknown | undefined> {
  const fullPath = resolve(canonicalRoot, relativePath);
  const rel = relative(canonicalRoot, fullPath);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return undefined;
  }
  try {
    const st = await lstat(fullPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_DISCOVERY_FILE_BYTES) {
      return undefined;
    }
    const real = await realpath(fullPath);
    const realRel = relative(canonicalRoot, real);
    if (realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
      return undefined;
    }
    const text = await readFile(real, "utf8");
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function packageManagerOf(packageJson: Record<string, unknown>): CodeTestPackageManager {
  const raw = typeof packageJson.packageManager === "string" ? packageJson.packageManager : "";
  const declared = raw.split("@")[0];
  return PACKAGE_MANAGERS.find((candidate) => candidate === declared) ?? "bun";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Tracks build artifacts produced by runs this host actually watched finish
 * cleanly at an exact Git revision, and re-measures disk bytes before planning
 * or publishing so any post-build edit is caught as `artifact-digest-mismatch`.
 */
export class ShipArtifactObserver {
  readonly #options: ShipArtifactObserverOptions;
  readonly #observed = new Map<string, ObservedBuildRecord>();

  constructor(options: ShipArtifactObserverOptions) {
    this.#options = options;
  }

  /**
   * Records digests for `artifactDirectories` after a host-watched build or
   * repository test run exited cleanly at `revision`. Re-checks live Git HEAD
   * and working-tree cleanliness before vouching for any directory.
   */
  async recordCompletedRun(input: {
    readonly checkoutRoot: string;
    readonly revision: string;
    readonly runId: string;
    readonly artifactDirectories: ReadonlyArray<string>;
  }): Promise<ReadonlyArray<ObservedBuildRecord>> {
    if (!/^[0-9a-f]{40}$/.test(input.revision) || input.runId.trim().length === 0) return [];
    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(input.checkoutRoot);
    } catch {
      return [];
    }
    const live = await this.#options.observeHeadAndClean(canonicalRoot);
    if (live === undefined || !live.clean || live.headRevision !== input.revision) {
      return [];
    }

    const recorded: ObservedBuildRecord[] = [];
    const seen = new Set<string>();
    for (const directory of input.artifactDirectories) {
      if (seen.has(directory)) continue;
      seen.add(directory);
      const digest = await hashArtifactDirectory(canonicalRoot, directory);
      if (digest === undefined) continue;
      const record: ObservedBuildRecord = {
        checkoutRoot: canonicalRoot,
        revision: input.revision,
        artifactDirectory: directory,
        observedDigest: digest,
        producedByRunId: input.runId,
        observedAt: this.#options.clock(),
      };
      this.#store(record);
      recorded.push(record);
    }
    return recorded;
  }

  /**
   * Executes the repository's discovered build command under host supervision,
   * verifies the build exited 0 on an unchanged clean checkout, and measures
   * `artifactDirectory` on disk.
   */
  async observeBuild(input: {
    readonly checkoutRoot: string;
    readonly expectedRevision: string;
    readonly artifactDirectory: string;
    readonly executionPolicy: "plan" | "approval-gated" | "auto-accept-edits" | "full-access";
    readonly strict?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<ShipBuildRunOutcome> {
    if (this.#options.executeBuild === undefined) {
      return {
        status: "failed",
        reason: "artifact-unobserved",
        message: "This host cannot run a watched build for that destination.",
      };
    }
    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(input.checkoutRoot);
    } catch {
      return {
        status: "failed",
        reason: "artifact-unobserved",
        message: "The checkout folder is unavailable.",
      };
    }
    const before = await this.#options.observeHeadAndClean(canonicalRoot);
    if (before === undefined || !before.clean || before.headRevision !== input.expectedRevision) {
      return {
        status: "failed",
        reason: "checkout-dirty",
        message: "The checkout must be clean before running a watched build.",
      };
    }

    const command = await discoverRepositoryBuildCommand(canonicalRoot);
    if (command === undefined) {
      return {
        status: "failed",
        reason: "artifact-unobserved",
        message:
          "No build script was found in package.json or .octant/tests.json for this checkout.",
      };
    }

    const runId = this.#options.uuid();
    const result = await this.#options.executeBuild(
      {
        argv: command.argv,
        cwd: command.cwd,
        checkoutRoot: canonicalRoot,
        environment: {},
        timeoutMs: command.timeoutMs,
        executionPolicy: input.executionPolicy,
        ...(input.strict === undefined ? {} : { strict: input.strict }),
      },
      input.signal,
    );
    if (result.termination !== "exited" || result.exitCode !== 0) {
      return {
        status: "failed",
        reason: "artifact-unobserved",
        message:
          result.termination === "timed-out"
            ? "The build timed out before finishing."
            : result.termination === "cancelled"
              ? "The build was cancelled."
              : `The build exited with status ${String(result.exitCode ?? "unknown")}.`,
      };
    }

    const after = await this.#options.observeHeadAndClean(canonicalRoot);
    if (after === undefined || !after.clean || after.headRevision !== input.expectedRevision) {
      return {
        status: "failed",
        reason: "checkout-dirty",
        message:
          "The build left uncommitted changes or moved HEAD. Add the build output folder to .gitignore or commit cleanly first.",
      };
    }

    const digest = await hashArtifactDirectory(canonicalRoot, input.artifactDirectory);
    if (digest === undefined) {
      return {
        status: "failed",
        reason: "artifact-unobserved",
        message: `The build finished, but "${input.artifactDirectory}" was missing, empty, or unsafe to hash.`,
      };
    }

    const observedAt = this.#options.clock();
    this.#store({
      checkoutRoot: canonicalRoot,
      revision: input.expectedRevision,
      artifactDirectory: input.artifactDirectory,
      observedDigest: digest,
      producedByRunId: runId,
      observedAt,
    });

    return {
      status: "observed",
      runId,
      revision: input.expectedRevision,
      artifactDirectory: input.artifactDirectory,
      artifactDigest: digest,
      observedAt,
    };
  }

  /**
   * Re-measures `artifactDirectory` right now and pairs it with the digest
   * captured when this host watched the build finish at `revision`.
   */
  async verifyObserved(input: {
    readonly checkoutRoot: string;
    readonly revision: string;
    readonly artifactDirectory: string;
  }): Promise<VerifiedObservedArtifact | undefined> {
    if (!/^[0-9a-f]{40}$/.test(input.revision)) return undefined;
    let canonicalRoot: string;
    try {
      canonicalRoot = await realpath(input.checkoutRoot);
    } catch {
      return undefined;
    }
    const record = this.#observed.get(
      observationKey(canonicalRoot, input.revision, input.artifactDirectory),
    );
    if (record === undefined) return undefined;

    const liveDigest = await hashArtifactDirectory(canonicalRoot, input.artifactDirectory);
    // If the directory vanished or became unsafe after the build, return a
    // guaranteed-different digest so the domain policy reports
    // `artifact-digest-mismatch` rather than forgetting that a build happened.
    const fallbackMismatch =
      record.observedDigest === `sha256:${"0".repeat(64)}`
        ? `sha256:${"1".repeat(64)}`
        : `sha256:${"0".repeat(64)}`;
    return {
      digest: liveDigest ?? fallbackMismatch,
      observedDigest: record.observedDigest,
      producedByRunId: record.producedByRunId,
    };
  }

  #store(record: ObservedBuildRecord): void {
    const key = observationKey(record.checkoutRoot, record.revision, record.artifactDirectory);
    if (this.#observed.has(key)) this.#observed.delete(key);
    this.#observed.set(key, record);
    if (this.#observed.size > MAX_OBSERVED_ENTRIES) {
      const oldest = this.#observed.keys().next().value;
      if (oldest !== undefined) this.#observed.delete(oldest);
    }
  }
}

function observationKey(
  canonicalCheckoutRoot: string,
  revision: string,
  artifactDirectory: string,
): string {
  return `${canonicalCheckoutRoot}\0${revision}\0${artifactDirectory}`;
}
