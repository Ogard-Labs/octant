import {
  DEFAULT_KEEP_AWAKE_POLICY,
  decodeDesktopAgentWorkSnapshot,
  type DesktopAgentWorkSnapshot,
  type KeepAwakePolicy,
} from "@octant/contracts";
import {
  formatKeepAwakeSummary,
  KEEP_AWAKE_RELEASE_DELAY_MS,
  KEEP_AWAKE_ROUTINE_LEAD_MS,
  keepAwakeDemand,
  nextKeepAwakeRetryDelayMs,
} from "@octant/domain";
import type { KeepAwakeStatus } from "./keepAwakeStatus";
import { probeLocalHost, type LocalHostProbe } from "./localHostProbe";

export const DESKTOP_AGENT_WORK_ROUTE = "/api/desktop/agent-work";
export const KEEP_AWAKE_POLL_INTERVAL_MS = 5_000;
/** Slower cadence when policy (`never`) or battery state (`on-power` + battery) forbids holding an assertion. */
export const KEEP_AWAKE_INACTIVE_POLL_INTERVAL_MS = 30_000;
export { formatKeepAwakeSummary, KEEP_AWAKE_RELEASE_DELAY_MS, KEEP_AWAKE_ROUTINE_LEAD_MS };
const WORK_POLL_TIMEOUT_MS = 3_000;

export interface KeepAwakePowerSaveBlocker {
  readonly start: (type: "prevent-app-suspension") => number;
  readonly stop: (id: number) => void;
  readonly isStarted: (id: number) => boolean;
}

export interface KeepAwakePowerMonitor {
  readonly isOnBatteryPower?: () => boolean;
  on?(event: "on-ac", listener: () => void): unknown;
  on?(event: "on-battery", listener: () => void): unknown;
  removeListener?(event: "on-ac", listener: () => void): unknown;
  removeListener?(event: "on-battery", listener: () => void): unknown;
  off?(event: "on-ac", listener: () => void): unknown;
  off?(event: "on-battery", listener: () => void): unknown;
}

export interface KeepAwakeControllerOptions {
  readonly powerSaveBlocker: KeepAwakePowerSaveBlocker | undefined;
  readonly powerMonitor: KeepAwakePowerMonitor | undefined;
  readonly readWork: () => Promise<DesktopAgentWorkSnapshot | undefined>;
  readonly onStatusChanged?: (status: KeepAwakeStatus) => void;
  readonly now?: () => number;
  readonly pollIntervalMs?: number;
  readonly inactivePollIntervalMs?: number;
  readonly releaseDelayMs?: number;
  readonly routineLeadMs?: number;
}

function readOnBatteryPower(powerMonitor: KeepAwakePowerMonitor | undefined): boolean {
  if (powerMonitor?.isOnBatteryPower === undefined) return false;
  try {
    return powerMonitor.isOnBatteryPower() === true;
  } catch {
    // Where battery state cannot be read, the computer counts as on power.
    return false;
  }
}

function sameStatus(left: KeepAwakeStatus, right: KeepAwakeStatus): boolean {
  if (left.state !== right.state) return false;
  if (left.state === "active" && right.state === "active") return left.summary === right.summary;
  if (left.state === "idle" && right.state === "idle") return left.reason === right.reason;
  return true;
}

export interface KeepAwakeHostSnapshot {
  readonly state: "stopped" | "starting" | "running" | "attention-required";
  readonly ownership: "desktop-owned" | "managed" | undefined;
  readonly url?: string;
  readonly instanceId?: string;
  readonly activityUnconfirmed?: boolean;
}

/**
 * Reads the server's loopback-only `/api/desktop/agent-work` signal using the
 * desktop bridge secret. Refuses to transmit the bridge secret unless the host
 * is confirmed running and an unauthenticated `/health` probe still matches its
 * expected `instanceId`, so a stale cached port after a managed host exits can
 * never receive `x-octant-desktop-secret`.
 */
