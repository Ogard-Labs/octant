import { overageAllowsContinuedUse } from "@octant/domain/provider-availability-policy";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ProviderLimitAccount } from "@octant/client-runtime/paired-provider-usage-limits";
import type {
  ProviderInstance,
  ProviderRateLimitWindow,
  ProviderServiceLimits,
  ProviderUsageLimitsEntry,
} from "@octant/contracts";

/**
 * One account's reading in one limit window, or the honest absence of one.
 * `remainingPercent` is absent when the account reported the window without
 * a share left, and the whole reading is `missing` when the account reported
 * nothing for this window: never zero, which would read as spent.
 */
export type PooledSegment =
  | {
      readonly kind: "reading";
      readonly accountKey: string;
      readonly account: string;
      /** Unrounded; a surface rounds it where it shows it. */
      readonly remainingPercent?: number;
      /** The limit stops work; a spent allowance with extra usage on does not. */
      readonly exhausted: boolean;
      readonly resetsAt?: string;
      /** When the provider reported this share; a forecast is measured from it. */
      readonly observedAt: string;
      /**
       * The reading's reset has passed, so it says nothing about what is left
       * now until a fresh reading arrives; never an assumed refill.
       */
      readonly awaitingUpdate: boolean;
      /** The reading is the last one before a refresh failed. */
      readonly stale: boolean;
      readonly disconnected: boolean;
    }
  | {
      readonly kind: "missing";
      readonly accountKey: string;
      readonly account: string;
    };

/** One bar: a limit window across every account of one provider. */
export interface PooledWindow {
  readonly window: string;
  /** Ordered by the soonest reset first; accounts with no reset, then no reading, last. */
  readonly segments: ReadonlyArray<PooledSegment>;
  /** The soonest reset still ahead among the readings, when any account named one. */
  readonly soonestResetAt?: string;
}

export interface PooledProvider {
  readonly driverKind: ProviderInstance["driverKind"];
  readonly accounts: ReadonlyArray<ProviderLimitAccount>;
  readonly windows: ReadonlyArray<PooledWindow>;
}

export interface WindowReading {
  readonly window: string;
  /** Unrounded, so a forecast still sees the last fraction of a percent. */
  readonly remainingPercent?: number;
  readonly exhausted: boolean;
  readonly resetsAt?: string;
  readonly observedAt: string;
}

/** The share left as a reader sees it: never rounded up past what was reported. */
export function shownPercent(remainingPercent: number): number {
  return Math.floor(remainingPercent + 1e-9);
}

/**
 * The share a rate-limit window has left, and whether it stops work. A window
 * the provider flags exhausted while extra usage is still allowed (Vibe's pay
 * as you go, Claude's overage) is a spent allowance, not a stop: it reads as
 * nothing left, whether or not the provider named a share.
 */
export function rateWindowShare(
  window: ProviderRateLimitWindow,
): Pick<WindowReading, "remainingPercent" | "exhausted"> {
  const flagged = window.status === "exhausted";
  const continues = flagged && overageAllowsContinuedUse(window.overage);
  // A spent allowance that overage lets work go on past has nothing included
  // left, whatever share the utilization still shows; it is not a stop.
  const remaining = continues
    ? 0
    : window.utilization === undefined
      ? undefined
      : (1 - window.utilization) * 100;
  return {
    ...(remaining === undefined ? {} : { remainingPercent: remaining }),
    exhausted: flagged && !continues,
  };
}

/** The windows an account's limits name, in the order the account reported them. */
export function windowReadings(limits: ProviderServiceLimits): ReadonlyArray<WindowReading> {
  const buckets = (
    [
      ["requests", limits.requests],
      ["tokens", limits.tokens],
      ["concurrent", limits.concurrency],
    ] as const
  ).flatMap(([window, bucket]): ReadonlyArray<WindowReading> => {
    if (bucket.status === "unavailable") return [];
    return [
      {
        window,
        remainingPercent: (bucket.remaining / bucket.limit) * 100,
        exhausted: bucket.remaining <= 0,
        observedAt: limits.updatedAt,
        ...(bucket.resetsAt === undefined ? {} : { resetsAt: bucket.resetsAt }),
      },
    ];
  });
  const windows = (limits.rateLimitWindows ?? []).map(
    (window): WindowReading => ({
      window: window.window,
      ...rateWindowShare(window),
      observedAt: window.observedAt,
      ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }),
    }),
  );
  return [...windows, ...buckets];
}

/**
 * Driver kinds whose accounts are all accounts of one service, so their
 * windows can share a bar. A compatible endpoint (OpenAI-compatible,
 * Anthropic-compatible, Azure Foundry) names a protocol, not a service: two
 * of them are often different services with their own quotas, and pooling
 * them presented two independent request limits as one window.
 */
