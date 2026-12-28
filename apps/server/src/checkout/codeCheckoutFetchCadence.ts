import type { ProjectId } from "@octant/contracts";
import {
  BACKGROUND_FETCH_TIME_LIMIT_MS,
  backgroundFetchIntervalMs,
  backgroundFetchStopReason,
  decideAutoPull,
  decideBackgroundFetch,
  MAX_CONCURRENT_BACKGROUND_FETCHES,
  settleBackgroundFetch,
  type BackgroundFetchState,
  type BackgroundFetchStopReason,
} from "@octant/domain/code-checkout-fetch-policy";
import type { RemoteFetchResult, RemoteGit } from "./gitMutationPort";

/** One remote of one active checkout Project's repository that the host keeps fetched. */
export interface CheckoutFetchTarget {
  readonly projectId: ProjectId;
  /** The Project's own folder, where the fetch and any auto-pull run. */
  readonly checkoutRoot: string;
  /** The key the person's own Pull of that folder queues under. */
  readonly checkoutId: string;
  readonly remote: string;
  readonly git: RemoteGit;
  /** The person turned on auto-pull for this Project, or for every Project. */
  readonly autoPull: boolean;
}

/** Check access and resolve the pull queue only for a remote with a fetch slot. */
type CheckoutFetchCandidate = Pick<CheckoutFetchTarget, "projectId" | "checkoutRoot" | "remote"> & {
  readonly prepare: () => Pick<CheckoutFetchTarget, "git" | "autoPull" | "checkoutId">;
};

/** What the Project's own folder showed just after a fetch, for the auto-pull rule. */
export interface CheckoutFetchFolder {
  readonly branch: string | undefined;
  /** The remote the branch tracks, when it tracks one. */
  readonly upstreamRemote: string | undefined;
  readonly defaultBranch: string | undefined;
  readonly clean: boolean | undefined;
  readonly commitsAhead: number | undefined;
  readonly commitsBehind: number | undefined;
  readonly stateToken: string;
  readonly headOid: string;
}

export interface CodeCheckoutFetchCadenceOptions {
  readonly targets: () => ReadonlyArray<CheckoutFetchCandidate>;
  /** The person's interval in seconds; undefined is the default, 0 is off. */
  readonly intervalSeconds: () => number | undefined;
  readonly fetch: (
    target: CheckoutFetchTarget & { readonly timeoutMs: number },
    signal: AbortSignal,
  ) => Promise<RemoteFetchResult>;
  readonly readFolder: (
    target: CheckoutFetchTarget,
    signal: AbortSignal,
  ) => Promise<CheckoutFetchFolder | undefined>;
  readonly pull: (
    target: CheckoutFetchTarget & { readonly timeoutMs: number },
    folder: CheckoutFetchFolder,
    signal: AbortSignal,
  ) => Promise<{
    readonly status: "applied" | "rejected" | "failed" | "unavailable" | "turn-running" | "busy";
  }>;
  /** Host log for a failed auto-pull; nothing about it is journaled. */
  readonly log?: (message: string) => void;
  readonly clock?: () => number;
  readonly wakeMs?: number;
}

const DEFAULT_WAKE_MS = 5_000;

/**
 * Keeps each active checkout Project's remote-tracking refs current, so
 * Environment can say how far a checkout is behind without a network read of
 * its own. At most two fetches run at once across the host, each stopped
 * after five minutes; a failing repository backs off instead of retrying hot.
 * After a fetch, a Project whose person turned auto-pull on has its own
 * folder fast-forwarded when the domain rule allows it.
 */
