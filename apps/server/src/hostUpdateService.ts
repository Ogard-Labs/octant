import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import {
  ActorId,
  AggregateId,
  CorrelationId,
  EventId,
  HOST_UPDATE_AGGREGATE_TYPE,
  HOST_UPDATE_REQUESTED_EVENT_NAME,
  HOST_UPDATE_STEP_EVENT_NAME,
  LOCAL_HOST_ID,
  UtcTimestamp,
  decodeHostUpdateRequested,
  decodeHostUpdateStepRecorded,
  type DesktopHostUpdatePending,
  type DesktopHostUpdateReport,
  type EventActor,
  type HostUpdateCapabilities,
  type HostUpdateDrain,
  type HostUpdateFailureReason,
  type HostUpdateHistoryEntry,
  type HostUpdateHostKind,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicy,
  type HostUpdatePolicyMode,
  type HostUpdatePolicyPatch,
  type HostUpdateRequest,
  type HostUpdateRing,
  type HostUpdateRollbackCandidate,
  type HostUpdateStatus,
  type HostUpdateStep,
  type HostUpdateStepOutcome,
  type HostUpdateStepRecorded,
} from "@octant/contracts";
import type { MemberBuildDownload, MemberInstallTarget } from "@octant/contracts/shield-servers";
import {
  defaultHostUpdatePolicy,
  evaluateAutoUpdateCycle,
  evaluateChannelTransition,
  isInsideMaintenanceWindow,
  shouldQuarantineVersion,
} from "@octant/domain";
import {
  checkHeadlessFeed,
  claimHostUpdateContextFile,
  clearHostUpdatePendingFile,
  clearHostUpdateResultFile,
  decodeHeadlessArtifactManifest,
  evaluateInstallationAction,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HostUpdateLockError,
  readHostUpdateContextFile,
  readHostUpdatePendingFile,
  readHostUpdateResultFile,
  recordHealthyInstallationVersion,
  resolveInstallation,
  writeHostUpdateContextFile,
  writeHostUpdatePendingFile,
  type HostUpdatePendingFile,
  type HostUpdatePolicyStore,
  type HostUpdateResultFile,
  type HostUpdateStateStore,
  type InstallationActionDecision,
  type ResolvedInstallation,
} from "@octant/host-runtime";
import { Schema } from "effect";
import type { HostDrain } from "./hostDrain";
import {
  launchOutOfServiceUpgrade,
  unpackVerifiedBuildForUpgrade,
  type LaunchOutOfServiceUpgradeInput,
  type LaunchOutOfServiceUpgradeResult,
  type UnpackVerifiedBuildInput,
  type UnpackVerifiedBuildResult,
} from "./hostUpdateRunner";
import { readAggregateVersion } from "./persistence/folderlessThreadProjection";
import type { Journal } from "./persistence/journal";
import type { SqliteConnection } from "./persistence/sqlitePort";
import {
  isNewerVersion,
  type HeadlessBuildCheck,
  type HeadlessBuilds,
} from "./shield/headlessBuilds";

const LOCAL_ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const DRAIN_POLL_MS = 500;
const STARTUP_RESULT_POLL_MS = 250;
const STARTUP_RESULT_FAST_POLLS = 240;
const LATE_RESULT_POLL_MS = 60_000;
const MANAGEMENT_API_VERSION = 1;
const MIN_MANAGEMENT_API_VERSION = 1;
const HISTORY_LIMIT = 20;
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const SCHEDULER_DOWNLOAD_POLL_MS = 500;
const SCHEDULER_DOWNLOAD_MAX_POLLS = 240;

type VerifiedHeadlessBuild = Extract<HeadlessBuildCheck, { readonly status: "verified" }>;

export interface HostUpdateServiceOptions {
  readonly hostKind: HostUpdateHostKind;
  readonly hostId?: string;
  readonly currentVersion: () => string;
  readonly currentRing: () => HostUpdateRing;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly uid: number;
  readonly stateDirectory: string;
  readonly installRoot: string;
  readonly resultPath: string;
  readonly pendingPath: string;
  readonly environment?: Readonly<Record<string, string>>;
  readonly builds?: HeadlessBuilds;
  readonly feedBaseUrl?: () => string | undefined;
  readonly policyStore?: HostUpdatePolicyStore;
  readonly stateStore?: HostUpdateStateStore;
  readonly workCounts?: () => { readonly active: number; readonly pendingApprovals: number };
  readonly serviceStatus?: () => Promise<{
    readonly serviceState?: string;
    readonly bootReady?: boolean;
  }>;
  readonly wireVersion?: string;
  readonly minWireVersion?: string;
  readonly maxWireVersion?: string;
  readonly drain: Pick<HostDrain, "enter" | "lift" | "status">;
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly clock: () => string;
  readonly uuid: () => string;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /** Test seam for reading the installed artifact's store version. */
  readonly readInstalledStoreVersion?: (installRoot: string) => Promise<number | undefined>;
  /** Test seam for inspecting installation ownership. */
  readonly resolveInstall?: () => Promise<ResolvedInstallation>;
  /** Test seam for unpacking the verified build before handing off to the runner. */
  readonly unpackBuild?: (input: UnpackVerifiedBuildInput) => Promise<UnpackVerifiedBuildResult>;
  /** Test seam for launching `octant server upgrade` outside the host's own service. */
  readonly launchUpgrade?: (
    input: LaunchOutOfServiceUpgradeInput,
  ) => Promise<LaunchOutOfServiceUpgradeResult>;
}

interface PreparedHeadlessState {
  readonly requestId: AggregateId;
  readonly target: MemberInstallTarget;
  readonly fromVersion: string;
  readonly currentStoreVersion: number;
  readonly requestedRing: HostUpdateRing;
  readonly usesSavedChannel: boolean;
  readonly requestedVersion?: string;
  readonly downloadId?: string;
  readonly buildPath?: string;
  readonly build?: VerifiedHeadlessBuild;
}

export type HostUpdatePolicyUpdateResult =
  | { readonly ok: true; readonly snapshot: HostUpdateManagementSnapshot }
  | { readonly ok: false; readonly statusCode: 400 | 409 | 503; readonly message: string };

interface ActiveDesktopRequest {
  readonly requestId: AggregateId;
  readonly action: "prepare" | "start";
  readonly expectedCurrentVersion: string;
  readonly actor: EventActor;
  readonly drain?: HostUpdateDrain;
  readonly toVersion?: string;
  readonly ring?: HostUpdateRing;
  requestedJournaled: boolean;
}

type RollbackInput = Omit<Extract<HostUpdateRequest, { action: "rollback" }>, "action">;

/** Said when no build fits this kind of computer, or there is no feed to ask; it is not "up to date". */
const NO_UPDATE_SOURCE = "Octant has no signed update source for this computer.";

function headlessTargetFor(
  platform: NodeJS.Platform,
  arch: string,
): MemberInstallTarget | undefined {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "linux" && arch === "x64") return "linux-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  return undefined;
}