export async function readDesktopAgentWork(options: {
  readonly host: KeepAwakeHostSnapshot;
  readonly brokerHeaders: () => Readonly<Record<string, string>>;
  readonly fetch: typeof globalThis.fetch;
  readonly probeHost?: (input: {
    readonly url: string;
    readonly fetch: typeof globalThis.fetch;
  }) => Promise<LocalHostProbe | undefined>;
  readonly onHostLost?: () => void;
  readonly timeoutMs?: number;
}): Promise<DesktopAgentWorkSnapshot | undefined> {
  const { host } = options;
  if (
    host.state === "stopped" ||
    host.state === "starting" ||
    host.activityUnconfirmed === true ||
    host.url === undefined ||
    host.instanceId === undefined
  ) {
    options.onHostLost?.();
    return undefined;
  }
  const probe = await (options.probeHost ?? probeLocalHost)({
    url: host.url,
    fetch: options.fetch,
  });
  if (probe === undefined || probe.instanceId !== host.instanceId) {
    options.onHostLost?.();
    return undefined;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? WORK_POLL_TIMEOUT_MS);
  try {
    const response = await options.fetch(new URL(DESKTOP_AGENT_WORK_ROUTE, probe.url), {
      method: "GET",
      headers: options.brokerHeaders(),
      signal: controller.signal,
    });
    if (!response.ok) return undefined;
    return decodeDesktopAgentWorkSnapshot(await response.json());
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Desktop-owned sleep-prevention controller.
 *
 * Polls the local host's `/api/desktop/agent-work` counts every 5 s and holds
 * an Electron `prevent-app-suspension` assertion (never preventing display
 * sleep) while turns, child runs, coordinator workers, or a routine due within
 * 5 minutes are active, subject to the host's keep-awake policy and AC/battery
 * state. Releases a minute after the last work ends, and releases immediately on
 * battery (under `on-power`), policy `never`, host stop, or desktop quit. A
 * refused assertion is tried again while work continues, after 5 s and then
 * with a doubling wait of at most 10 minutes.
 */
export class KeepAwakeController {
  readonly #powerSaveBlocker: KeepAwakePowerSaveBlocker | undefined;
  readonly #powerMonitor: KeepAwakePowerMonitor | undefined;
  readonly #readWork: () => Promise<DesktopAgentWorkSnapshot | undefined>;
  readonly #onStatusChanged: ((status: KeepAwakeStatus) => void) | undefined;
  readonly #now: () => number;
  readonly #pollIntervalMs: number;
  readonly #inactivePollIntervalMs: number;
  readonly #releaseDelayMs: number;
  readonly #routineLeadMs: number;

  #started = false;
  #disposed = false;
  #onBattery = false;
  #blockerId: number | undefined;
  #pollTimer: ReturnType<typeof setTimeout> | undefined;
  #releaseTimer: ReturnType<typeof setTimeout> | undefined;
  #inFlightPoll: Promise<KeepAwakeStatus> | undefined;
  #queuedPoll: Promise<KeepAwakeStatus> | undefined;
  #lastSnapshot: DesktopAgentWorkSnapshot | undefined;
  #hadActiveWork = false;
  /** When the next try of a refused assertion may run, and the wait that set it. */
  #retryNotBeforeMs = 0;
  #retryDelayMs: number | undefined;
  #status: KeepAwakeStatus = Object.freeze({ state: "idle", reason: "no-work" });

  readonly #handleOnAc = (): void => {
    if (this.#disposed) return;
    this.#onBattery = false;
    this.#reconcile();
    if (this.#started) {
      this.#clearPollTimer();
      this.#scheduleNextPoll();
    }
  };

  readonly #handleOnBattery = (): void => {
    if (this.#disposed) return;
    this.#onBattery = true;
    this.#reconcile();
    if (this.#started) {
      this.#clearPollTimer();
      this.#scheduleNextPoll();
    }
  };

  constructor(options: KeepAwakeControllerOptions) {
    this.#powerSaveBlocker = options.powerSaveBlocker;
    this.#powerMonitor = options.powerMonitor;
    this.#readWork = options.readWork;
    this.#onStatusChanged = options.onStatusChanged;
    this.#now = options.now ?? Date.now;
    this.#pollIntervalMs = options.pollIntervalMs ?? KEEP_AWAKE_POLL_INTERVAL_MS;
    this.#inactivePollIntervalMs =
      options.inactivePollIntervalMs ?? KEEP_AWAKE_INACTIVE_POLL_INTERVAL_MS;
    this.#releaseDelayMs = options.releaseDelayMs ?? KEEP_AWAKE_RELEASE_DELAY_MS;
    this.#routineLeadMs = options.routineLeadMs ?? KEEP_AWAKE_ROUTINE_LEAD_MS;
  }

  status(): KeepAwakeStatus {
    return this.#status;
  }

  start(): void {
    if (this.#disposed || this.#started) return;
    this.#started = true;
    this.#onBattery = readOnBatteryPower(this.#powerMonitor);
    this.#powerMonitor?.on?.("on-ac", this.#handleOnAc);
    this.#powerMonitor?.on?.("on-battery", this.#handleOnBattery);
    void this.#runPoll();
  }

  /**
   * Forces a fresh read of `/api/desktop/agent-work` after any in-flight poll
   * finishes, so a caller that just changed the setting always sees the new
   * state rather than an earlier overlapping poll.
   */
  pollNow(): Promise<KeepAwakeStatus> {
    if (this.#disposed) return Promise.resolve(this.#status);
    if (this.#inFlightPoll !== undefined) {
      if (this.#queuedPoll === undefined) {
        this.#queuedPoll = this.#inFlightPoll
          .catch(() => this.#status)
          .then(() => {
            this.#queuedPoll = undefined;
            return this.#runPoll();
          });
      }
      return this.#queuedPoll;
    }
    return this.#runPoll();
  }

  #runPoll(): Promise<KeepAwakeStatus> {
    if (this.#disposed) return Promise.resolve(this.#status);
    this.#clearPollTimer();
    let poll: Promise<KeepAwakeStatus> | undefined;
    poll = (async () => {
      try {
        let snapshot: DesktopAgentWorkSnapshot | undefined;
        try {
          snapshot = await this.#readWork();
        } catch {
          snapshot = undefined;
        }
        if (this.#disposed) return this.#status;
        this.#applySnapshot(snapshot);
        return this.#status;
      } finally {
        if (this.#inFlightPoll === poll) this.#inFlightPoll = undefined;
        this.#scheduleNextPoll();
      }
    })();
    this.#inFlightPoll = poll;
    return poll;
  }

  /** Releases immediately when the local host stops so no assertion lingers. */
  hostStopped(): void {
    if (this.#disposed) return;
    this.#lastSnapshot = undefined;
    this.#hadActiveWork = false;
    this.#resetRetry();
    this.#cancelReleaseTimer();
    this.#releaseBlocker();
    this.#setStatus({ state: "idle", reason: "no-work" });
  }

  /** Releases any held assertion synchronously and stops all timers and listeners. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#started = false;
    this.#clearPollTimer();
    this.#cancelReleaseTimer();
    this.#detachPowerMonitor();
    this.#releaseBlocker();
    this.#lastSnapshot = undefined;
    this.#hadActiveWork = false;
    this.#resetRetry();
    this.#setStatus({ state: "idle", reason: "no-work" });
  }

  #clearPollTimer(): void {
    if (this.#pollTimer !== undefined) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = undefined;
    }
  }

  #scheduleNextPoll(): void {
    if (this.#disposed || !this.#started || this.#pollTimer !== undefined) return;
    const policy: KeepAwakePolicy | undefined = this.#lastSnapshot?.keepAwake;
    const policyPermits =
      policy === undefined || policy === "always" || (policy === "on-power" && !this.#onBattery);
    const delayMs = policyPermits ? this.#pollIntervalMs : this.#inactivePollIntervalMs;
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = undefined;
      if (this.#inFlightPoll === undefined) void this.#runPoll();
    }, delayMs);
    this.#pollTimer.unref?.();
  }

  #resetRetry(): void {
    this.#retryNotBeforeMs = 0;
    this.#retryDelayMs = undefined;
  }

  #detachPowerMonitor(): void {
    if (this.#powerMonitor === undefined) return;
    if (this.#powerMonitor.removeListener !== undefined) {
      this.#powerMonitor.removeListener("on-ac", this.#handleOnAc);
      this.#powerMonitor.removeListener("on-battery", this.#handleOnBattery);
    } else if (this.#powerMonitor.off !== undefined) {
      this.#powerMonitor.off("on-ac", this.#handleOnAc);
      this.#powerMonitor.off("on-battery", this.#handleOnBattery);
    }
  }

  #applySnapshot(snapshot: DesktopAgentWorkSnapshot | undefined): void {
    this.#lastSnapshot = snapshot;
    this.#reconcile();
  }

  #reconcile(): void {
    if (this.#disposed) return;
    const policy: KeepAwakePolicy = this.#lastSnapshot?.keepAwake ?? DEFAULT_KEEP_AWAKE_POLICY;
    const policyPermits = policy === "always" || (policy === "on-power" && !this.#onBattery);

    const demand = keepAwakeDemand(this.#lastSnapshot, this.#now(), this.#routineLeadMs);
    const { hasWork } = demand;

    if (hasWork && !this.#hadActiveWork) {
      // Work just started; try the platform powerSaveBlocker at once.
      this.#resetRetry();
    }
    this.#hadActiveWork = hasWork;

    if (!policyPermits) {
      this.#cancelReleaseTimer();
      this.#releaseBlocker();
      this.#setStatus({
        state: "idle",
        reason: policy === "never" ? "disabled" : "on-battery",
      });
      return;
    }

    if (hasWork) {
      this.#cancelReleaseTimer();
      if (this.#blockerId !== undefined) {
        this.#setStatus({ state: "active", summary: formatKeepAwakeSummary(demand) });
        return;
      }
      if (this.#now() < this.#retryNotBeforeMs) {
        this.#setStatus({ state: "unavailable" });
        return;
      }
      if (this.#acquireBlocker()) {
        this.#resetRetry();
        this.#setStatus({ state: "active", summary: formatKeepAwakeSummary(demand) });
      } else {
        this.#retryDelayMs = nextKeepAwakeRetryDelayMs(this.#retryDelayMs);
        this.#retryNotBeforeMs = this.#now() + this.#retryDelayMs;
        this.#setStatus({ state: "unavailable" });
      }
      return;
    }

    if (this.#blockerId !== undefined) {
      this.#scheduleReleaseTimer();
      this.#setStatus({
        state: "active",
        summary: formatKeepAwakeSummary({
          totalTurns: 0,
          childRuns: 0,
          coordinatorWorkers: 0,
          routineDueSoon: false,
        }),
      });
      return;
    }

    this.#setStatus({ state: "idle", reason: "no-work" });
  }

  #acquireBlocker(): boolean {
    if (this.#powerSaveBlocker === undefined) return false;
    let id: number | undefined;
    try {
      id = this.#powerSaveBlocker.start("prevent-app-suspension");
      if (this.#powerSaveBlocker.isStarted(id)) {
        this.#blockerId = id;
        return true;
      }
      this.#stopBlockerId(id);
      return false;
    } catch {
      if (id !== undefined) {
        this.#stopBlockerId(id);
      }
      return false;
    }
  }

  #stopBlockerId(id: number): void {
    if (this.#powerSaveBlocker === undefined) return;
    try {
      this.#powerSaveBlocker.stop(id);
    } catch {
      // Best-effort release; never throw during cleanup, battery switch, or quit.
    }
  }

  #releaseBlocker(): void {
    const id = this.#blockerId;
    this.#blockerId = undefined;
    if (id === undefined) return;
    this.#stopBlockerId(id);
  }

  #scheduleReleaseTimer(): void {
    if (this.#releaseTimer !== undefined) return;
    this.#releaseTimer = setTimeout(() => {
      this.#releaseTimer = undefined;
      if (this.#disposed) return;
      if (this.#hadActiveWork) return;
      this.#releaseBlocker();
      const policy: KeepAwakePolicy = this.#lastSnapshot?.keepAwake ?? DEFAULT_KEEP_AWAKE_POLICY;
      const reason =
        policy === "never"
          ? "disabled"
          : policy === "on-power" && this.#onBattery
            ? "on-battery"
            : "no-work";
      this.#setStatus({ state: "idle", reason });
    }, this.#releaseDelayMs);
    this.#releaseTimer.unref?.();
  }

  #cancelReleaseTimer(): void {
    if (this.#releaseTimer === undefined) return;
    clearTimeout(this.#releaseTimer);
    this.#releaseTimer = undefined;
  }

  #setStatus(next: KeepAwakeStatus): void {
    const frozen = Object.freeze(next);
    if (sameStatus(this.#status, frozen)) return;
    this.#status = frozen;
    this.#onStatusChanged?.(frozen);
  }
}