export class CodeCheckoutFetchCadence {
  readonly #options: CodeCheckoutFetchCadenceOptions;
  readonly #clock: () => number;
  readonly #wakeMs: number;
  readonly #states = new Map<string, BackgroundFetchState>();
  readonly #projectOf = new Map<string, string>();
  readonly #inFlight = new Map<string, Promise<void>>();
  readonly #abort = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(options: CodeCheckoutFetchCadenceOptions) {
    this.#options = options;
    this.#clock = options.clock ?? (() => Date.now());
    this.#wakeMs = Math.max(options.wakeMs ?? DEFAULT_WAKE_MS, 1);
  }

  start(): void {
    if (this.#stopped || this.#timer !== undefined) return;
    this.#schedule();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#abort.abort();
  }

  /** Resolves when every fetch this cadence started has settled. */
  async settled(): Promise<void> {
    while (this.#inFlight.size > 0) await Promise.allSettled(this.#inFlight.values());
  }

  /**
   * Why background fetch is not keeping this Project's refs current: off
   * when the person turned it off, otherwise the reason of a remote that is
   * backing off. Undefined while it runs as set.
   */
  stopReason(projectId: ProjectId): BackgroundFetchStopReason | undefined {
    const intervalSeconds = this.#options.intervalSeconds();
    const nowMs = this.#clock();
    if (backgroundFetchStopReason({ intervalSeconds, state: undefined, nowMs }) === "off")
      return "off";
    for (const [key, state] of this.#states) {
      if (this.#projectOf.get(key) !== String(projectId)) continue;
      const reason = backgroundFetchStopReason({ intervalSeconds, state, nowMs });
      if (reason !== undefined) return reason;
    }
    return undefined;
  }

  /**
   * Start every fetch that is due, most overdue first, up to the host's limit
   * of fetches at once. While every slot is busy, or fetch is off, it reads
   * nothing: the target list walks every Project and thread.
   */
  async pass(): Promise<void> {
    if (this.#stopped) return;
    if (this.#inFlight.size >= MAX_CONCURRENT_BACKGROUND_FETCHES) return;
    const intervalSeconds = this.#options.intervalSeconds();
    if (backgroundFetchIntervalMs(intervalSeconds) === undefined) return;
    let targets: ReadonlyArray<CheckoutFetchCandidate>;
    try {
      targets = this.#options.targets();
    } catch {
      return;
    }
    const nowMs = this.#clock();
    const seen = new Set<string>();
    const due: Array<{ readonly key: string; readonly target: CheckoutFetchCandidate }> = [];
    for (const target of targets) {
      const key = `${target.checkoutRoot}\0${target.remote}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.#projectOf.set(key, String(target.projectId));
      if (this.#inFlight.has(key)) continue;
      const decision = decideBackgroundFetch({
        intervalSeconds,
        state: this.#states.get(key) ?? {},
        nowMs,
      });
      if (decision.kind === "fetch") due.push({ key, target });
    }
    // Most overdue first, so slow repositories that hold both slots cannot
    // keep the others from ever being fetched.
    const lastStarted = (key: string) =>
      this.#states.get(key)?.lastStartedAtMs ?? Number.NEGATIVE_INFINITY;
    due.sort((a, b) => lastStarted(a.key) - lastStarted(b.key));
    for (const { key, target } of due) {
      if (this.#inFlight.size >= MAX_CONCURRENT_BACKGROUND_FETCHES) break;
      const { prepare, ...remote } = target;
      let ready: CheckoutFetchTarget;
      try {
        ready = { ...remote, ...prepare() };
      } catch {
        // Without the current Strict decision this remote must wait.
        continue;
      }
      const running = this.#fetch(key, ready).finally(() => this.#inFlight.delete(key));
      this.#inFlight.set(key, running);
    }
    // Include remotes that disappeared before their first fetch could start.
    for (const key of this.#projectOf.keys()) {
      if (!seen.has(key) && !this.#inFlight.has(key)) {
        this.#states.delete(key);
        this.#projectOf.delete(key);
      }
    }
  }

  async #fetch(key: string, target: CheckoutFetchTarget): Promise<void> {
    const startedAtMs = this.#clock();
    const signal = this.#abort.signal;
    let outcome: RemoteFetchResult;
    try {
      outcome = await this.#options.fetch(
        { ...target, timeoutMs: BACKGROUND_FETCH_TIME_LIMIT_MS },
        signal,
      );
    } catch {
      outcome = { status: "failed", reason: "failed" };
    }
    if (this.#stopped) return;
    this.#states.set(
      key,
      settleBackgroundFetch(this.#states.get(key) ?? {}, outcome, startedAtMs, this.#clock()),
    );
    if (outcome.status === "fetched" && target.autoPull) await this.#autoPull(target, signal);
  }

  async #autoPull(target: CheckoutFetchTarget, signal: AbortSignal): Promise<void> {
    try {
      const folder = await this.#options.readFolder(target, signal);
      const decision = decideAutoPull({
        enabled: target.autoPull,
        remote: target.remote,
        upstreamRemote: folder?.upstreamRemote,
        branch: folder?.branch,
        defaultBranch: folder?.defaultBranch,
        clean: folder?.clean,
        commitsAhead: folder?.commitsAhead,
        commitsBehind: folder?.commitsBehind,
      });
      if (decision.decision !== "pull" || folder === undefined || this.#stopped) return;
      const pulled = await this.#options.pull(
        { ...target, timeoutMs: BACKGROUND_FETCH_TIME_LIMIT_MS },
        folder,
        signal,
      );
      if (pulled.status !== "applied")
        this.#options.log?.(`Auto-pull left ${target.checkoutRoot} as it was (${pulled.status}).`);
    } catch {
      this.#options.log?.(`Auto-pull left ${target.checkoutRoot} as it was (failed).`);
    }
  }

  #schedule(): void {
    if (this.#stopped) return;
    const timer = setTimeout(() => {
      void this.pass()
        .catch(() => {
          // pass() only throws on a broken invariant; the loop must survive it.
        })
        .finally(() => {
          this.#timer = undefined;
          this.#schedule();
        });
    }, this.#wakeMs);
    timer.unref?.();
    this.#timer = timer;
  }
}