async function defaultReadInstalledStoreVersion(installRoot: string): Promise<number | undefined> {
  try {
    const text = await readFile(
      join(installRoot, "current", HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      "utf8",
    );
    return decodeHeadlessArtifactManifest(text).storeVersion;
  } catch {
    return undefined;
  }
}

function defaultActor(actor?: EventActor): EventActor {
  return actor ?? { kind: "local-user", actorId: decodeActorId(LOCAL_ACTOR_ID) };
}

function mapDownloadRefusal(download: MemberBuildDownload): {
  readonly state: "up-to-date" | "refused";
  readonly failureReason?: HostUpdateFailureReason;
  readonly message: string;
} {
  switch (download.refusal) {
    case "no-release":
      return {
        state: "refused",
        failureReason: "ring-no-headless-build",
        message: "Its release ring publishes no headless build.",
      };
    case "no-newer-release":
      return {
        state: "up-to-date",
        message: "This computer is already up to date.",
      };
    case "untrusted-listing":
      return {
        state: "refused",
        failureReason: "untrusted-signature",
        message: "The release listing signature could not be verified, so nothing was downloaded.",
      };
    case "digest-mismatch":
      return {
        state: "refused",
        failureReason: "digest-mismatch",
        message: "The downloaded build did not match its signed digest, so it was discarded.",
      };
    case "build-unverified":
      return {
        state: "refused",
        failureReason: "build-unverified",
        message: "The downloaded build failed signature or file verification, so it was discarded.",
      };
    default:
      return {
        state: "refused",
        failureReason: "unreachable",
        message: "The signed release feed could not be reached.",
      };
  }
}

function mapBuildCheckRefusal(
  reason: Extract<HeadlessBuildCheck, { readonly status: "refused" }>["reason"],
): { readonly failureReason: HostUpdateFailureReason; readonly message: string } {
  switch (reason) {
    case "unsigned":
    case "unverified":
      return {
        failureReason: "untrusted-signature",
        message: "The build does not carry a valid release signature, so it was refused.",
      };
    case "files-mismatch":
      return {
        failureReason: "digest-mismatch",
        message: "A file in the build did not match its signed manifest, so it was refused.",
      };
    default:
      return {
        failureReason: "build-unverified",
        message: "The build could not be verified for this computer.",
      };
  }
}

/**
 * Authoritative host-owned update coordinator for `/api/host-control/update`.
 *
 * - Accepts intent only (request id, expected current version, drain choice):
 *   never a URL, file path, version choice, or command arguments.
 * - Enforces one update at a time per host, idempotent by `requestId`.
 * - Standalone headless hosts verify their own signed build via `HeadlessBuilds`,
 *   drain via `HostDrain`, and spawn `octant server upgrade` outside the host's
 *   own service; whichever version starts next journals the atomic result file.
 * - Desktop hosts hand the verified intent off to desktop main via loopback
 *   `/api/desktop/host-update` so `appUpdateService` and
 *   `resolveUpdateInstallReadiness` remain the single desktop updater.
 */
export class HostUpdateService {
  readonly #options: HostUpdateServiceOptions;
  readonly #sleep: (milliseconds: number) => Promise<void>;
  readonly #statuses = new Map<string, HostUpdateStatus>();
  readonly #preparedHeadless = new Map<string, PreparedHeadlessState>();
  #consumingResult: Promise<HostUpdateResultFile | undefined> | undefined;
  #activeRequestId: string | undefined;
  #recoveredRequestId: string | undefined;
  #startingHeadless:
    | { readonly key: string; readonly promise: Promise<HostUpdateStatus> }
    | undefined;
  #latestRequestId: string | undefined;
  #desktopPending: ActiveDesktopRequest | undefined;
  #startupWatcher: ReturnType<typeof setTimeout> | undefined;
  #cachedPolicyMode: HostUpdatePolicyMode = "manual";
  #disposed = false;

  constructor(options: HostUpdateServiceOptions) {
    this.#options = options;
    this.#sleep =
      options.sleep ?? ((milliseconds) => new Promise((done) => setTimeout(done, milliseconds)));
  }

  /**
   * Reconciles any terminal result written to the state directory by an
   * out-of-service upgrade runner before this process started. If a pending
   * marker exists without a result file yet (the runner writes its result
   * right after this server passes its health check), keep the host reserved
   * and watch for the matching result.
   */
  async reconcileStartupResult(): Promise<HostUpdateResultFile | undefined> {
    if (this.#options.policyStore !== undefined) {
      await this.#options.policyStore
        .read(this.#options.currentRing())
        .then((policy) => {
          this.#cachedPolicyMode = policy.mode;
        })
        .catch(() => undefined);
    }
    return this.#consumeResultFileIfPresent();
  }

  dispose(): void {
    this.#disposed = true;
    this.#stopStartupWatcher();
  }

  cachedPolicyMode(): HostUpdatePolicyMode {
    return this.#cachedPolicyMode;
  }

  isUpdateInFlight(): boolean {
    return (
      this.#activeRequestId !== undefined ||
      this.#recoveredRequestId !== undefined ||
      this.#startingHeadless !== undefined
    );
  }

  async handle(request: HostUpdateRequest, actor?: EventActor): Promise<HostUpdateStatus> {
    if (request.action === "rollback") return this.rollback(request, actor);
    await this.#consumeResultFileIfPresent();
    const resolvedActor = defaultActor(actor);
    if (request.action === "status") {
      return this.#status(request.requestId);
    }
    if (request.action === "prepare") {
      return this.#prepare(request.requestId, request.expectedCurrentVersion, resolvedActor, {
        ...(request.ring === undefined ? {} : { ring: request.ring }),
        ...(request.targetVersion === undefined ? {} : { targetVersion: request.targetVersion }),
      });
    }
    if (request.action === "start") {
      return this.#start(
        request.requestId,
        request.expectedCurrentVersion,
        request.drain,
        resolvedActor,
        {
          ...(request.ring === undefined ? {} : { ring: request.ring }),
          ...(request.targetVersion === undefined ? {} : { targetVersion: request.targetVersion }),
          ...(request.deferOnTimeout === undefined
            ? {}
            : { deferOnTimeout: request.deferOnTimeout }),
        },
      );
    }
    return this.#status();
  }

  async capabilities(): Promise<HostUpdateCapabilities> {
    const wireVersion = this.#options.wireVersion ?? "1";
    const minWireVersion = this.#options.minWireVersion ?? wireVersion;
    const maxWireVersion = this.#options.maxWireVersion ?? wireVersion;
    const supportedChannels: HostUpdateRing[] = ["stable", "candidate", "preview"];
    if (this.#options.hostKind === "desktop") {
      return {
        managementApiVersion: MANAGEMENT_API_VERSION,
        minManagementApiVersion: MIN_MANAGEMENT_API_VERSION,
        wireVersion,
        minWireVersion,
        maxWireVersion,
        hostKind: "desktop",
        owner: "desktop",
        origin: "desktop",
        canCheck: true,
        canSelfUpdate: true,
        canChangePolicy: false,
        canRollback: false,
        canRestart: true,
        canSchedule: false,
        supportedChannels,
      };
    }
    const installation = await this.#resolveInstallation();
    const target = headlessTargetFor(this.#options.platform, this.#options.arch);
    const hasFeed = target !== undefined && this.#options.builds !== undefined;
    const updateDecision = evaluateInstallationAction(installation, "remote-update");
    const policyDecision = evaluateInstallationAction(installation, "change-policy");
    const rollbackDecision = evaluateInstallationAction(installation, "rollback");
    const autoDecision = evaluateInstallationAction(installation, "auto-update");
    const skipReason = !hasFeed
      ? NO_UPDATE_SOURCE
      : updateDecision.allowed
        ? undefined
        : updateDecision.message;
    return {
      managementApiVersion: MANAGEMENT_API_VERSION,
      minManagementApiVersion: MIN_MANAGEMENT_API_VERSION,
      wireVersion,
      minWireVersion,
      maxWireVersion,
      hostKind: "headless",
      owner: installation.owner,
      origin: installation.origin,
      canCheck: hasFeed,
      canSelfUpdate: hasFeed && updateDecision.allowed,
      canChangePolicy: this.#options.policyStore !== undefined && policyDecision.allowed,
      canRollback:
        rollbackDecision.allowed &&
        (this.#options.platform === "linux" || this.#options.platform === "darwin"),
      canRestart: installation.owner !== "container",
      canSchedule: hasFeed && this.#options.policyStore !== undefined && autoDecision.allowed,
      supportedChannels,
      ...(skipReason === undefined ? {} : { skipReason: skipReason.slice(0, 512) }),
    };
  }

  async inspect(): Promise<HostUpdateManagementSnapshot> {
    await this.#consumeResultFileIfPresent();
    const capabilities = await this.capabilities();
    const status = await this.#status();
    const currentVersion = this.#options.currentVersion();
    const currentRing = this.#options.currentRing();
    const nowIso = decodeTimestamp(this.#options.clock());
    const policy =
      this.#options.policyStore === undefined
        ? defaultHostUpdatePolicy(nowIso, currentRing)
        : await this.#options.policyStore
            .read(currentRing)
            .then((loaded) => {
              this.#cachedPolicyMode = loaded.mode;
              return loaded;
            })
            .catch(() => defaultHostUpdatePolicy(nowIso, currentRing));
    const state =
      this.#options.stateStore === undefined ? undefined : await this.#options.stateStore.read();
    const installation =
      this.#options.hostKind === "headless" ? await this.#resolveInstallation() : undefined;
    const currentStoreVersion =
      (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
        this.#options.installRoot,
      )) ?? 0;
    const preferredVersion = installation?.record?.lastHealthyVersion;
    const rollbackCandidate =
      this.#options.hostKind === "headless"
        ? await findRollbackCandidate({
            installRoot: this.#options.installRoot,
            currentVersion,
            currentStoreVersion,
            ...(preferredVersion === undefined ? {} : { preferredVersion }),
          })
        : undefined;
    const drainStatus = this.#options.drain.status();
    const drainRunning =
      drainStatus.state === "draining" || drainStatus.state === "timed-out"
        ? drainStatus.running
        : 0;
    const counts = this.#options.workCounts?.() ?? {
      active: drainRunning,
      pendingApprovals: 0,
    };
    const svc = await this.#options.serviceStatus?.().catch(() => undefined);
    const decision = evaluateAutoUpdateCycle({
      hostId: this.#options.hostId ?? String(LOCAL_HOST_ID),
      policy,
      installOwner: capabilities.owner,
      nowMs: Date.parse(nowIso),
      installedVersion: currentVersion,
      installedStoreVersion: currentStoreVersion,
      ...(state?.lastCheckAt === undefined ? {} : { lastCheckAtMs: Date.parse(state.lastCheckAt) }),
      ...(state?.lastFailureAt === undefined
        ? {}
        : { lastFailureAtMs: Date.parse(state.lastFailureAt) }),
      consecutiveFailures: state?.consecutiveFailures ?? 0,
      quarantinedVersions: state?.quarantinedVersions ?? [],
      workInFlightCount: counts.active,
      pendingApprovalCount: counts.pendingApprovals,
      updateInFlight: this.isUpdateInFlight(),
    });
    const nextCheckAt =
      decision.kind === "idle" && decision.nextCheckAtMs !== undefined
        ? decodeTimestamp(new Date(decision.nextCheckAtMs).toISOString())
        : undefined;
    const history = this.#readHistory();
    return {
      capabilities,
      status,
      policy,
      history,
      runningVersion: currentVersion,
      ...(installation?.selectedVersion === undefined
        ? {}
        : { selectedVersion: installation.selectedVersion }),
      ...(svc?.serviceState === undefined ? {} : { serviceState: svc.serviceState }),
      ...(svc?.bootReady === undefined ? {} : { bootReady: svc.bootReady }),
      ...(state?.lastCheckAt === undefined
        ? {}
        : { lastCheckAt: decodeTimestamp(state.lastCheckAt) }),
      ...(nextCheckAt === undefined ? {} : { nextCheckAt }),
      ...(state?.availableVersion === undefined
        ? {}
        : { availableVersion: state.availableVersion }),
      quarantinedVersions: [...(state?.quarantinedVersions ?? [])],
      ...(rollbackCandidate === undefined ? {} : { rollbackCandidate }),
      workInFlightCount: counts.active,
      pendingApprovalCount: counts.pendingApprovals,
    };
  }

  async setPolicy(patch: HostUpdatePolicyPatch): Promise<HostUpdatePolicyUpdateResult> {
    if (this.#options.hostKind === "desktop" || this.#options.policyStore === undefined) {
      return {
        ok: false,
        statusCode: 503,
        message: "Automatic update policy is not editable on this host.",
      };
    }
    const installation = await this.#resolveInstallation();
    const decision = evaluateInstallationAction(installation, "change-policy");
    if (!decision.allowed) {
      return { ok: false, statusCode: 409, message: decision.message };
    }
    if (patch.maintenanceWindow !== undefined && patch.maintenanceWindow !== null) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: patch.maintenanceWindow.timeZone });
      } catch {
        return {
          ok: false,
          statusCode: 400,
          message: `Invalid IANA time zone: ${patch.maintenanceWindow.timeZone}.`,
        };
      }
    }
    let updated: HostUpdatePolicy;
    try {
      updated = await this.#options.policyStore.update(patch, this.#options.currentRing());
    } catch (error) {
      if (!(error instanceof HostUpdateLockError) || error.scope !== "policy") throw error;
      const busy = error.code === "operation-busy";
      return {
        ok: false,
        statusCode: busy ? 409 : 503,
        message: busy
          ? "Another operation is using the update policy. Retry when it finishes."
          : "Octant could not lock the update policy. Check the host configuration directory.",
      };
    }
    this.#cachedPolicyMode = updated.mode;
    if (patch.ring !== undefined && this.#options.stateStore !== undefined) {
      const state = await this.#options.stateStore.read();
      if (state.availableRing !== undefined && state.availableRing !== patch.ring) {
        const {
          availableVersion: _av,
          availableRing: _ar,
          availableStoreVersion: _as,
          lastCheckAt: _lc,
          ...rest
        } = state;
        await this.#options.stateStore.write(rest);
      }
    }
    return { ok: true, snapshot: await this.inspect() };
  }

  async clearQuarantine(version?: string): Promise<HostUpdateManagementSnapshot> {
    if (this.#options.stateStore !== undefined) {
      const state = await this.#options.stateStore.read();
      const quarantinedVersions =
        version === undefined ? [] : state.quarantinedVersions.filter((entry) => entry !== version);
      const clearFailure = version === undefined || version === state.failedInstall?.version;
      const { lastFailureAt: _lf, failedInstall: _failed, ...rest } = state;
      await this.#options.stateStore.write({
        ...(clearFailure ? { ...rest, consecutiveFailures: 0 } : state),
        quarantinedVersions,
      });
    }
    return this.inspect();
  }

  async rollback(input: RollbackInput, actor?: EventActor): Promise<HostUpdateStatus> {
    await this.#consumeResultFileIfPresent();
    const resolvedActor = defaultActor(actor);
    const key = String(input.requestId);
    const currentVersion = this.#options.currentVersion();
    const ring = this.#options.currentRing();
    if (this.#startingHeadless?.key === key) return this.#startingHeadless.promise;
    const existing = this.#knownStatus(key);
    if (existing !== undefined) return existing;
    if (this.isUpdateInFlight()) {
      return {
        requestId: input.requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "already-updating",
        message: "An update is already running on this computer.",
      };
    }
    return this.#reserveStart(
      key,
      this.#startRollbackReserved(input, resolvedActor, currentVersion, ring),
    );
  }

  async #startRollbackReserved(
    input: RollbackInput,
    resolvedActor: EventActor,
    currentVersion: string,
    ring: HostUpdateRing,
  ): Promise<HostUpdateStatus> {
    const key = String(input.requestId);
    if (input.expectedCurrentVersion !== currentVersion) {
      return {
        requestId: input.requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "version-mismatch",
        message: `This computer runs Octant ${currentVersion}, not ${input.expectedCurrentVersion}.`,
      };
    }
    if (
      this.#options.hostKind !== "headless" ||
      (this.#options.platform !== "linux" && this.#options.platform !== "darwin")
    ) {
      return {
        requestId: input.requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "unsupported-install",
        message: "Remote rollback is supported only on standalone headless Linux and macOS hosts.",
      };
    }
    if (!SAFE_VERSION.test(input.targetVersion)) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "version-not-found",
        message: "The requested rollback version is invalid.",
      };
    }
    const installation = await this.#resolveInstallation();
    const decision = evaluateInstallationAction(installation, "rollback");
    if (!decision.allowed) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: mapOwnershipFailureReason(decision),
        message: decision.message.slice(0, 512),
      };
    }
    const currentStoreVersion =
      (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
        this.#options.installRoot,
      )) ?? 0;
    const versionsRoot = resolve(this.#options.installRoot, "versions");
    const targetRoot = resolve(versionsRoot, input.targetVersion);
    if (!targetRoot.startsWith(versionsRoot + sep)) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "version-not-found",
        message: "The requested rollback version is outside the install root.",
      };
    }
    const manifestText = await readFile(
      join(targetRoot, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      "utf8",
    ).catch(() => undefined);
    if (manifestText === undefined) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        toVersion: input.targetVersion,
        ring,
        failureReason: "version-not-found",
        message: `Octant ${input.targetVersion} is not retained on this computer.`,
      };
    }
    let targetStoreVersion: number;
    try {
      targetStoreVersion = decodeHeadlessArtifactManifest(manifestText).storeVersion;
    } catch {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        toVersion: input.targetVersion,
        ring,
        failureReason: "build-unverified",
        message: `The retained manifest for ${input.targetVersion} is unreadable.`,
      };
    }
    if (targetStoreVersion !== currentStoreVersion) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        toVersion: input.targetVersion,
        ring,
        failureReason: "downgrade-refused",
        message: `Octant ${input.targetVersion} uses store schema ${targetStoreVersion}, while ${currentVersion} uses ${currentStoreVersion}. Restore a pre-upgrade backup offline instead.`,
      };
    }
    this.#journalRequested({
      requestId: input.requestId,
      actor: resolvedActor,
      hostKind: "headless",
      fromVersion: currentVersion,
      toVersion: input.targetVersion,
      ring,
      drain: input.drain,
    });
    const status: HostUpdateStatus = {
      requestId: input.requestId,
      hostKind: "headless",
      state: "running",
      fromVersion: currentVersion,
      toVersion: input.targetVersion,
      ring,
      storeMigration: false,
      drain: input.drain,
      step: "drain",
    };
    this.#activeRequestId = key;
    this.#latestRequestId = key;
    this.#statuses.set(key, status);
    void this.#runHeadlessRollback({
      requestId: input.requestId,
      actor: resolvedActor,
      fromVersion: currentVersion,
      toVersion: input.targetVersion,
      ring,
      drain: input.drain,
      platform: this.#options.platform,
    }).catch(() => undefined);
    return status;
  }

  /** Used by `HostAutoUpdateScheduler` to check (and optionally download) unattended. */
  async checkForScheduler(input: {
    readonly ring: HostUpdateRing;
    readonly download: boolean;
    readonly cachedVersion?: string;
  }): Promise<
    | {
        readonly status: "available";
        readonly version: string;
        readonly ring: HostUpdateRing;
        readonly storeVersion: number;
        readonly downloaded: boolean;
      }
    | { readonly status: "up-to-date" }
    | { readonly status: "failed" }
  > {
    const target = headlessTargetFor(this.#options.platform, this.#options.arch);
    const builds = this.#options.builds;
    if (target === undefined || builds === undefined) return { status: "failed" };
    const currentVersion = this.#options.currentVersion();
    const currentRing = this.#options.currentRing();
    const currentStoreVersion =
      (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
        this.#options.installRoot,
      )) ?? 0;

    if (!input.download) {
      const baseUrl = this.#options.feedBaseUrl?.();
      if (baseUrl === undefined) return { status: "failed" };
      const checked = await checkHeadlessFeed({ baseUrl, ring: input.ring, target });
      if (checked.status !== "offer") return { status: "failed" };
      const version = String(checked.release.version);
      if (
        version === currentVersion ||
        (input.ring === currentRing && !isNewerVersion(version, currentVersion))
      ) {
        return { status: "up-to-date" };
      }
      return {
        status: "available",
        version,
        ring: checked.release.ring,
        storeVersion: currentStoreVersion,
        downloaded: false,
      };
    }

    // Only re-stage the last offer between checks. A due check must read
    // the signed listing even when a different cached build is newer than us.
    const cached =
      input.cachedVersion === undefined ||
      (await this.#quarantinedVersionSet()).has(input.cachedVersion)
        ? undefined
        : await this.#findMatchingCachedBuild(builds, target, input.ring, input.cachedVersion);
    if (cached !== undefined) {
      const transition = evaluateChannelTransition({
        currentRing,
        currentVersion,
        currentStoreVersion,
        targetRing: cached.checked.ring,
        targetVersion: cached.checked.version,
        targetStoreVersion: cached.checked.storeVersion,
      });
      if (transition.kind === "install") {
        return {
          status: "available",
          version: cached.checked.version,
          ring: cached.checked.ring,
          storeVersion: cached.checked.storeVersion,
          downloaded: true,
        };
      }
    }

    const started = builds.download({
      target,
      ring: input.ring,
      ...(input.ring === currentRing ? { newerThan: currentVersion } : {}),
      unattended: true,
    });
    if (started === undefined) return { status: "failed" };
    const downloadId = String(started.downloadId);
    let progress = started;
    for (let i = 0; i < SCHEDULER_DOWNLOAD_MAX_POLLS && !this.#disposed; i += 1) {
      if (progress.state !== "downloading" && progress.state !== "verifying") break;
      await this.#sleep(SCHEDULER_DOWNLOAD_POLL_MS);
      const next = builds.downloadProgress(downloadId);
      if (next === undefined) break;
      progress = next;
    }
    if (progress.state === "refused") {
      return progress.refusal === "no-newer-release"
        ? { status: "up-to-date" }
        : { status: "failed" };
    }
    if (progress.state !== "ready" || progress.version === undefined) return { status: "failed" };
    const ready = await this.#findMatchingCachedBuild(builds, target, input.ring, progress.version);
    if (ready === undefined) return { status: "failed" };
    return {
      status: "available",
      version: ready.checked.version,
      ring: ready.checked.ring,
      storeVersion: ready.checked.storeVersion,
      downloaded: true,
    };
  }

  async startUnattended(input: {
    readonly requestId: AggregateId;
    readonly expectedCurrentVersion: string;
    readonly ring: HostUpdateRing;
    readonly version: string;
  }): Promise<HostUpdateStatus> {
    await this.#consumeResultFileIfPresent();
    const existing = this.#knownStatus(input.requestId);
    if (existing && existing.state !== "update-available") return existing;
    const deferral = await this.#unattendedDeferral(input.ring, input.version);
    if (deferral) {
      return {
        requestId: input.requestId,
        hostKind: "headless",
        state: deferral.failureReason === "pinned" ? "refused" : "deferred",
        fromVersion: input.expectedCurrentVersion,
        toVersion: input.version,
        ring: input.ring,
        step: "verify",
        ...deferral,
      };
    }
    return this.#start(
      input.requestId,
      input.expectedCurrentVersion,
      { kind: "wait", minutes: 1 },
      defaultActor(),
      { ring: input.ring, targetVersion: input.version, deferOnTimeout: true, unattended: true },
    );
  }

  /** Loopback-only read for desktop main (`/api/desktop/host-update` GET). */
  readDesktopPending(): DesktopHostUpdatePending {
    if (this.#options.hostKind !== "desktop" || this.#desktopPending === undefined) {
      return { pending: null };
    }
    return {
      pending: {
        requestId: this.#desktopPending.requestId,
        action: this.#desktopPending.action,
        expectedCurrentVersion: this.#desktopPending.expectedCurrentVersion,
        ...(this.#desktopPending.drain === undefined ? {} : { drain: this.#desktopPending.drain }),
      },
    };
  }

  /** Loopback-only progress/outcome report from desktop main (`/api/desktop/host-update` POST). */
  reportDesktopUpdate(report: DesktopHostUpdateReport): HostUpdateStatus {
    const key = String(report.requestId);
    const pending = this.#desktopPending;
    const matchedPending =
      pending !== undefined && String(pending.requestId) === key ? pending : undefined;
    const ring = report.ring ?? matchedPending?.ring ?? this.#options.currentRing();
    const drain = matchedPending?.drain;

    const status: HostUpdateStatus = {
      requestId: report.requestId,
      hostKind: "desktop",
      state: report.state,
      fromVersion: report.fromVersion,
      ...(report.toVersion === undefined ? {} : { toVersion: report.toVersion }),
      ring,
      ...(drain === undefined ? {} : { drain }),
      ...(report.step === undefined ? {} : { step: report.step }),
      ...(report.failureReason === undefined ? {} : { failureReason: report.failureReason }),
      ...(report.activeAgentCount === undefined
        ? {}
        : { activeAgentCount: report.activeAgentCount }),
      ...(report.activityUnconfirmed === undefined
        ? {}
        : { activityUnconfirmed: report.activityUnconfirmed }),
      ...(report.message === undefined ? {} : { message: report.message }),
    };
    this.#statuses.set(key, status);
    this.#latestRequestId = key;

    if (matchedPending !== undefined) {
      if (matchedPending.action === "prepare") {
        if (
          report.state === "update-available" ||
          report.state === "up-to-date" ||
          report.state === "refused" ||
          report.state === "failed"
        ) {
          this.#desktopPending = undefined;
        }
      } else if (matchedPending.action === "start") {
        const toVersion = report.toVersion ?? matchedPending.toVersion ?? report.fromVersion;
        if (!matchedPending.requestedJournaled && matchedPending.drain !== undefined) {
          matchedPending.requestedJournaled = true;
          this.#journalRequested({
            requestId: matchedPending.requestId,
            actor: matchedPending.actor,
            hostKind: "desktop",
            fromVersion: report.fromVersion,
            toVersion,
            ring,
            drain: matchedPending.drain,
          });
        }
        if (report.state === "waiting-for-work" && matchedPending.drain !== undefined) {
          this.#journalStep({
            requestId: matchedPending.requestId,
            actor: matchedPending.actor,
            hostKind: "desktop",
            fromVersion: report.fromVersion,
            toVersion,
            ring,
            drain: matchedPending.drain,
            step: report.step ?? "install",
            outcome: "waiting-for-work",
          });
        } else if (
          report.state === "installing" ||
          report.state === "updated" ||
          report.state === "refused" ||
          report.state === "failed"
        ) {
          if (matchedPending.drain !== undefined) {
            this.#journalStep({
              requestId: matchedPending.requestId,
              actor: matchedPending.actor,
              hostKind: "desktop",
              fromVersion: report.fromVersion,
              toVersion,
              ring,
              drain: matchedPending.drain,
              step: report.step ?? "install",
              outcome:
                report.state === "installing" || report.state === "updated"
                  ? "succeeded"
                  : "failed",
              ...(report.failureReason === undefined
                ? {}
                : { failureReason: report.failureReason }),
            });
          }
          if (report.state === "refused" || report.state === "failed") {
            this.#options.drain.lift();
          }
          if (this.#activeRequestId === key) this.#activeRequestId = undefined;
          this.#desktopPending = undefined;
        }
      }
    }
    return status;
  }

  // Look up this request directly. The inspection history is bounded and may
  // no longer contain the request a paired client is resuming.
  #journaledUpdate(key: string) {
    const event = this.#options.journal.latestAggregateEvent({
      aggregateType: HOST_UPDATE_AGGREGATE_TYPE,
      aggregateId: key,
    });
    if (event?.eventName === HOST_UPDATE_STEP_EVENT_NAME) {
      return decodeHostUpdateStepRecorded(event.payload);
    }
    if (event?.eventName === HOST_UPDATE_REQUESTED_EVENT_NAME) {
      return decodeHostUpdateRequested(event.payload);
    }
    return undefined;
  }

  #knownStatus(key: string): HostUpdateStatus | undefined {
    const current = this.#statuses.get(key);
    if (current || this.#options.hostKind !== "headless") return current;
    const update = this.#journaledUpdate(key);
    if (!update || update.hostKind !== "headless") return undefined;
    if ("outcome" in update) return recordedStatus(update);
    // Intent alone does not establish whether the runner started.
    const { requestId, hostKind, fromVersion, toVersion, ring, drain } = update;
    return {
      requestId,
      hostKind,
      fromVersion,
      toVersion,
      ring,
      drain,
      state: "refused",
      message:
        "This update was requested but has no recorded result. Check the running version before trying again.",
    };
  }

  async #status(requestId?: AggregateId): Promise<HostUpdateStatus> {
    const key = requestId === undefined ? this.#latestRequestId : String(requestId);
    if (key !== undefined) {
      const prepared = this.#preparedHeadless.get(key);
      if (prepared?.downloadId !== undefined && this.#options.builds !== undefined) {
        await this.#refreshHeadlessPrepare(prepared);
      }
      const existing = this.#knownStatus(key);
      if (existing !== undefined) return existing;
    }
    return {
      hostKind: this.#options.hostKind,
      state: "idle",
      fromVersion: this.#options.currentVersion(),
      ring: this.#options.currentRing(),
    };
  }

  async #prepare(
    requestId: AggregateId,
    expectedCurrentVersion: string,
    actor: EventActor,
    selector?: { readonly ring?: HostUpdateRing; readonly targetVersion?: string },
  ): Promise<HostUpdateStatus> {
    const key = String(requestId);
    const currentVersion = this.#options.currentVersion();
    const ring = this.#options.currentRing();
    const existing = this.#knownStatus(key);
    if (existing !== undefined) {
      return this.#status(requestId);
    }
    if (this.isUpdateInFlight()) {
      return {
        requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "already-updating",
        message: "An update is already running on this computer.",
      };
    }
    if (expectedCurrentVersion !== currentVersion) {
      return {
        requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "version-mismatch",
        message: `This computer runs Octant ${currentVersion}, not ${expectedCurrentVersion}.`,
      };
    }

    if (this.#options.hostKind === "desktop") {
      this.#desktopPending = {
        requestId,
        action: "prepare",
        expectedCurrentVersion,
        actor,
        ring,
        requestedJournaled: false,
      };
      const status: HostUpdateStatus = {
        requestId,
        hostKind: "desktop",
        state: "preparing",
        fromVersion: currentVersion,
        ring,
        step: "prepare",
      };
      this.#statuses.set(key, status);
      this.#latestRequestId = key;
      return status;
    }

    // Reserve this ID before the first lookup. A concurrent start must not
    // race a late preparation that could overwrite its terminal status.
    const preparing: HostUpdateStatus = {
      requestId,
      hostKind: "headless",
      state: "preparing",
      fromVersion: currentVersion,
      ring: selector?.ring ?? ring,
      step: "prepare",
    };
    this.#statuses.set(key, preparing);
    try {
      return await this.#prepareHeadless(requestId, currentVersion, ring, selector);
    } finally {
      if (this.#statuses.get(key) === preparing) this.#statuses.delete(key);
    }
  }

  async #prepareHeadless(
    requestId: AggregateId,
    currentVersion: string,
    ring: HostUpdateRing,
    selector?: { readonly ring?: HostUpdateRing; readonly targetVersion?: string },
  ): Promise<HostUpdateStatus> {
    const key = String(requestId);
    let requestedRing = selector?.ring ?? ring;
    const requestedVersion = selector?.targetVersion;
    const installation = await this.#resolveInstallation();
    const ownerDecision = evaluateInstallationAction(installation, "remote-update");
    if (!ownerDecision.allowed) {
      const status: HostUpdateStatus = {
        requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring: requestedRing,
        step: "prepare",
        failureReason: mapOwnershipFailureReason(ownerDecision),
        message: ownerDecision.message.slice(0, 512),
      };
      this.#statuses.set(key, status);
      this.#latestRequestId = key;
      return status;
    }

    // Fleet inventory can know a host's version without knowing its policy.
    // A selector-free request follows this host's saved channel. Explicit
    // checks name a ring and can still inspect releases while pinned.
    const usesSavedChannel = selector?.ring === undefined && requestedVersion === undefined;
    if (usesSavedChannel) {
      const saved = await this.#savedSelection(requestId, currentVersion, ring, "prepare");
      if (typeof saved !== "string") return saved;
      requestedRing = saved;
    }

    const target = headlessTargetFor(this.#options.platform, this.#options.arch);
    if (target === undefined || this.#options.builds === undefined) {
      const status: HostUpdateStatus = {
        requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring: requestedRing,
        step: "prepare",
        failureReason: "unsupported-install",
        message: NO_UPDATE_SOURCE,
      };
      this.#statuses.set(key, status);
      this.#latestRequestId = key;
      return status;
    }

    const currentStoreVersion =
      (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
        this.#options.installRoot,
      )) ?? 0;

    // Check locally cached verified build matching ring/version first, then fetch from signed feed.
    // Skip quarantined cached builds on unpinned checks so a rolled-back archive sitting in
    // headless-builds/ never hides a newer or rolled-back release on the signed feed.
    const quarantined =
      requestedVersion === undefined ? await this.#quarantinedVersionSet() : undefined;
    const cached = await this.#findMatchingCachedBuild(
      this.#options.builds,
      target,
      requestedRing,
      requestedVersion,
      quarantined,
    );
    if (cached !== undefined) {
      const { path: cachedPath, checked } = cached;
      const transition = evaluateChannelTransition({
        currentRing: ring,
        currentVersion,
        currentStoreVersion,
        targetRing: checked.ring,
        targetVersion: checked.version,
        targetStoreVersion: checked.storeVersion,
        allowSameStoreExact: requestedVersion !== undefined,
      });
      if (transition.kind === "install") {
        this.#preparedHeadless.set(key, {
          requestId,
          target,
          fromVersion: currentVersion,
          currentStoreVersion,
          requestedRing,
          usesSavedChannel,
          ...(requestedVersion === undefined ? {} : { requestedVersion }),
          buildPath: cachedPath,
          build: checked,
        });
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "update-available",
          fromVersion: currentVersion,
          toVersion: checked.version,
          ring: checked.ring,
          storeMigration: transition.storeMigration,
          step: "prepare",
        };
        this.#statuses.set(key, status);
        this.#latestRequestId = key;
        return status;
      }
      if (transition.kind === "up-to-date" && requestedVersion !== undefined) {
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "up-to-date",
          fromVersion: currentVersion,
          ring: checked.ring,
          step: "prepare",
          message: "This computer is already running that version.",
        };
        this.#statuses.set(key, status);
        this.#latestRequestId = key;
        return status;
      }
      // Only an exact request can be refused on the strength of this
      // archive alone. The channel may already list a compatible successor.
      if (transition.kind === "hold-until-newer" && requestedVersion !== undefined) {
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          toVersion: checked.version,
          ring: checked.ring,
          step: "verify",
          failureReason:
            transition.reason === "older-store-version"
              ? "downgrade-refused"
              : "channel-downgrade-blocked",
          message: transition.message.slice(0, 512),
        };
        this.#statuses.set(key, status);
        this.#latestRequestId = key;
        return status;
      }
    }

    const download = this.#options.builds.download({
      target,
      ring: requestedRing,
      ...(requestedVersion === undefined
        ? requestedRing === ring
          ? { newerThan: currentVersion }
          : {}
        : { version: requestedVersion }),
      unattended: true,
    });
    if (download === undefined) {
      const status: HostUpdateStatus = {
        requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring: requestedRing,
        step: "download",
        failureReason: "unreachable",
        message: "No signed release feed is configured on this computer.",
      };
      this.#statuses.set(key, status);
      this.#latestRequestId = key;
      return status;
    }

    const prepared: PreparedHeadlessState = {
      requestId,
      target,
      fromVersion: currentVersion,
      currentStoreVersion,
      requestedRing,
      usesSavedChannel,
      ...(requestedVersion === undefined ? {} : { requestedVersion }),
      downloadId: String(download.downloadId),
    };
    this.#preparedHeadless.set(key, prepared);
    this.#latestRequestId = key;
    if (download.state === "refused") {
      return this.#applyDownloadRefusal(prepared, download);
    }
    const status: HostUpdateStatus = {
      requestId,
      hostKind: "headless",
      state: "preparing",
      fromVersion: currentVersion,
      ring: download.ring,
      step: download.state === "verifying" ? "verify" : "download",
    };
    this.#statuses.set(key, status);
    await this.#refreshHeadlessPrepare(prepared);
    return this.#statuses.get(key) ?? status;
  }

  async #refreshHeadlessPrepare(prepared: PreparedHeadlessState): Promise<void> {
    if (prepared.downloadId === undefined || this.#options.builds === undefined) return;
    const key = String(prepared.requestId);
    const currentStatus = this.#statuses.get(key);
    if (currentStatus !== undefined && currentStatus.state !== "preparing") return;
    const progress = this.#options.builds.downloadProgress(prepared.downloadId);
    if (progress === undefined) return;
    if (progress.state === "downloading" || progress.state === "verifying") {
      this.#statuses.set(key, {
        requestId: prepared.requestId,
        hostKind: "headless",
        state: "preparing",
        fromVersion: prepared.fromVersion,
        ...(progress.version === undefined ? {} : { toVersion: progress.version }),
        ring: progress.ring,
        step: progress.state === "verifying" ? "verify" : "download",
      });
      return;
    }
    if (progress.state === "refused") {
      this.#applyDownloadRefusal(prepared, progress);
      return;
    }
    const expectedVersion = prepared.requestedVersion ?? progress.version;
    const found =
      expectedVersion === undefined
        ? undefined
        : await this.#findMatchingCachedBuild(
            this.#options.builds,
            prepared.target,
            prepared.requestedRing,
            expectedVersion,
          );
    // Another status read can finish verification and hand off the update
    // while this one is still checking the cached archive.
    if (this.#statuses.get(key) !== currentStatus) return;
    // A concurrent cleanup may have removed the verified download. Do not
    // substitute another release from the cache for this request.
    if (!found) {
      this.#statuses.set(key, {
        requestId: prepared.requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: prepared.fromVersion,
        ring: prepared.requestedRing,
        step: "verify",
        failureReason: "build-unverified",
        message: "The verified build could not be found after download.",
      });
      return;
    }
    const { path: buildPath, checked } = found;
    const transition = evaluateChannelTransition({
      currentRing: this.#options.currentRing(),
      currentVersion: prepared.fromVersion,
      currentStoreVersion: prepared.currentStoreVersion,
      targetRing: checked.ring,
      targetVersion: checked.version,
      targetStoreVersion: checked.storeVersion,
      allowSameStoreExact: prepared.requestedVersion !== undefined,
    });
    if (transition.kind === "up-to-date") {
      this.#statuses.set(key, {
        requestId: prepared.requestId,
        hostKind: "headless",
        state: "up-to-date",
        fromVersion: prepared.fromVersion,
        ring: checked.ring,
        step: "prepare",
        message: "This computer is already up to date.",
      });
      return;
    }
    if (transition.kind === "hold-until-newer") {
      this.#statuses.set(key, {
        requestId: prepared.requestId,
        hostKind: "headless",
        state:
          transition.reason === "older-version" &&
          prepared.requestedRing === this.#options.currentRing() &&
          prepared.requestedVersion === undefined
            ? "up-to-date"
            : "refused",
        fromVersion: prepared.fromVersion,
        toVersion: checked.version,
        ring: checked.ring,
        step: "verify",
        ...(transition.reason === "older-version" &&
        prepared.requestedRing === this.#options.currentRing() &&
        prepared.requestedVersion === undefined
          ? {}
          : {
              failureReason:
                transition.reason === "older-store-version"
                  ? "downgrade-refused"
                  : "channel-downgrade-blocked",
            }),
        message: transition.message.slice(0, 512),
      });
      return;
    }
    this.#preparedHeadless.set(key, {
      requestId: prepared.requestId,
      target: prepared.target,
      fromVersion: prepared.fromVersion,
      currentStoreVersion: prepared.currentStoreVersion,
      requestedRing: prepared.requestedRing,
      usesSavedChannel: prepared.usesSavedChannel,
      ...(prepared.requestedVersion === undefined
        ? {}
        : { requestedVersion: prepared.requestedVersion }),
      buildPath,
      build: checked,
    });
    this.#statuses.set(key, {
      requestId: prepared.requestId,
      hostKind: "headless",
      state: "update-available",
      fromVersion: prepared.fromVersion,
      toVersion: checked.version,
      ring: checked.ring,
      storeMigration: transition.storeMigration,
      step: "prepare",
    });
  }

  #applyDownloadRefusal(
    prepared: PreparedHeadlessState,
    download: MemberBuildDownload,
  ): HostUpdateStatus {
    const mapped = mapDownloadRefusal(download);
    const status: HostUpdateStatus = {
      requestId: prepared.requestId,
      hostKind: "headless",
      state: mapped.state,
      fromVersion: prepared.fromVersion,
      ring: download.ring,
      step: "download",
      ...(mapped.failureReason === undefined ? {} : { failureReason: mapped.failureReason }),
      message: mapped.message,
    };
    this.#statuses.set(String(prepared.requestId), status);
    return status;
  }

  async #start(
    requestId: AggregateId,
    expectedCurrentVersion: string,
    drain: HostUpdateDrain,
    actor: EventActor,
    options?: {
      readonly ring?: HostUpdateRing;
      readonly targetVersion?: string;
      readonly deferOnTimeout?: boolean;
      readonly unattended?: boolean;
    },
  ): Promise<HostUpdateStatus> {
    const key = String(requestId);
    const currentVersion = this.#options.currentVersion();
    const ring = this.#options.currentRing();

    // Coalesce concurrent identical-requestId starts while async build
    // verification is still in flight so only one verification and runner run.
    if (this.#startingHeadless?.key === key) {
      return this.#startingHeadless.promise;
    }

    // Idempotent by requestId: if this exact request already started or finished,
    // return its status without starting a second update.
    const existing = this.#knownStatus(key);
    if (
      existing !== undefined &&
      existing.state !== "idle" &&
      (existing.state !== "preparing" || this.#options.hostKind === "headless") &&
      existing.state !== "update-available"
    ) {
      return existing;
    }

    // One update at a time per host.
    if (this.isUpdateInFlight()) {
      return {
        requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "already-updating",
        message: "An update is already running on this computer.",
      };
    }

    if (expectedCurrentVersion !== currentVersion) {
      return {
        requestId,
        hostKind: this.#options.hostKind,
        state: "refused",
        fromVersion: currentVersion,
        ring,
        failureReason: "version-mismatch",
        message: `This computer runs Octant ${currentVersion}, not ${expectedCurrentVersion}.`,
      };
    }

    if (this.#options.hostKind === "desktop") {
      this.#activeRequestId = key;
      this.#latestRequestId = key;
      const toVersion = existing?.toVersion;
      const effectiveRing = existing?.ring ?? ring;
      if (drain.kind === "wait") {
        this.#options.drain.enter(drain.minutes);
      }
      this.#desktopPending = {
        requestId,
        action: "start",
        expectedCurrentVersion,
        actor,
        drain,
        ...(toVersion === undefined ? {} : { toVersion }),
        ring: effectiveRing,
        requestedJournaled: false,
      };
      if (toVersion !== undefined) {
        this.#desktopPending.requestedJournaled = true;
        this.#journalRequested({
          requestId,
          actor,
          hostKind: "desktop",
          fromVersion: currentVersion,
          toVersion,
          ring: effectiveRing,
          drain,
        });
      }
      const status: HostUpdateStatus = {
        requestId,
        hostKind: "desktop",
        state: "running",
        fromVersion: currentVersion,
        ...(toVersion === undefined ? {} : { toVersion }),
        ring: effectiveRing,
        drain,
        step: "download",
      };
      this.#statuses.set(key, status);
      return status;
    }

    // Standalone headless host start: validate synchronously, then reserve
    // ownership BEFORE the first await so concurrent start requests with
    // different request IDs are immediately refused and identical request IDs
    // coalesce on the single in-flight start.
    const target = headlessTargetFor(this.#options.platform, this.#options.arch);
    const builds = this.#options.builds;
    if (target === undefined || builds === undefined) {
      return {
        requestId,
        hostKind: "headless",
        state: "refused",
        fromVersion: currentVersion,
        ring,
        step: "verify",
        failureReason: "unsupported-install",
        message: NO_UPDATE_SOURCE,
      };
    }

    this.#activeRequestId = key;
    this.#latestRequestId = key;
    const start = this.#startHeadlessReserved({
      key,
      requestId,
      actor,
      currentVersion,
      ring,
      drain,
      target,
      builds,
      ...(options?.ring === undefined ? {} : { requestedRing: options.ring }),
      ...(options?.targetVersion === undefined ? {} : { requestedVersion: options.targetVersion }),
      deferOnTimeout: options?.deferOnTimeout === true,
      unattended: options?.unattended === true,
    });
    return this.#reserveStart(key, start);
  }

  #reserveStart(key: string, start: Promise<HostUpdateStatus>): Promise<HostUpdateStatus> {
    const startPromise = start.finally(() => {
      if (this.#startingHeadless?.key === key) {
        this.#startingHeadless = undefined;
      }
    });
    this.#startingHeadless = { key, promise: startPromise };
    return startPromise;
  }

  async #startHeadlessReserved(input: {
    readonly key: string;
    readonly requestId: AggregateId;
    readonly actor: EventActor;
    readonly currentVersion: string;
    readonly ring: HostUpdateRing;
    readonly drain: HostUpdateDrain;
    readonly target: MemberInstallTarget;
    readonly builds: HeadlessBuilds;
    readonly requestedRing?: HostUpdateRing;
    readonly requestedVersion?: string;
    readonly deferOnTimeout: boolean;
    readonly unattended: boolean;
  }): Promise<HostUpdateStatus> {
    const {
      key,
      requestId,
      actor,
      currentVersion,
      ring,
      drain,
      target,
      builds,
      requestedRing,
      requestedVersion,
      deferOnTimeout,
    } = input;
    const releaseReservation = () => {
      if (this.#activeRequestId === key) {
        this.#activeRequestId = undefined;
      }
    };
    let launched = false;
    try {
      const installation = await this.#resolveInstallation();
      const ownerDecision = evaluateInstallationAction(installation, "remote-update");
      if (!ownerDecision.allowed) {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          ring: requestedRing ?? ring,
          step: "verify",
          failureReason: mapOwnershipFailureReason(ownerDecision),
          message: ownerDecision.message.slice(0, 512),
        };
        this.#statuses.set(key, status);
        return status;
      }
      const prepared = this.#preparedHeadless.get(key);
      let effectiveRing = requestedRing ?? prepared?.requestedRing ?? ring;
      const effectiveVersion = requestedVersion ?? prepared?.requestedVersion;
      const usesSavedChannel =
        prepared?.usesSavedChannel ??
        (requestedRing === undefined && requestedVersion === undefined);
      if (prepared === undefined && usesSavedChannel) {
        const saved = await this.#savedSelection(requestId, currentVersion, ring, "verify");
        if (typeof saved !== "string") {
          releaseReservation();
          return saved;
        }
        effectiveRing = saved;
      }
      const buildPath =
        prepared?.buildPath ??
        (effectiveVersion !== undefined && SAFE_VERSION.test(effectiveVersion)
          ? join(builds.folder, `octant-${effectiveVersion}-${target}.tar.gz`)
          : await builds.find(target, effectiveRing));
      if (buildPath === undefined) {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          ring: effectiveRing,
          step: "verify",
          failureReason: "build-unverified",
          message: "No verified newer release build is prepared on this computer.",
        };
        this.#statuses.set(key, status);
        return status;
      }

      // Always re-verify the build bytes + signature before draining or swapping.
      const verified = await builds.check(buildPath, target);
      if (verified.status === "refused") {
        releaseReservation();
        const mapped = mapBuildCheckRefusal(verified.reason);
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          ring: effectiveRing,
          step: "verify",
          failureReason: mapped.failureReason,
          message: mapped.message,
        };
        this.#statuses.set(key, status);
        return status;
      }
      const changedBuild =
        prepared?.build !== undefined && prepared.build.sha256 !== verified.sha256;
      if (
        verified.ring !== effectiveRing ||
        (effectiveVersion !== undefined && verified.version !== effectiveVersion) ||
        changedBuild
      ) {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          toVersion: verified.version,
          ring: verified.ring,
          step: "verify",
          failureReason: changedBuild ? "digest-mismatch" : "version-not-found",
          message: changedBuild
            ? "The prepared archive changed. Check for an update again."
            : "The prepared build does not match the requested channel or version.",
        };
        this.#statuses.set(key, status);
        return status;
      }
      const savedChannel = usesSavedChannel ? verified.ring : undefined;
      const selectionRefusal = await this.#selectionRefusal(requestedVersion, savedChannel);
      if (selectionRefusal) {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          toVersion: verified.version,
          ring: verified.ring,
          step: "verify",
          ...selectionRefusal,
        };
        this.#statuses.set(key, status);
        return status;
      }
      const currentStoreVersion =
        prepared?.currentStoreVersion ??
        (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
          this.#options.installRoot,
        )) ??
        0;
      const transition = evaluateChannelTransition({
        currentRing: ring,
        currentVersion,
        currentStoreVersion,
        targetRing: verified.ring,
        targetVersion: verified.version,
        targetStoreVersion: verified.storeVersion,
        allowSameStoreExact: !input.unattended && effectiveVersion !== undefined,
      });
      if (transition.kind === "up-to-date") {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          toVersion: verified.version,
          ring: verified.ring,
          step: "verify",
          failureReason: "downgrade-refused",
          message: `Refused Octant ${verified.version}, which is not newer than ${currentVersion}.`,
        };
        this.#statuses.set(key, status);
        return status;
      }
      if (transition.kind === "hold-until-newer") {
        releaseReservation();
        const status: HostUpdateStatus = {
          requestId,
          hostKind: "headless",
          state: "refused",
          fromVersion: currentVersion,
          toVersion: verified.version,
          ring: verified.ring,
          step: "verify",
          failureReason:
            transition.reason === "older-store-version"
              ? "downgrade-refused"
              : verified.ring === ring
                ? "downgrade-refused"
                : "channel-downgrade-blocked",
          message: transition.message.slice(0, 512),
        };
        this.#statuses.set(key, status);
        return status;
      }

      const storeMigration = transition.storeMigration;

      this.#journalRequested({
        requestId,
        actor,
        hostKind: "headless",
        fromVersion: currentVersion,
        toVersion: verified.version,
        ring: verified.ring,
        drain,
      });

      const initialStatus: HostUpdateStatus = {
        requestId,
        hostKind: "headless",
        state: "running",
        fromVersion: currentVersion,
        toVersion: verified.version,
        ring: verified.ring,
        storeMigration,
        drain,
        step: "drain",
      };
      this.#statuses.set(key, initialStatus);

      launched = true;
      void this.#runHeadlessUpgrade({
        requestId,
        actor,
        fromVersion: currentVersion,
        buildPath,
        build: verified,
        storeMigration,
        drain,
        deferOnTimeout,
        unattended: input.unattended,
        savedChannel,
        requestedVersion,
      }).catch(() => undefined);

      return initialStatus;
    } catch (error) {
      if (!launched) releaseReservation();
      throw error;
    }
  }

  // The scheduler rechecks before requesting installation. Unpacking and
  // draining can still take the host past the window or a policy change.
  async #unattendedDeferral(
    ring: HostUpdateRing,
    version: string,
  ): Promise<
    { readonly message: string; readonly failureReason?: HostUpdateFailureReason } | undefined
  > {
    const owner = evaluateInstallationAction(await this.#resolveInstallation(), "auto-update");
    if (!owner.allowed)
      return {
        failureReason: mapOwnershipFailureReason(owner),
        message: owner.message.slice(0, 512),
      };
    if ((await this.#quarantinedVersionSet()).has(version)) {
      return {
        failureReason: "quarantined",
        message: "The automatic update was deferred because the build is quarantined.",
      };
    }
    const policy = await this.#options.policyStore?.read().catch(() => undefined);
    if (!policy) {
      return { message: "Automatic update deferred because the update policy could not be read." };
    }
    if (policy.mode === "pinned" || policy.pinnedVersion !== undefined) {
      return {
        failureReason: "pinned",
        message: "Automatic update deferred because this computer is pinned.",
      };
    }
    if (
      policy.ring !== ring ||
      (policy.mode !== "scheduled" && policy.mode !== "install-when-idle")
    ) {
      return { message: "Automatic update policy changed before installation started." };
    }
    if (
      policy.mode === "scheduled" &&
      (!policy.maintenanceWindow ||
        !isInsideMaintenanceWindow(Date.parse(this.#options.clock()), policy.maintenanceWindow))
    ) {
      return {
        failureReason: "outside-window",
        message: "The automatic update was deferred until the next maintenance window.",
      };
    }
    return undefined;
  }

  async #savedSelection(
    requestId: AggregateId,
    currentVersion: string,
    ring: HostUpdateRing,
    step: "prepare" | "verify",
  ): Promise<HostUpdateRing | HostUpdateStatus> {
    const store = this.#options.policyStore;
    if (!store) return ring;
    const policy = await store.read(ring).catch(() => undefined);
    if (policy && policy.mode !== "pinned" && policy.pinnedVersion === undefined)
      return policy.ring;
    const status: HostUpdateStatus = {
      requestId,
      hostKind: "headless",
      state: "refused",
      fromVersion: currentVersion,
      ring: policy?.ring ?? ring,
      step,
      failureReason: policy ? "pinned" : "install-failed",
      message: policy
        ? "This computer is pinned to a specific version."
        : "The update policy could not be read. Check it before updating.",
    };
    this.#statuses.set(String(requestId), status);
    this.#latestRequestId = String(requestId);
    return status;
  }

  // The pin or saved channel may have changed during review
  // or while the host waited for active work to finish.
  async #selectionRefusal(
    requestedVersion: string | undefined,
    savedChannel?: HostUpdateRing,
  ): Promise<
    | {
        readonly failureReason: HostUpdateFailureReason;
        readonly message: string;
      }
    | undefined
  > {
    const store = this.#options.policyStore;
    if (!store) return undefined;
    const policy = await store.read(this.#options.currentRing()).catch(() => undefined);
    if (!policy) {
      return {
        failureReason: "install-failed",
        message: "The update policy could not be read. Check it before updating.",
      };
    }
    if (savedChannel !== undefined && policy.ring !== savedChannel) {
      return {
        failureReason: "version-mismatch",
        message: "The update channel changed. Check for updates again.",
      };
    }
    if (policy.mode !== "pinned" && policy.pinnedVersion === undefined) return undefined;
    const pin = policy.pinnedVersion ?? this.#options.currentVersion();
    if (requestedVersion === pin && savedChannel === undefined) return undefined;
    return {
      failureReason: "pinned",
      message: `This host is pinned to Octant ${pin}. Unpin it or request that exact version.`,
    };
  }

  async #runHeadlessUpgrade(input: {
    readonly requestId: AggregateId;
    readonly actor: EventActor;
    readonly fromVersion: string;
    readonly buildPath: string;
    readonly build: VerifiedHeadlessBuild;
    readonly storeMigration: boolean;
    readonly drain: HostUpdateDrain;
    readonly deferOnTimeout: boolean;
    readonly unattended: boolean;
    readonly savedChannel: HostUpdateRing | undefined;
    readonly requestedVersion: string | undefined;
  }): Promise<void> {
    const key = String(input.requestId);
    const workDirectory = join(this.#options.stateDirectory, "host-update", key);
    const failBeforeSwap = async (
      step: HostUpdateStep,
      failureReason: HostUpdateFailureReason | undefined,
      message: string,
      deferred = false,
    ): Promise<void> => {
      // Failure before swap: lift drain, clean work files, keep old version running.
      this.#options.drain.lift();
      await this.#clearPending(input.requestId);
      await rm(workDirectory, { force: true, recursive: true }).catch(() => undefined);
      this.#journalStep({
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.build.version,
        ring: input.build.ring,
        drain: input.drain,
        step,
        outcome: deferred ? "waiting-for-work" : "failed",
        ...(failureReason === undefined ? {} : { failureReason }),
      });
      if (!deferred && input.unattended) {
        await this.#recordInstallFailure(input.build.version, "failed").catch(() => undefined);
      }
      this.#statuses.set(key, {
        requestId: input.requestId,
        hostKind: "headless",
        state: deferred ? "deferred" : "failed",
        fromVersion: input.fromVersion,
        toVersion: input.build.version,
        ring: input.build.ring,
        storeMigration: input.storeMigration,
        drain: input.drain,
        step,
        ...(failureReason === undefined ? {} : { failureReason }),
        message,
      });
      if (this.#activeRequestId === key) this.#activeRequestId = undefined;
    };

    try {
      // 1. Unpack verified tarball into private state work folder and re-check digests.
      const unpacked = await (this.#options.unpackBuild ?? unpackVerifiedBuildForUpgrade)({
        tarPath: input.buildPath,
        workDirectory,
        expectedManifestSha256: input.build.manifestSha256,
        expectedSignatureSha256: input.build.signatureSha256,
      });
      if (unpacked.status === "refused") {
        await failBeforeSwap(
          "verify",
          unpacked.reason,
          "The unpacked build did not match its verified manifest and signature.",
        );
        return;
      }

      // 2. Drain running turns according to the person's drain choice.
      let drainTimedOut = false;
      if (input.drain.kind === "wait") {
        this.#options.drain.enter(input.drain.minutes);
        while (!this.#disposed) {
          const drainStatus = this.#options.drain.status();
          if (drainStatus.state === "drained") break;
          if (drainStatus.state === "timed-out") {
            drainTimedOut = true;
            break;
          }
          if (drainStatus.state === "not-draining") {
            await failBeforeSwap("drain", "drain-failed", "The host drain lifted before swapping.");
            return;
          }
          await this.#sleep(DRAIN_POLL_MS);
        }
        if (this.#disposed) {
          this.#options.drain.lift();
          await rm(workDirectory, { force: true, recursive: true }).catch(() => undefined);
          if (this.#activeRequestId === key) this.#activeRequestId = undefined;
          return;
        }
      } else {
        // Briefly refuse new turns during handoff to the detached upgrader.
        this.#options.drain.enter(1);
      }
      if (input.deferOnTimeout && drainTimedOut) {
        await failBeforeSwap(
          "drain",
          "deferred-busy",
          "Deferred the unattended update because active work is still running.",
          true,
        );
        return;
      }

      // 3. Write private context + pending marker and launch outside this service.
      if (this.#options.platform !== "linux" && this.#options.platform !== "darwin") {
        await failBeforeSwap(
          "swap",
          "unsupported-install",
          "Detached headless upgrades are supported on Linux and macOS.",
        );
        return;
      }
      const contextPath = join(workDirectory, "context.json");
      const launchdPlistPath =
        this.#options.platform === "darwin"
          ? join(
              this.#options.stateDirectory,
              "host-update",
              `app.octant.upgrade.${key.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16)}.plist`,
            )
          : undefined;
      await clearHostUpdateResultFile(this.#options.resultPath).catch(() => undefined);
      await writeHostUpdateContextFile(contextPath, {
        schemaVersion: 1,
        claimRequired: true,
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.build.version,
        ring: input.build.ring,
        drain: input.drain,
        storeMigration: input.storeMigration,
        resultPath: this.#options.resultPath,
        cleanupWorkDir: workDirectory,
        ...(launchdPlistPath === undefined ? {} : { cleanupLaunchdPlist: launchdPlistPath }),
      });
      await writeHostUpdatePendingFile(this.#options.pendingPath, {
        schemaVersion: 1,
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.build.version,
        ring: input.build.ring,
        drain: input.drain,
        storeMigration: input.storeMigration,
        startedAt: decodeTimestamp(this.#options.clock()),
      });

      this.#statuses.set(key, {
        requestId: input.requestId,
        hostKind: "headless",
        state: "running",
        fromVersion: input.fromVersion,
        toVersion: input.build.version,
        ring: input.build.ring,
        storeMigration: input.storeMigration,
        drain: input.drain,
        step: "swap",
      });

      if (input.unattended) {
        const deferral = await this.#unattendedDeferral(input.build.ring, input.build.version);
        if (deferral) {
          await failBeforeSwap("drain", deferral.failureReason, deferral.message, true);
          return;
        }
      } else {
        const selectionRefusal = await this.#selectionRefusal(
          input.requestedVersion,
          input.savedChannel,
        );
        if (selectionRefusal) {
          await failBeforeSwap("swap", selectionRefusal.failureReason, selectionRefusal.message);
          return;
        }
      }
      // No awaits between observing activity and requesting the launch.
      const counts = this.#options.workCounts?.();
      if (
        input.deferOnTimeout &&
        (this.#disposed ||
          this.#options.drain.status().state !== "drained" ||
          counts?.active ||
          counts?.pendingApprovals)
      ) {
        await failBeforeSwap(
          "drain",
          "deferred-busy",
          counts?.pendingApprovals
            ? "Deferred the unattended update because an approval is still waiting."
            : "Deferred the unattended update because the host is no longer idle.",
          true,
        );
        return;
      }
      const launch = await this.#launchRunner({
        platform: this.#options.platform,
        uid: this.#options.uid,
        requestId: key,
        installRoot: this.#options.installRoot,
        stateDirectory: this.#options.stateDirectory,
        artifactRoot: unpacked.artifactRoot,
        updateContextPath: contextPath,
        environment: this.#options.environment ?? {},
      });
      if (launch === "failed") {
        await failBeforeSwap(
          "swap",
          "runner-launch-failed",
          "Octant could not start the out-of-service upgrade runner, so the current version stayed running.",
        );
        return;
      }

      // If the runner fails before stopping this server (e.g., backup failed or
      // owner stop refused), this server stays alive and consumes the result
      // file so the drain lifts and the caller sees the failure cleanly.
      this.#watchResultWhileRunning();
    } catch {
      await failBeforeSwap(
        "swap",
        "install-failed",
        "The update failed before swapping, so the current version stayed running.",
      );
    }
  }

  async #launchRunner(
    input: LaunchOutOfServiceUpgradeInput,
  ): Promise<"launched" | "failed" | "uncertain"> {
    // The service manager can lose its reply after the runner has started.
    // Only the winner of the rename can abandon a launch and remove its files.
    const interrupt = () => claimHostUpdateContextFile(input.updateContextPath, "interrupted");
    try {
      const result = await (this.#options.launchUpgrade ?? launchOutOfServiceUpgrade)(input);
      if (result.status === "launched") return "launched";
    } catch (error) {
      if (await interrupt()) throw error;
      return "uncertain";
    }
    return (await interrupt()) ? "failed" : "uncertain";
  }

  async #runHeadlessRollback(input: {
    readonly requestId: AggregateId;
    readonly actor: EventActor;
    readonly fromVersion: string;
    readonly toVersion: string;
    readonly ring: HostUpdateRing;
    readonly drain: HostUpdateDrain;
    readonly platform: "linux" | "darwin";
  }): Promise<void> {
    const key = String(input.requestId);
    const workDirectory = join(this.#options.stateDirectory, "host-update", key);
    const fail = async (
      step: HostUpdateStep,
      failureReason: HostUpdateFailureReason,
      message: string,
    ): Promise<void> => {
      this.#options.drain.lift();
      await this.#clearPending(input.requestId);
      await rm(workDirectory, { force: true, recursive: true }).catch(() => undefined);
      this.#journalStep({
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        ring: input.ring,
        drain: input.drain,
        step,
        outcome: "failed",
        failureReason,
      });
      this.#statuses.set(key, {
        requestId: input.requestId,
        hostKind: "headless",
        state: "failed",
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        ring: input.ring,
        storeMigration: false,
        drain: input.drain,
        step,
        failureReason,
        message,
      });
      if (this.#activeRequestId === key) this.#activeRequestId = undefined;
    };
    try {
      if (input.drain.kind === "wait") {
        this.#options.drain.enter(input.drain.minutes);
        while (!this.#disposed) {
          const drainStatus = this.#options.drain.status();
          if (drainStatus.state === "drained" || drainStatus.state === "timed-out") break;
          if (drainStatus.state === "not-draining") {
            await fail("drain", "drain-failed", "The host drain lifted before rollback.");
            return;
          }
          await this.#sleep(DRAIN_POLL_MS);
        }
        if (this.#disposed) {
          this.#options.drain.lift();
          if (this.#activeRequestId === key) this.#activeRequestId = undefined;
          return;
        }
      } else {
        this.#options.drain.enter(1);
      }
      const contextPath = join(workDirectory, "context.json");
      const launchdPlistPath =
        input.platform === "darwin"
          ? join(
              this.#options.stateDirectory,
              "host-update",
              `app.octant.upgrade.${key.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16)}.plist`,
            )
          : undefined;
      await clearHostUpdateResultFile(this.#options.resultPath).catch(() => undefined);
      await writeHostUpdateContextFile(contextPath, {
        schemaVersion: 1,
        claimRequired: true,
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        ring: input.ring,
        drain: input.drain,
        storeMigration: false,
        resultPath: this.#options.resultPath,
        cleanupWorkDir: workDirectory,
        ...(launchdPlistPath === undefined ? {} : { cleanupLaunchdPlist: launchdPlistPath }),
      });
      await writeHostUpdatePendingFile(this.#options.pendingPath, {
        schemaVersion: 1,
        requestId: input.requestId,
        actor: input.actor,
        hostKind: "headless",
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        ring: input.ring,
        drain: input.drain,
        storeMigration: false,
        startedAt: decodeTimestamp(this.#options.clock()),
      });
      this.#statuses.set(key, {
        requestId: input.requestId,
        hostKind: "headless",
        state: "running",
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        ring: input.ring,
        storeMigration: false,
        drain: input.drain,
        step: "roll-back",
      });
      const launch = await this.#launchRunner({
        platform: input.platform,
        uid: this.#options.uid,
        requestId: key,
        installRoot: this.#options.installRoot,
        stateDirectory: this.#options.stateDirectory,
        mode: "rollback",
        targetVersion: input.toVersion,
        updateContextPath: contextPath,
        environment: this.#options.environment ?? {},
      });
      if (launch === "failed") {
        await fail(
          "roll-back",
          "runner-launch-failed",
          "Octant could not start the out-of-service rollback runner, so the current version stayed running.",
        );
        return;
      }
      this.#watchResultWhileRunning();
    } catch {
      await fail(
        "roll-back",
        "install-failed",
        "The rollback failed before swapping, so the current version stayed running.",
      );
    }
  }

  async #resolveInstallation(): Promise<ResolvedInstallation> {
    if (this.#options.resolveInstall !== undefined) {
      return this.#options.resolveInstall();
    }
    return resolveInstallation({
      installRoot: this.#options.installRoot,
      uid: this.#options.uid,
    });
  }

  async #quarantinedVersionSet(): Promise<ReadonlySet<string>> {
    if (this.#options.stateStore === undefined) return new Set();
    try {
      const state = await this.#options.stateStore.read();
      return new Set(state.quarantinedVersions);
    } catch {
      return new Set();
    }
  }

  async #findMatchingCachedBuild(
    builds: HeadlessBuilds,
    target: MemberInstallTarget,
    ring: HostUpdateRing,
    version?: string,
    skipVersions?: ReadonlySet<string>,
  ): Promise<{ readonly path: string; readonly checked: VerifiedHeadlessBuild } | undefined> {
    if (version !== undefined) {
      if (!SAFE_VERSION.test(version)) return undefined;
      const exactPath = join(builds.folder, `octant-${version}-${target}.tar.gz`);
      const checked = await builds.check(exactPath, target);
      if (checked.status === "verified" && checked.version === version && checked.ring === ring) {
        return { path: exactPath, checked };
      }
      return undefined;
    }
    const newestPath = await builds.find(target, ring);
    if (newestPath !== undefined) {
      const checked = await builds.check(newestPath, target);
      if (
        checked.status === "verified" &&
        checked.ring === ring &&
        !(skipVersions?.has(checked.version) ?? false)
      ) {
        return { path: newestPath, checked };
      }
    }
    return undefined;
  }

  #readHistory(): HostUpdateHistoryEntry[] {
    try {
      const rows = this.#options.connection
        .prepare(
          `SELECT payload_json FROM event_journal
           WHERE stream = ? AND event_name = ?
           ORDER BY global_sequence DESC
           LIMIT ?`,
        )
        .all(HOST_UPDATE_AGGREGATE_TYPE, HOST_UPDATE_STEP_EVENT_NAME, HISTORY_LIMIT);
      const entries: HostUpdateHistoryEntry[] = [];
      for (const row of rows) {
        if (typeof row !== "object" || row === null || !("payload_json" in row)) continue;
        const raw = (row as { readonly payload_json?: unknown }).payload_json;
        if (typeof raw !== "string") continue;
        try {
          const decoded = decodeHostUpdateStepRecorded(JSON.parse(raw));
          entries.push({
            requestId: decoded.requestId,
            actorKind: decoded.actor.kind,
            fromVersion: decoded.fromVersion,
            toVersion: decoded.toVersion,
            ring: decoded.ring,
            outcome: decoded.outcome,
            step: decoded.step,
            ...(decoded.failureReason === undefined
              ? {}
              : { failureReason: decoded.failureReason }),
            ...(decoded.storeRestored === undefined
              ? {}
              : { storeRestored: decoded.storeRestored }),
            recordedAt: decoded.recordedAt,
          });
        } catch {
          // Skip malformed legacy rows without failing inspection.
        }
      }
      return entries;
    } catch {
      return [];
    }
  }

  #watchResultWhileRunning(polls = 0): void {
    this.#stopStartupWatcher();
    if (this.#disposed || !this.isUpdateInFlight()) return;
    // Slow down after the initial health check window. A late result must
    // still release the scheduler on a host with no connected clients.
    const delay = polls < STARTUP_RESULT_FAST_POLLS ? STARTUP_RESULT_POLL_MS : LATE_RESULT_POLL_MS;
    const watcher = setTimeout(() => {
      void this.#consumeResultFileIfPresent()
        .catch(() => undefined)
        .finally(() => {
          if (this.#startupWatcher === watcher) this.#watchResultWhileRunning(polls + 1);
        });
    }, delay);
    this.#startupWatcher = watcher;
    watcher.unref?.();
  }

  #stopStartupWatcher(): void {
    if (this.#startupWatcher !== undefined) {
      clearTimeout(this.#startupWatcher);
      this.#startupWatcher = undefined;
    }
  }

  #consumeResultFileIfPresent(): Promise<HostUpdateResultFile | undefined> {
    // The startup watcher and a reconnecting client can read the same result.
    // Share the whole operation, including failure accounting and cleanup.
    this.#consumingResult ??= this.#consumeResultFile().finally(() => {
      this.#consumingResult = undefined;
    });
    return this.#consumingResult;
  }

  async #clearPending(requestId: AggregateId): Promise<void> {
    const pending = await readHostUpdatePendingFile(this.#options.pendingPath);
    if (pending?.requestId === requestId) {
      await clearHostUpdatePendingFile(this.#options.pendingPath).catch(() => undefined);
    }
  }

  async #interruptUnclaimedRunner(pending: HostUpdatePendingFile): Promise<boolean> {
    const path = join(
      this.#options.stateDirectory,
      "host-update",
      pending.requestId,
      "context.json",
    );
    const context = await readHostUpdateContextFile(path);
    const matches = (file: typeof context) =>
      file?.claimRequired === true &&
      file.requestId === pending.requestId &&
      file.resultPath === this.#options.resultPath;
    if (matches(context) && (await claimHostUpdateContextFile(path, "interrupted"))) return true;
    // Recovery itself may have stopped after the rename, before the append.
    return matches(await readHostUpdateContextFile(`${path}.interrupted`));
  }

  async #recoverPending(pending: HostUpdatePendingFile, hasResult: boolean): Promise<void> {
    const { requestId, hostKind, fromVersion, toVersion, ring, drain, storeMigration } = pending;
    const recorded = this.#journaledUpdate(requestId);
    if (recorded && "outcome" in recorded) {
      // Cleanup may have stopped after committing the result.
      if (!hasResult) await this.#clearPending(requestId);
      return;
    }
    if (!hasResult && (await this.#interruptUnclaimedRunner(pending))) {
      this.#journalStep({
        requestId,
        actor: pending.actor,
        hostKind,
        fromVersion,
        toVersion,
        ring,
        drain,
        step: "swap",
        outcome: "failed",
        failureReason: "runner-launch-failed",
      });
      this.#latestRequestId = requestId;
      await this.#clearPending(requestId);
      return;
    }
    // A drain is process-local. Only the process that launched the runner
    // owns a drain to lift when its result arrives.
    this.#recoveredRequestId = requestId;
    this.#latestRequestId = requestId;
    this.#statuses.set(requestId, {
      requestId,
      hostKind,
      fromVersion,
      toVersion,
      ring,
      drain,
      storeMigration,
      state: "running",
    });
    this.#watchResultWhileRunning();
  }

  async #consumeResultFile(): Promise<HostUpdateResultFile | undefined> {
    const result = await readHostUpdateResultFile(this.#options.resultPath);
    // Startup runs asynchronously. A start, rollback or status request can
    // be the first caller to see an unresolved runner on disk.
    if (!this.isUpdateInFlight() && this.#options.hostKind === "headless") {
      const pending = await readHostUpdatePendingFile(this.#options.pendingPath);
      if (!this.#disposed && pending) {
        await this.#recoverPending(pending, pending.requestId === result?.requestId);
        if (pending.requestId !== result?.requestId) return undefined;
      }
    }
    if (result === undefined || this.#disposed) return undefined;
    const key = String(result.requestId);
    // An unrelated file cannot change the active installation, quarantine
    // or journal. Its owner can still atomically replace it with the reply.
    const runner = this.#recoveredRequestId ?? this.#activeRequestId ?? this.#startingHeadless?.key;
    if (runner !== undefined && runner !== key) return undefined;
    const recorded = this.#journaledUpdate(key);
    const terminal =
      recorded && "outcome" in recorded && recorded.outcome !== "waiting-for-work"
        ? recorded
        : undefined;
    if (!terminal) {
      // Keep the result and reservation on a failed write. The receipt in
      // the same atomic state write makes a crash before append replayable.
      await this.#recordTerminalOutcome(result);
      this.#journalStep({
        requestId: result.requestId,
        actor: result.actor,
        hostKind: result.hostKind,
        fromVersion: result.fromVersion,
        toVersion: result.toVersion,
        ring: result.ring,
        drain: result.drain,
        step: result.step,
        outcome: result.outcome === "updated" ? "succeeded" : result.outcome,
        ...(result.failureReason === undefined ? {} : { failureReason: result.failureReason }),
        ...(result.storeRestored === undefined ? {} : { storeRestored: result.storeRestored }),
      });
    }

    this.#statuses.set(key, recordedStatus(terminal ?? result));
    await clearHostUpdateResultFile(this.#options.resultPath).catch(() => undefined);
    await this.#clearPending(result.requestId);
    if (this.#recoveredRequestId === key) this.#recoveredRequestId = undefined;
    if (this.#activeRequestId === key) {
      this.#activeRequestId = undefined;
      // If this process is the old server that never stopped, lift the drain now.
      this.#options.drain.lift();
    }
    if (!this.isUpdateInFlight()) {
      this.#latestRequestId = key;
      this.#stopStartupWatcher();
    }
    return result;
  }

  async #recordTerminalOutcome(result: HostUpdateResultFile): Promise<void> {
    if (result.outcome === "updated" && this.#options.hostKind === "headless") {
      const storeVersion =
        (await (this.#options.readInstalledStoreVersion ?? defaultReadInstalledStoreVersion)(
          this.#options.installRoot,
        )) ?? 0;
      // A local alias can reject this advisory refresh. Never loosen ownership
      // checks or strand the authoritative result because of that refusal.
      await recordHealthyInstallationVersion({
        installRoot: this.#options.installRoot,
        version: result.toVersion,
        storeVersion,
        ring: result.ring,
        now: this.#options.clock,
        uid: this.#options.uid,
      }).catch(() => undefined);
    }
    if (this.#options.stateStore === undefined) return;
    if (result.outcome === "updated") {
      const state = await this.#options.stateStore.read();
      if (state.lastAppliedResultId === result.requestId) return;
      const clearAvailable = state.availableVersion === result.toVersion;
      const {
        availableVersion: _av,
        availableRing: _ar,
        availableStoreVersion: _as,
        lastDeferredReason: _dr,
        lastDeferredAt: _da,
        failedInstall: _failed,
        lastFailureAt: _lastFailure,
        ...rest
      } = state;
      await this.#options.stateStore.write({
        ...rest,
        lastAppliedResultId: result.requestId,
        consecutiveFailures: 0,
        ...(clearAvailable || state.availableVersion === undefined
          ? {}
          : {
              availableVersion: state.availableVersion,
              ...(state.availableRing === undefined ? {} : { availableRing: state.availableRing }),
              ...(state.availableStoreVersion === undefined
                ? {}
                : { availableStoreVersion: state.availableStoreVersion }),
            }),
      });
      return;
    }
    await this.#recordInstallFailure(result.toVersion, result.outcome, result.requestId);
  }

  async #recordInstallFailure(
    version: string,
    outcome: "failed" | "rolled-back" | "recovery-required",
    requestId?: AggregateId,
  ): Promise<void> {
    const store = this.#options.stateStore;
    if (store === undefined) return;
    const state = await store.read();
    if (requestId !== undefined && state.lastAppliedResultId === requestId) return;
    const count =
      state.failedInstall?.version === version ? Math.min(3, state.failedInstall.count + 1) : 1;
    const quarantine = shouldQuarantineVersion({ outcome, consecutiveFailures: count });
    const quarantinedVersions =
      quarantine && !state.quarantinedVersions.includes(version)
        ? [...state.quarantinedVersions, version].slice(-16)
        : state.quarantinedVersions;
    await store.write({
      ...state,
      ...(requestId === undefined ? {} : { lastAppliedResultId: requestId }),
      failedInstall: { version, count },
      consecutiveFailures: count,
      lastFailureAt: this.#options.clock(),
      quarantinedVersions,
    });
  }

  #journalRequested(input: {
    readonly requestId: AggregateId;
    readonly actor: EventActor;
    readonly hostKind: HostUpdateHostKind;
    readonly fromVersion: string;
    readonly toVersion: string;
    readonly ring: HostUpdateRing;
    readonly drain: HostUpdateDrain;
  }): void {
    const requestedAt = decodeTimestamp(this.#options.clock());
    const aggregateId = decodeAggregateId(String(input.requestId));
    this.#options.journal.append({
      aggregate: {
        aggregateType: HOST_UPDATE_AGGREGATE_TYPE,
        aggregateId,
      },
      expectedVersion: readAggregateVersion(
        this.#options.connection,
        HOST_UPDATE_AGGREGATE_TYPE,
        aggregateId,
      ),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: HOST_UPDATE_REQUESTED_EVENT_NAME,
          eventVersion: 1,
          hostId: LOCAL_HOST_ID,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor: input.actor,
          occurredAt: requestedAt,
          payload: {
            requestId: input.requestId,
            actor: input.actor,
            hostKind: input.hostKind,
            fromVersion: input.fromVersion,
            toVersion: input.toVersion,
            ring: input.ring,
            drain: input.drain,
            requestedAt,
          },
        },
      ],
    });
  }

  #journalStep(input: {
    readonly requestId: AggregateId;
    readonly actor: EventActor;
    readonly hostKind: HostUpdateHostKind;
    readonly fromVersion: string;
    readonly toVersion: string;
    readonly ring: HostUpdateRing;
    readonly drain: HostUpdateDrain;
    readonly step: HostUpdateStep;
    readonly outcome: HostUpdateStepOutcome;
    readonly failureReason?: HostUpdateFailureReason;
    readonly storeRestored?: boolean;
  }): void {
    const recordedAt = decodeTimestamp(this.#options.clock());
    const aggregateId = decodeAggregateId(String(input.requestId));
    this.#options.journal.append({
      aggregate: {
        aggregateType: HOST_UPDATE_AGGREGATE_TYPE,
        aggregateId,
      },
      expectedVersion: readAggregateVersion(
        this.#options.connection,
        HOST_UPDATE_AGGREGATE_TYPE,
        aggregateId,
      ),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: HOST_UPDATE_STEP_EVENT_NAME,
          eventVersion: 1,
          hostId: LOCAL_HOST_ID,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor: input.actor,
          occurredAt: recordedAt,
          payload: {
            requestId: input.requestId,
            actor: input.actor,
            hostKind: input.hostKind,
            fromVersion: input.fromVersion,
            toVersion: input.toVersion,
            ring: input.ring,
            drain: input.drain,
            step: input.step,
            outcome: input.outcome,
            ...(input.failureReason === undefined ? {} : { failureReason: input.failureReason }),
            ...(input.storeRestored === undefined ? {} : { storeRestored: input.storeRestored }),
            recordedAt,
          },
        },
      ],
    });
  }
}

