import { cacheBackoffHolds, extendCacheBackoff, type CacheBackoff } from "./cacheBackoffPolicy";

/**
 * Pacing for the host's background fetch of each active checkout Project's
 * repository, and the rule for when a Project's own folder may be pulled
 * after it. On by default (maintainer decision, 2026-12-07): the fetch writes
 * remote-tracking refs only, so it changes no branch the person works on.
 * The bounds here (two fetches at once, the five-minute limit, the backoff)
 * are resource bounds on a background job the host starts by itself, not
 * refusals: they limit no action of the person, whose own Pull is not paced
 * by them. Nothing here is journaled.
 */

/** The interval when the person never chose one, as the reference product uses. */
export const BACKGROUND_FETCH_DEFAULT_SECONDS = 30;

/** One fetch stops after this long (maintainer decision, 2026-12-07). */
export const BACKGROUND_FETCH_TIME_LIMIT_MS = 5 * 60 * 1000;

/** Fetches that may run at once across every repository on this host. */
export const MAX_CONCURRENT_BACKGROUND_FETCHES = 2;

/** Why background fetch is not keeping a repository's remote-tracking refs current. */
export type BackgroundFetchStopReason =
  | "off"
  | "no-remote-branch"
  | "auth-failed"
  | "timeout"
  | "backoff";

export interface BackgroundFetchState {
  /** Epoch milliseconds of the last fetch that started, failed or not. */
  readonly lastStartedAtMs?: number;
  readonly backoff?: CacheBackoff;
  /** The last failure's reason, kept while its backoff holds. */
  readonly failure?: Exclude<BackgroundFetchStopReason, "off" | "backoff">;
}

export type BackgroundFetchDecision =
  | { readonly kind: "fetch" }
  | { readonly kind: "wait"; readonly untilMs: number }
  | { readonly kind: "off" };

/** The interval in milliseconds, or undefined when the person turned background fetch off. */
export function backgroundFetchIntervalMs(seconds: number | undefined): number | undefined {
  const chosen = seconds ?? BACKGROUND_FETCH_DEFAULT_SECONDS;
  return chosen <= 0 ? undefined : chosen * 1000;
}

export function decideBackgroundFetch(input: {
  readonly intervalSeconds: number | undefined;
  readonly state: BackgroundFetchState;
  readonly nowMs: number;
}): BackgroundFetchDecision {
  const intervalMs = backgroundFetchIntervalMs(input.intervalSeconds);
  if (intervalMs === undefined) return { kind: "off" };
  const backoff = input.state.backoff;
  if (backoff !== undefined && cacheBackoffHolds(backoff, input.nowMs)) {
    return { kind: "wait", untilMs: backoff.retryAt };
  }
  const last = input.state.lastStartedAtMs;
  if (last !== undefined && input.nowMs < last + intervalMs) {
    return { kind: "wait", untilMs: last + intervalMs };
  }
  return { kind: "fetch" };
}

export function settleBackgroundFetch(
  state: BackgroundFetchState,
  outcome:
    | { readonly status: "fetched" }
    | {
        readonly status: "failed";
        readonly reason: Exclude<BackgroundFetchStopReason, "off" | "backoff"> | "failed";
      },
  startedAtMs: number,
  nowMs: number,
): BackgroundFetchState {
  if (outcome.status === "fetched") return { lastStartedAtMs: startedAtMs };
  return {
    lastStartedAtMs: startedAtMs,
    backoff: extendCacheBackoff(state.backoff, nowMs),
    ...(outcome.reason === "failed" ? {} : { failure: outcome.reason }),
  };
}

/** What Environment says about a repository's background fetch, or undefined while it runs as set. */
export function backgroundFetchStopReason(input: {
  readonly intervalSeconds: number | undefined;
  readonly state: BackgroundFetchState | undefined;
  readonly nowMs: number;
}): BackgroundFetchStopReason | undefined {
  if (backgroundFetchIntervalMs(input.intervalSeconds) === undefined) return "off";
  const state = input.state;
  if (state?.backoff === undefined || !cacheBackoffHolds(state.backoff, input.nowMs)) {
    return undefined;
  }
  return state.failure ?? "backoff";
}

export type AutoPullDecision =
  | { readonly decision: "pull" }
  | {
      readonly decision: "leave";
      readonly reason:
        | "off"
        | "not-default-branch"
        | "other-remote"
        | "changes"
        | "commits-to-push"
        | "up-to-date"
        | "unknown";
    };

/**
 * Whether a Project's own folder is pulled after a background fetch
 * (maintainer decision, 2026-12-07). Off unless the person turned it on. Only
 * a clean folder on the repository's default branch, with nothing to push and
 * something to take, is fast-forwarded, and only from the remote its branch
 * tracks: a fetch of another remote (a fork's `upstream`) never moves it.
 * Anything the host could not read leaves the folder as it is.
 */
export function decideAutoPull(input: {
  readonly enabled: boolean;
  /** The remote just fetched. */
  readonly remote: string;
  /** The remote the folder's branch tracks, when it tracks one. */
  readonly upstreamRemote: string | undefined;
  readonly branch: string | undefined;
  readonly defaultBranch: string | undefined;
  readonly clean: boolean | undefined;
  readonly commitsAhead: number | undefined;
  readonly commitsBehind: number | undefined;
}): AutoPullDecision {
  if (!input.enabled) return { decision: "leave", reason: "off" };
  if (
    input.branch === undefined ||
    input.defaultBranch === undefined ||
    input.clean === undefined ||
    input.commitsAhead === undefined ||
    input.commitsBehind === undefined
  ) {
    return { decision: "leave", reason: "unknown" };
  }
  if (input.branch !== input.defaultBranch) {
    return { decision: "leave", reason: "not-default-branch" };
  }
  if (input.upstreamRemote !== input.remote) return { decision: "leave", reason: "other-remote" };
  if (!input.clean) return { decision: "leave", reason: "changes" };
  if (input.commitsAhead > 0) return { decision: "leave", reason: "commits-to-push" };
  if (input.commitsBehind === 0) return { decision: "leave", reason: "up-to-date" };
  return { decision: "pull" };
}