const ONE_SERVICE_KINDS: ReadonlySet<string> = new Set([
  "claude",
  "codex",
  "opencode",
  "devin",
  "mistral-vibe",
]);

/**
 * Whether an entry belongs in its provider's pool. An account that can report
 * limits but has not yet (`unsupported` keeps that meaning, `not-ready` waits
 * on an account endpoint) stays in as a No reading segment; dropping it made
 * a provider with one reporting account lose its pooled row.
 */
const poolable = (entry: ProviderUsageLimitsEntry): boolean =>
  entry.status !== "unavailable" || entry.reason === "unsupported" || entry.reason === "not-ready";

const readingOf = (
  entry: ProviderUsageLimitsEntry | undefined,
): { readonly limits: ProviderServiceLimits; readonly stale: boolean } | undefined => {
  if (entry?.status === "available") return { limits: entry.limits, stale: false };
  if (entry?.status === "failed" && entry.staleLimits !== undefined) {
    return { limits: entry.staleLimits, stale: true };
  }
  return undefined;
};

/**
 * Groups this computer's accounts by provider and each provider's limits by
 * window: one bar per window, one segment per account. There is no averaged
 * share across accounts, because Octant does not know each account's plan
 * size; the segments sit side by side, ordered by which refills first. Each
 * account is counted on its own: Octant has no account identity, so two
 * entries for one real account are two segments.
 *
 * A kind that is not one service is left out; the panel pools only a
 * provider with a window to draw and lists the rest on their own rows or in
 * its closing row.
 */
export function poolProviderLimits(input: {
  readonly accounts: ReadonlyArray<ProviderLimitAccount>;
  readonly now: number;
  /** The last refresh request itself failed, so every reading is a kept one. */
  readonly refreshFailed?: boolean;
}): ReadonlyArray<PooledProvider> {
  const groups = new Map<ProviderInstance["driverKind"], ProviderLimitAccount[]>();
  for (const account of input.accounts) {
    const kind = account.driverKind;
    if (!ONE_SERVICE_KINDS.has(kind) || !poolable(account.entry)) continue;
    groups.set(kind, [...(groups.get(kind) ?? []), account]);
  }
  return [...groups.entries()].map(([driverKind, accounts]) => {
    const readings = new Map(accounts.map((account) => [account.key, readingOf(account.entry)]));
    const windowNames: string[] = [];
    for (const reading of readings.values()) {
      for (const window of reading === undefined ? [] : windowReadings(reading.limits)) {
        if (!windowNames.includes(window.window)) windowNames.push(window.window);
      }
    }
    const windows = windowNames.map((window): PooledWindow => {
      const segments = accounts.map((account): PooledSegment => {
        const reading = readings.get(account.key);
        const found = reading === undefined ? undefined : windowReadings(reading.limits);
        const match = found?.find((candidate) => candidate.window === window);
        if (reading === undefined || match === undefined) {
          return {
            kind: "missing",
            accountKey: account.key,
            account: account.displayName,
          };
        }
        // A reset already past says nothing about what is left now.
        const expired = match.resetsAt !== undefined && Date.parse(match.resetsAt) <= input.now;
        // Codex's "limit reached" flag is the account's, not this window's:
        // it marks every window of the snapshot, so the window keeps the
        // share it reported and the segment says the account is spent.
        return {
          kind: "reading",
          accountKey: account.key,
          account: account.displayName,
          ...(match.remainingPercent === undefined || expired
            ? {}
            : { remainingPercent: match.remainingPercent }),
          exhausted: match.exhausted && !expired,
          observedAt: match.observedAt,
          ...(match.resetsAt === undefined || expired ? {} : { resetsAt: match.resetsAt }),
          awaitingUpdate: expired,
          stale:
            reading.stale ||
            account.stale ||
            (String(account.hostId) === String(LOCAL_HOST_ID) && input.refreshFailed === true),
          disconnected: account.stale,
        };
      });
      const ordered = [...segments].sort((a, b) => resetRank(a) - resetRank(b));
      const soonest = ordered.find(
        (
          segment,
        ): segment is Extract<PooledSegment, { kind: "reading" }> & {
          readonly resetsAt: string;
        } => segment.kind === "reading" && !segment.disconnected && segment.resetsAt !== undefined,
      );
      return {
        window,
        segments: ordered,
        ...(soonest === undefined ? {} : { soonestResetAt: soonest.resetsAt }),
      };
    });
    return { driverKind, accounts, windows };
  });
}

function resetRank(segment: PooledSegment): number {
  if (segment.kind === "missing") return Number.MAX_SAFE_INTEGER;
  if (segment.resetsAt === undefined) return Number.MAX_SAFE_INTEGER - 1;
  return Date.parse(segment.resetsAt);
}