function mapOwnershipFailureReason(
  decision: Extract<InstallationActionDecision, { readonly allowed: false }>,
): HostUpdateFailureReason {
  switch (decision.code) {
    case "desktop-managed":
    case "package-manager-managed":
    case "container-managed":
    case "temporary-ssh":
      return "externally-managed";
    default:
      return "unsupported-install";
  }
}

async function findRollbackCandidate(input: {
  readonly installRoot: string;
  readonly currentVersion: string;
  readonly currentStoreVersion: number;
  readonly preferredVersion?: string;
}): Promise<HostUpdateRollbackCandidate | undefined> {
  const versionsDir = join(input.installRoot, "versions");
  let entries;
  try {
    entries = await readdir(versionsDir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const candidates: Array<{
    readonly version: string;
    readonly storeVersion: number;
    readonly mtimeMs: number;
  }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (entry.name === input.currentVersion || !SAFE_VERSION.test(entry.name)) continue;
    const dir = join(versionsDir, entry.name);
    const stats = await lstat(dir).catch(() => undefined);
    if (stats === undefined || stats.isSymbolicLink() || !stats.isDirectory()) continue;
    const manifestText = await readFile(
      join(dir, HEADLESS_ARTIFACT_MANIFEST_FILENAME),
      "utf8",
    ).catch(() => undefined);
    if (manifestText === undefined) continue;
    try {
      const manifest = decodeHeadlessArtifactManifest(manifestText);
      candidates.push({
        version: manifest.artifactVersion,
        storeVersion: manifest.storeVersion,
        mtimeMs: stats.mtimeMs,
      });
    } catch {
      continue;
    }
  }
  if (candidates.length === 0) return undefined;
  candidates.sort((left, right) => {
    const leftPref = left.version === input.preferredVersion ? 1 : 0;
    const rightPref = right.version === input.preferredVersion ? 1 : 0;
    if (leftPref !== rightPref) return rightPref - leftPref;
    return right.mtimeMs - left.mtimeMs;
  });
  const chosen = candidates[0];
  if (chosen === undefined) return undefined;
  const compatible = chosen.storeVersion === input.currentStoreVersion;
  return {
    version: chosen.version,
    storeVersion: chosen.storeVersion,
    compatible,
    ...(compatible
      ? {}
      : {
          reason: `Requires store schema ${chosen.storeVersion}; current host uses ${input.currentStoreVersion}. Restore a pre-upgrade backup offline.`,
        }),
  };
}

function recordedStatus(record: HostUpdateStepRecorded | HostUpdateResultFile): HostUpdateStatus {
  const { outcome } = record;
  const state =
    outcome === "succeeded" ? "updated" : outcome === "waiting-for-work" ? "deferred" : outcome;
  return {
    requestId: record.requestId,
    hostKind: record.hostKind,
    state,
    fromVersion: record.fromVersion,
    toVersion: record.toVersion,
    ring: record.ring,
    drain: record.drain,
    step: record.step,
    ...("storeMigration" in record ? { storeMigration: record.storeMigration } : {}),
    ...(record.failureReason === undefined ? {} : { failureReason: record.failureReason }),
    ...(record.storeRestored === undefined ? {} : { storeRestored: record.storeRestored }),
    ...(state === "deferred"
      ? {}
      : { message: terminalResultMessage({ ...record, outcome: state }) }),
  };
}

function terminalResultMessage(
  result: Pick<HostUpdateResultFile, "outcome" | "fromVersion" | "toVersion" | "storeRestored">,
): string {
  switch (result.outcome) {
    case "updated":
      return `Octant updated from ${result.fromVersion} to ${result.toVersion}.`;
    case "rolled-back":
      return result.storeRestored
        ? `Octant ${result.toVersion} failed its health check and rolled back to ${result.fromVersion}; the store was restored from its verified backup.`
        : `Octant ${result.toVersion} failed its health check and rolled back to ${result.fromVersion}.`;
    case "recovery-required":
      return `Octant ${result.toVersion} failed its health check and could not restore the store backup. Octant stayed stopped for manual recovery.`;
    case "failed":
      return `Octant could not finish the update from ${result.fromVersion} to ${result.toVersion}. Check the service status and running version.`;
  }
}
