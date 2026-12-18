import { randomUUID } from "node:crypto";
import { AggregateId, decodeUtcTimestamp, type AppReleaseRing } from "@octant/contracts";
import type { HostUpdatePolicy, HostUpdateStatus } from "@octant/contracts/host-update";
import { evaluateAutoUpdateCycle, type AutoUpdateDecision } from "@octant/domain";
import {
  resolveInstallation,
  type HostUpdatePolicyStore,
  type HostUpdateSchedulerState,
  type HostUpdateStateStore,
} from "@octant/host-runtime";
import { Schema } from "effect";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const DEFAULT_TICK_MS = 60_000;
const DOWNLOAD_POLL_MS = 1_000;
const DOWNLOAD_MAX_POLLS = 120;

export interface AutoUpdateHostPort {
  readonly hostId: string;
  readonly installRoot: string;
  readonly currentVersion: () => string;
  readonly readInstalledStoreVersion: () => Promise<number>;
  readonly workCounts: () => { readonly active: number; readonly pendingApprovals: number };
  readonly isUpdateInFlight: () => boolean;
  readonly checkAndDownload: (input: {
    readonly ring: AppReleaseRing;
    readonly download: boolean;
  }) => Promise<
    | {
        readonly status: "available";
        readonly version: string;
        readonly ring: AppReleaseRing;
        readonly storeVersion: number;
        readonly downloaded: boolean;
      }
    | { readonly status: "up-to-date" }
    | { readonly status: "failed" }
  >;
  readonly startUnattendedInstall: (input: {
    readonly requestId: AggregateId;
    readonly expectedCurrentVersion: string;
    readonly ring: AppReleaseRing;
    readonly version: string;
  }) => Promise<HostUpdateStatus>;
}

export interface HostAutoUpdateSchedulerOptions {
  readonly host: AutoUpdateHostPort;
  readonly policyStore: HostUpdatePolicyStore;
  readonly stateStore: HostUpdateStateStore;
  readonly nowMs?: () => number;
  readonly tickMs?: number;
  readonly maxJitterMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly uuid?: () => string;
  readonly setIntervalFn?: typeof setInterval;
  readonly clearIntervalFn?: typeof clearInterval;
}

/**
 * Host-owned unattended update scheduler for standalone headless hosts.
 * Runs independently of connected clients. Defaults to `manual` policy (zero
 * background network calls). Never forces a stop: active turns or pending
 * approvals defer installation and lift the drain.
 */
export class HostAutoUpdateScheduler {
  readonly #options: HostAutoUpdateSchedulerOptions;
  readonly #nowMs: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #uuid: () => string;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;
  #disposed = false;

  constructor(options: HostAutoUpdateSchedulerOptions) {
    this.#options = options;
    this.#nowMs = options.nowMs ?? Date.now;
    this.#sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.#uuid = options.uuid ?? randomUUID;
  }

  start(): void {
    if (this.#disposed || this.#timer !== undefined) return;
    const setInt = this.#options.setIntervalFn ?? setInterval;
    this.#timer = setInt(() => {
      void this.tick().catch(() => undefined);
    }, this.#options.tickMs ?? DEFAULT_TICK_MS);
    this.#timer.unref?.();
  }

  dispose(): void {
    this.#disposed = true;
    if (this.#timer !== undefined) {
      const clearInt = this.#options.clearIntervalFn ?? clearInterval;
      clearInt(this.#timer);
      this.#timer = undefined;
    }
  }

  async tick(): Promise<AutoUpdateDecision> {
    if (this.#disposed || this.#running) {
      return { kind: "idle", reason: "update-in-flight" };
    }
    this.#running = true;
    try {
      const policy = await this.#options.policyStore.read().catch(() => undefined);
      if (policy === undefined || policy.mode === "manual") {
        return { kind: "idle", reason: "manual" };
      }
      const state = await this.#options.stateStore.read();
      const installation = await resolveInstallation({
        installRoot: this.#options.host.installRoot,
      });
      const nowMs = this.#nowMs();
      const nowIso = decodeUtcTimestamp(new Date(nowMs).toISOString());
      const installedVersion = this.#options.host.currentVersion();
      const installedStoreVersion = await this.#options.host.readInstalledStoreVersion();
      const counts = this.#options.host.workCounts();

      let currentState = state;
      const evaluate = (downloaded: boolean, s: HostUpdateSchedulerState) =>
        evaluateAutoUpdateCycle({
          hostId: this.#options.host.hostId,
          policy,
          installOwner: installation.owner,
          nowMs,
          installedVersion,
          installedStoreVersion,
          ...(s.availableVersion !== undefined &&
          s.availableRing !== undefined &&
          s.availableStoreVersion !== undefined
            ? {
                available: {
                  version: s.availableVersion,
                  ring: s.availableRing,
                  storeVersion: s.availableStoreVersion,
                  downloaded,
                },
              }
            : {}),
          ...(s.lastCheckAt === undefined ? {} : { lastCheckAtMs: Date.parse(s.lastCheckAt) }),
          ...(s.lastFailureAt === undefined
            ? {}
            : { lastFailureAtMs: Date.parse(s.lastFailureAt) }),
          consecutiveFailures: s.consecutiveFailures,
          quarantinedVersions: s.quarantinedVersions,
          workInFlightCount: counts.active,
          pendingApprovalCount: counts.pendingApprovals,
          updateInFlight: this.#options.host.isUpdateInFlight(),
          ...(this.#options.maxJitterMs === undefined
            ? {}
            : { maxJitterMs: this.#options.maxJitterMs }),
        });

      let decision = evaluate(false, currentState);

      if (decision.kind === "check") {
        const shouldDownload =
          policy.mode === "download" ||
          policy.mode === "install-when-idle" ||
          policy.mode === "scheduled";
        const result = await this.#options.host.checkAndDownload({
          ring: decision.ring,
          download: shouldDownload,
        });
        if (result.status === "failed") {
          await this.#options.stateStore.write({
            ...currentState,
            lastFailureAt: nowIso,
            consecutiveFailures: currentState.consecutiveFailures + 1,
          });
          return decision;
        }
        if (result.status === "up-to-date") {
          const {
            availableVersion: _av,
            availableRing: _ar,
            availableStoreVersion: _as,
            ...rest
          } = currentState;
          await this.#options.stateStore.write({
            ...rest,
            lastCheckAt: nowIso,
            consecutiveFailures: 0,
          });
          return { kind: "idle", reason: "up-to-date" };
        }
        currentState = {
          ...currentState,
          lastCheckAt: nowIso,
          consecutiveFailures: 0,
          availableVersion: result.version,
          availableRing: result.ring,
          availableStoreVersion: result.storeVersion,
        };
        await this.#options.stateStore.write(currentState);
        decision = evaluate(result.downloaded, currentState);
      }

      if (decision.kind === "download") {
        const result = await this.#options.host.checkAndDownload({
          ring: decision.ring,
          download: true,
        });
        if (result.status === "available" && result.downloaded) {
          currentState = {
            ...currentState,
            availableVersion: result.version,
            availableRing: result.ring,
            availableStoreVersion: result.storeVersion,
            consecutiveFailures: 0,
          };
          await this.#options.stateStore.write(currentState);
          decision = evaluate(true, currentState);
        } else {
          return decision;
        }
      }

      if (decision.kind === "defer") {
        if (
          currentState.lastDeferredReason !== decision.reason &&
          decision.reason !== "notify-only" &&
          decision.reason !== "download-only"
        ) {
          await this.#options.stateStore.write({
            ...currentState,
            lastDeferredReason: decision.reason,
            lastDeferredAt: nowIso,
          });
        }
        return decision;
      }

      if (decision.kind === "install") {
        // Recheck policy, installation ownership, window, work, and approvals
        // right before handing off so changes made while awaiting download are honored.
        if (this.#disposed || this.#options.host.isUpdateInFlight()) {
          return { kind: "idle", reason: "update-in-flight" };
        }
        const freshPolicy = await this.#options.policyStore.read().catch(() => undefined);
        if (freshPolicy === undefined || freshPolicy.mode === "manual") {
          return { kind: "idle", reason: "manual" };
        }
        const freshInstallation = await resolveInstallation({
          installRoot: this.#options.host.installRoot,
        });
        const freshState = await this.#options.stateStore.read();
        const freshCounts = this.#options.host.workCounts();
        const freshNowMs = this.#nowMs();
        const freshDecision = evaluateAutoUpdateCycle({
          hostId: this.#options.host.hostId,
          policy: freshPolicy,
          installOwner: freshInstallation.owner,
          nowMs: freshNowMs,
          installedVersion: this.#options.host.currentVersion(),
          installedStoreVersion: await this.#options.host.readInstalledStoreVersion(),
          available: {
            version: decision.version,
            ring: decision.ring,
            storeVersion:
              freshState.availableStoreVersion ??
              currentState.availableStoreVersion ??
              installedStoreVersion,
            downloaded: true,
          },
          ...(freshState.lastCheckAt === undefined
            ? {}
            : { lastCheckAtMs: Date.parse(freshState.lastCheckAt) }),
          ...(freshState.lastFailureAt === undefined
            ? {}
            : { lastFailureAtMs: Date.parse(freshState.lastFailureAt) }),
          consecutiveFailures: freshState.consecutiveFailures,
          quarantinedVersions: freshState.quarantinedVersions,
          workInFlightCount: freshCounts.active,
          pendingApprovalCount: freshCounts.pendingApprovals,
          updateInFlight: this.#options.host.isUpdateInFlight(),
          ...(this.#options.maxJitterMs === undefined
            ? {}
            : { maxJitterMs: this.#options.maxJitterMs }),
        });
        if (
          freshDecision.kind !== "install" ||
          freshDecision.ring !== decision.ring ||
          freshDecision.version !== decision.version ||
          freshPolicy.ring !== decision.ring
        ) {
          return freshDecision.kind === "install"
            ? { kind: "idle", reason: "up-to-date" }
            : freshDecision;
        }
        await this.#options.host.startUnattendedInstall({
          requestId: decodeAggregateId(this.#uuid()),
          expectedCurrentVersion: installedVersion,
          ring: freshDecision.ring,
          version: freshDecision.version,
        });
        return freshDecision;
      }
      return decision;
    } finally {
      this.#running = false;
    }
  }

  /** Helper to wait briefly for an in-flight download when polling outside tests. */
  async waitForDownload<T extends { readonly state: string }>(
    poll: () => T | undefined,
  ): Promise<T | undefined> {
    for (let i = 0; i < DOWNLOAD_MAX_POLLS && !this.#disposed; i += 1) {
      const current = poll();
      if (current === undefined) return undefined;
      if (current.state !== "downloading" && current.state !== "verifying") return current;
      await this.#sleep(DOWNLOAD_POLL_MS);
    }
    return poll();
  }
}

export type { HostUpdatePolicy };
