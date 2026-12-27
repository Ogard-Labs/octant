import type {
  GithubAuthenticationSnapshot,
  GithubCapability,
  GithubCapabilityKind,
  GithubCatalogueFreshness,
  GithubCatalogueReadRequest,
  GithubCatalogueReadResponse,
  GithubCatalogueStaleReason,
  GithubProfileRef,
  GithubRecentRepositoryCommand,
  GithubRepositoryRow,
} from "@octant/contracts";
import { decodeGithubCatalogueReadResponse, decodeUtcTimestamp } from "@octant/contracts";
import { decideGithubCatalogueRead } from "@octant/domain";
import {
  cacheBackoffHolds,
  extendCacheBackoff,
  type CacheBackoff,
} from "@octant/domain/cache-backoff-policy";
import type { ResolvedGithubProfileTarget } from "./ghProfileEnvironment";
import type { GithubProfileResolution } from "./githubCapabilityService";
import type {
  GhAssignedWorkObservationItem,
  GhCatalogueFailure,
  GhCataloguePageObservation,
  GhCatalogueResult,
  GhIssueDetailObservation,
  GhIssueObservationRow,
  GhProjectObservationRow,
  GhPullRequestObservationRow,
  GhRepositoryObservationRow,
  GhSearchObservationRow,
} from "./ghRepositoryCataloguePort";

const DEFAULT_CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 64;
const MAX_KNOWN_ROWS = 500;
const MAX_RECENTS = 20;
const DEFAULT_ISSUE_STATE = "open" as const;

interface CataloguePort {
  listRepositories(
    request: {
      readonly pageSize: number;
      readonly cursor?: string;
      readonly search?: string;
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhCataloguePageObservation<GhRepositoryObservationRow>>>;
  readRepository(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhRepositoryObservationRow>>;
  listIssues(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly pageSize: number;
      readonly cursor?: string;
      readonly state: "open" | "closed" | "all";
      readonly search?: string;
      readonly assignee?: "none";
      readonly closedReason?: "completed" | "not-planned";
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhCataloguePageObservation<GhIssueObservationRow>>>;
  readIssue(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly includePullRequest?: boolean;
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhIssueDetailObservation>>;
  searchIssuesAndPullRequests(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly query?: string;
      readonly pageSize: number;
      readonly cursor?: string;
      readonly state: "open" | "closed" | "all";
      readonly match?: "title";
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhCataloguePageObservation<GhSearchObservationRow>>>;
  readItem(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly number: number;
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhSearchObservationRow>>;
  listPullRequests(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly pageSize: number;
      readonly cursor?: string;
      readonly state: "open" | "closed" | "all";
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhCataloguePageObservation<GhPullRequestObservationRow>>>;
  listProjects(
    request: {
      readonly owner: string;
      readonly name: string;
      readonly pageSize: number;
      readonly cursor?: string;
      readonly profile?: ResolvedGithubProfileTarget;
    },
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<GhCataloguePageObservation<GhProjectObservationRow>>>;
  listAssignedWork(
    signal: AbortSignal,
  ): Promise<GhCatalogueResult<readonly GhAssignedWorkObservationItem[]>>;
}

/**
 * Server-side options for one read. `host` is the GitHub host of the
 * repository being read, which the server takes from the repository's Project
 * and never from the request: an Enterprise repository is read on its own
 * host through that host's active `gh` profile.
 */
export interface GithubCatalogueReadOptions {
  readonly projectProfile?: GithubProfileRef;
  readonly host?: string | undefined;
}

type ProfileResolver = (
  ref: GithubProfileRef,
  signal: AbortSignal,
) => Promise<GithubProfileResolution>;

interface CacheEntry {
  readonly response: GithubCatalogueReadResponse;
  readonly fetchedAt: number;
}

/** Typed port for recording GitHub catalogue cache statistics and failure pacing. */
export interface GithubCatalogueCacheStatsPort {
  recordHit(cache: "github-catalogue"): void;
  recordMiss(cache: "github-catalogue"): void;
  recordRefreshSucceeded(cache: "github-catalogue"): void;
  recordRefreshFailed(cache: "github-catalogue"): void;
  clearBackoff(cache: "github-catalogue"): void;
  holdsUnattendedRefresh(cache: "github-catalogue"): boolean;
}

function createLocalCatalogueBackoffPort(now: () => number): GithubCatalogueCacheStatsPort {
  let backoff: CacheBackoff | undefined;
  return {
    recordHit: () => undefined,
    recordMiss: () => undefined,
    recordRefreshSucceeded: () => {
      backoff = undefined;
    },
    recordRefreshFailed: () => {
      backoff = extendCacheBackoff(backoff, now());
    },
    clearBackoff: () => {
      backoff = undefined;
    },
    holdsUnattendedRefresh: () => cacheBackoffHolds(backoff, now()),
  };
}

/**
 * Server-owned catalogue reads: per-operation capability gating, bounded
 * host-local caching with honest freshness labels, and the recents list.
 * Stale pages stay viewable but carry an explicit stale label so nothing
 * downstream can treat them as authorization.
 */
export class GithubCatalogueService {
  readonly #port: CataloguePort;
  readonly #snapshot: (signal: AbortSignal) => Promise<GithubAuthenticationSnapshot>;
  readonly #resolveProfile: ProfileResolver | undefined;
  readonly #resolveProjectProfile: ProfileResolver | undefined;
  readonly #hostProfile:
    | ((host: string, signal: AbortSignal) => Promise<ResolvedGithubProfileTarget | undefined>)
    | undefined;
  readonly #now: () => number;
  readonly #cacheTtlMs: number;
  readonly #isEffective: (() => boolean) | undefined;
  readonly #cache = new Map<string, CacheEntry>();
  readonly #knownRows = new Map<string, GithubRepositoryRow>();
  readonly #cacheStats: GithubCatalogueCacheStatsPort;
  #recents: GithubRepositoryRow[] = [];
  readonly #profileRecents = new Map<string, GithubRepositoryRow[]>();
  #cachedAccountKey: string | undefined;
  readonly #heldFailures = new Map<string, "rate-limited" | "unavailable">();
  readonly #hostBackoffs = new Map<string, CacheBackoff>();

  constructor(options: {
    readonly port: CataloguePort;
    readonly snapshot: (signal: AbortSignal) => Promise<GithubAuthenticationSnapshot>;
    readonly resolveProfile?: ProfileResolver;
    /** Pinned Project reads can use a stored keyring login even alongside an ambient token. */
    readonly resolveProjectProfile?: ProfileResolver;
    /** The active signed-in profile on a GitHub host other than github.com. */
    readonly hostProfile?: (
      host: string,
      signal: AbortSignal,
    ) => Promise<ResolvedGithubProfileTarget | undefined>;
    readonly now?: () => number;
    readonly cacheTtlMs?: number;
    readonly cacheStats?: GithubCatalogueCacheStatsPort;
    /** Whether the bundled GitHub plugin is switched on; absent means on. */
    readonly isEffective?: () => boolean;
  }) {
    this.#port = options.port;
    this.#snapshot = options.snapshot;
    this.#resolveProfile = options.resolveProfile;
    this.#resolveProjectProfile = options.resolveProjectProfile ?? options.resolveProfile;
    this.#hostProfile = options.hostProfile;
    this.#now = options.now ?? Date.now;
    this.#cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.#isEffective = options.isEffective;
    // Pacing is part of how this service treats a failing GitHub, so it keeps
    // local domain backoff when the host did not inject a shared stats port.
    this.#cacheStats = options.cacheStats ?? createLocalCatalogueBackoffPort(this.#now);
  }

  #isDisabled(): boolean {
    return this.#isEffective?.() === false;
  }

  #disabledResponse(capability: GithubCapabilityKind): GithubCatalogueReadResponse {
    return { kind: "unavailable", capability, reason: "unavailable" };
  }

  async read(
    request: GithubCatalogueReadRequest,
    signal: AbortSignal,
    options: GithubCatalogueReadOptions = {},
  ): Promise<GithubCatalogueReadResponse> {
    const requestCapability: GithubCapabilityKind =
      request.kind === "recent-repositories" ? "repository-catalogue" : capabilityFor(request.kind);
    if (this.#isDisabled()) return this.#disabledResponse(requestCapability);
    if (request.kind === "recent-repositories") {
      if (request.profile !== undefined) {
        const key = profileKey(request.profile);
        if (this.#resolveProfile === undefined) {
          this.#profileRecents.delete(key);
          return {
            kind: "unavailable",
            capability: "repository-catalogue",
            reason: "unavailable",
          };
        }
        const resolution = await this.#resolveProfile(request.profile, signal);
        if (this.#isDisabled()) return this.#disabledResponse("repository-catalogue");
        if (resolution.status === "refused") {
          this.#profileRecents.delete(key);
          return {
            kind: "unavailable",
            capability: "repository-catalogue",
            reason:
              resolution.reason === "non-https-git-protocol" ? "unavailable" : resolution.reason,
          };
        }
        return this.#decodeOrUnavailable(
          { kind: "recent-repositories", rows: this.#profileRecents.get(key) ?? [] },
          "repository-catalogue",
        );
      }
      await this.#observeSnapshot(signal);
      if (this.#isDisabled()) return this.#disabledResponse("repository-catalogue");
      return this.#decodeOrUnavailable(
        { kind: "recent-repositories", rows: this.#recents },
        "repository-catalogue",
      );
    }
    const capability = capabilityFor(request.kind);
    let resolvedProfile: ResolvedGithubProfileTarget | undefined;
    if (
      (request.kind === "repositories" || request.kind === "repository") &&
      request.profile !== undefined
    ) {
      if (this.#resolveProfile === undefined) {
        return { kind: "unavailable", capability, reason: "unavailable" };
      }
      const resolution = await this.#resolveProfile(request.profile, signal);
      if (this.#isDisabled()) return this.#disabledResponse(capability);
      if (resolution.status === "refused") {
        this.#profileRecents.delete(profileKey(request.profile));
        return {
          kind: "unavailable",
          capability,
          reason:
            resolution.reason === "non-https-git-protocol" ? "unavailable" : resolution.reason,
          ...(resolution.reason === "non-https-git-protocol"
            ? {
                remediation:
                  "Configure this gh profile for HTTPS git protocol to browse and clone repositories.",
              }
            : {}),
        };
      }
      resolvedProfile = resolution.target;
    } else if (options.projectProfile && readsRepositoryOnItsHost(request.kind)) {
      const resolution = await this.#resolveProjectProfile?.(options.projectProfile, signal);
      if (this.#isDisabled()) return this.#disabledResponse(capability);
      if (resolution?.status === "refused" && resolution.reason === "unavailable")
        return { kind: "unavailable", capability, reason: "unavailable" };
      if (resolution?.status !== "ready" || resolution.target.host !== options.host) {
        return { kind: "unavailable", capability, reason: "unauthorized" };
      }
      // A Project pin must remain selected even if the CLI default changes mid-read.
      resolvedProfile = { ...resolution.target, active: false };
    } else if (
      readsRepositoryOnItsHost(request.kind) &&
      options.host !== undefined &&
      options.host.toLowerCase() !== "github.com"
    ) {
      // github.com's sign-in says nothing about an Enterprise host, so the
      // read goes to that host's own active profile or does not run at all.
      const host = options.host.toLowerCase();
      const profile = await this.#hostProfile?.(host, signal);
      if (this.#isDisabled()) return this.#disabledResponse(capability);
      if (profile === undefined) {
        return {
          kind: "unavailable",
          capability,
          reason: "unauthorized",
          remediation: `gh auth login --hostname ${host}`,
        };
      }
      resolvedProfile = profile;
    } else {
      const snapshot = await this.#observeSnapshot(signal);
      if (this.#isDisabled()) return this.#disabledResponse(capability);
      const gate = decideGithubCatalogueRead({ capability, snapshot });
      if (gate.decision === "deny") {
        return {
          kind: "unavailable",
          capability,
          reason: gate.reason,
          ...(gate.remediation === undefined ? {} : { remediation: gate.remediation }),
        };
      }
    }
    const profileHost = resolvedProfile?.host.toLowerCase();
    const isPrimaryHost =
      profileHost === undefined || (profileHost === "github.com" && !options.projectProfile);
    // github.com's answers are dropped when its account changes (see
    // #observeSnapshot). Another host's read never passes through that check,
    // so its answers and its rate-limit hold are kept per login: after
    // `gh auth switch` on that host, the new login must not see the old one's.
    const profileLogin = resolvedProfile?.login.toLowerCase();
    const hostKey = isPrimaryHost
      ? "github-catalogue"
      : `github-catalogue:${profileHost}:${profileLogin}`;
    const cacheKey = JSON.stringify({
      ...request,
      refresh: undefined,
      ...(isPrimaryHost ? {} : { host: profileHost, login: profileLogin }),
    });
    const refresh = request.kind === "repositories" && request.refresh === true;
    if (!refresh) {
      const cached = this.#cache.get(cacheKey);
      if (cached !== undefined && this.#now() - cached.fetchedAt < this.#cacheTtlMs) {
        this.#cacheStats.recordHit("github-catalogue");
        return cached.response;
      }
      // A GitHub host that just failed will usually fail again, and retrying on
      // every expired entry turns one outage into a request per read — which
      // for a rate-limited account is what keeps it limited. Primary and
      // Enterprise hosts pace independently so an off-VPN Enterprise outage
      // never blocks github.com reads. A refresh the user asked for is never
      // held back.
      const held = isPrimaryHost
        ? this.#cacheStats.holdsUnattendedRefresh("github-catalogue")
        : cacheBackoffHolds(this.#hostBackoffs.get(hostKey), this.#now());
      if (held) {
        const heldReason = this.#heldFailures.get(hostKey) ?? "unavailable";
        if (cached !== undefined) {
          this.#cacheStats.recordHit("github-catalogue");
          return this.#decodeOrUnavailable(
            markStale(
              cached.response,
              heldReason === "rate-limited" ? "rate-limited" : "disconnected",
            ),
            capability,
          );
        }
        this.#cacheStats.recordMiss("github-catalogue");
        return { kind: "unavailable", capability, reason: heldReason };
      }
    }
    this.#cacheStats.recordMiss("github-catalogue");
    const result = await this.#fetch(request, signal, resolvedProfile);
    if (this.#isDisabled()) return this.#disabledResponse(capability);
    if (result.kind === "ok") {
      this.#heldFailures.delete(hostKey);
      if (isPrimaryHost) {
        this.#cacheStats.recordRefreshSucceeded("github-catalogue");
      } else {
        this.#hostBackoffs.delete(hostKey);
      }
      const response = this.#decodeOrUnavailable(result.value, capability);
      if (response.kind !== "unavailable") this.#storeCache(cacheKey, response);
      return response;
    }
    // A read its caller abandoned says nothing about GitHub, so it neither
    // paces later reads nor stands in for them with an older page.
    if (signal.aborted) return { kind: "unavailable", capability, reason: "unavailable" };
    // Only transient rate-limit and connectivity failures may fall back to a
    // bounded stale view. Authorization losses drop straight to unavailable so
    // revoked access never keeps private data actionable.
    if (result.kind === "rate-limited" || result.kind === "unavailable") {
      this.#heldFailures.set(hostKey, result.kind);
      if (isPrimaryHost) {
        this.#cacheStats.recordRefreshFailed("github-catalogue");
      } else {
        this.#hostBackoffs.set(
          hostKey,
          extendCacheBackoff(this.#hostBackoffs.get(hostKey), this.#now()),
        );
      }
      const cached = this.#cache.get(cacheKey);
      if (cached !== undefined) {
        const staleReason: GithubCatalogueStaleReason = refresh
          ? "refresh-failed"
          : result.kind === "rate-limited"
            ? "rate-limited"
            : "disconnected";
        return this.#decodeOrUnavailable(markStale(cached.response, staleReason), capability);
      }
    }
    return {
      kind: "unavailable",
      capability,
      reason: result.kind === "unavailable" ? "unavailable" : result.kind,
      ...(result.remediation === undefined ? {} : { remediation: result.remediation }),
      ...(result.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: result.retryAfterSeconds }),
    };
  }

  /** Recents accept only repositories this server itself observed. */
  async recordRecentRepository(
    command: GithubRecentRepositoryCommand,
    signal: AbortSignal,
  ): Promise<GithubCatalogueReadResponse> {
    if (this.#isDisabled()) return this.#disabledResponse("repository-catalogue");
    if (command.profile !== undefined) {
      const key = profileKey(command.profile);
      if (this.#resolveProfile === undefined) {
        this.#profileRecents.delete(key);
        return {
          kind: "unavailable",
          capability: "repository-catalogue",
          reason: "unavailable",
        };
      }
      const resolution = await this.#resolveProfile(command.profile, signal);
      if (this.#isDisabled()) return this.#disabledResponse("repository-catalogue");
      if (resolution.status === "refused") {
        this.#profileRecents.delete(key);
        return {
          kind: "unavailable",
          capability: "repository-catalogue",
          reason:
            resolution.reason === "non-https-git-protocol" ? "unavailable" : resolution.reason,
        };
      }
      const row = this.#knownRows.get(`${key}|${command.nodeId}`);
      if (row === undefined) {
        return {
          kind: "unavailable",
          capability: "repository-catalogue",
          reason: "unavailable",
          remediation: "unknown-repository-selection",
        };
      }
      const next = [
        row,
        ...(this.#profileRecents.get(key) ?? []).filter(
          (candidate) => candidate.nodeId !== row.nodeId,
        ),
      ].slice(0, MAX_RECENTS);
      this.#profileRecents.set(key, next);
      return this.#decodeOrUnavailable(
        { kind: "recent-repositories", rows: next },
        "repository-catalogue",
      );
    }
    await this.#observeSnapshot(signal);
    if (this.#isDisabled()) return this.#disabledResponse("repository-catalogue");
    const row = this.#knownRows.get(command.nodeId);
    if (row === undefined) {
      return {
        kind: "unavailable",
        capability: "repository-catalogue",
        reason: "unavailable",
        remediation: "unknown-repository-selection",
      };
    }
    this.#recents = [
      row,
      ...this.#recents.filter((candidate) => candidate.nodeId !== row.nodeId),
    ].slice(0, MAX_RECENTS);
    return this.#decodeOrUnavailable(
      { kind: "recent-repositories", rows: this.#recents },
      "repository-catalogue",
    );
  }

  async #observeSnapshot(signal: AbortSignal): Promise<GithubAuthenticationSnapshot> {
    const snapshot = await this.#snapshot(signal);
    // A check its caller cancelled reads as no account, which is not an account
    // switch: a `#` search is cancelled every time its query changes.
    if (signal.aborted) return snapshot;
    const accountKey = `${snapshot.account?.login ?? ""}`;
    // A different active account must never see the previous account's cached
    // catalogue, known rows, or recents, and must not inherit that account's
    // rate-limit hold.
    if (this.#cachedAccountKey !== undefined && this.#cachedAccountKey !== accountKey) {
      this.#cache.clear();
      this.#knownRows.clear();
      this.#recents = [];
      this.#profileRecents.clear();
      this.#heldFailures.delete("github-catalogue");
      this.#hostBackoffs.clear();
      this.#cacheStats.clearBackoff("github-catalogue");
    }
    this.#cachedAccountKey = accountKey;
    return snapshot;
  }

  async #fetch(
    request: Exclude<GithubCatalogueReadRequest, { kind: "recent-repositories" }>,
    signal: AbortSignal,
    resolvedProfile?: ResolvedGithubProfileTarget,
  ): Promise<
    { readonly kind: "ok"; readonly value: GithubCatalogueReadResponse } | GhCatalogueFailure
  > {
    if (request.kind === "repositories") {
      const snapshot = resolvedProfile === undefined ? await this.#snapshot(signal) : undefined;
      if (this.#isDisabled()) return { kind: "unavailable" };
      const result = await this.#port.listRepositories(
        {
          pageSize: request.pageSize,
          ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
          ...(request.search === undefined ? {} : { search: request.search }),
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (this.#isDisabled()) return { kind: "unavailable" };
      if (result.kind !== "ok") return result;
      const rows = result.value.rows.map((row) =>
        this.#annotateRow(row, snapshot, resolvedProfile),
      );
      for (const row of rows) this.#rememberRow(row, resolvedProfile);
      return {
        kind: "ok",
        value: {
          kind: "repositories",
          page: {
            rows,
            sort: "pushed-desc",
            hasNextPage: result.value.hasNextPage,
            ...(result.value.endCursor === undefined ? {} : { endCursor: result.value.endCursor }),
            freshness: { status: "fresh" },
          },
        },
      };
    }
    if (request.kind === "issue") {
      const result = await this.#port.readIssue(
        {
          owner: request.owner,
          name: request.name,
          number: request.number,
          ...(request.includePullRequest === true ? { includePullRequest: true } : {}),
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: {
          kind: "issue",
          issue: result.value,
          freshness: { status: "fresh" },
        },
      };
    }
    if (request.kind === "repository") {
      const snapshot = resolvedProfile === undefined ? await this.#snapshot(signal) : undefined;
      if (this.#isDisabled()) return { kind: "unavailable" };
      const result = await this.#port.readRepository(
        {
          owner: request.owner,
          name: request.name,
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (this.#isDisabled()) return { kind: "unavailable" };
      if (result.kind !== "ok") return result;
      const row = this.#annotateRow(result.value, snapshot, resolvedProfile);
      this.#rememberRow(row, resolvedProfile);
      return {
        kind: "ok",
        value: {
          kind: "repository",
          row,
          freshness: { status: "fresh" },
        },
      };
    }
    if (request.kind === "issues") {
      const result = await this.#port.listIssues(
        {
          owner: request.owner,
          name: request.name,
          pageSize: request.pageSize,
          ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
          state: request.state ?? DEFAULT_ISSUE_STATE,
          ...(request.search === undefined ? {} : { search: request.search }),
          ...(request.assignee === undefined ? {} : { assignee: request.assignee }),
          ...(request.closedReason === undefined ? {} : { closedReason: request.closedReason }),
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: {
          kind: "issues",
          page: {
            rows: result.value.rows,
            sort: "updated-desc",
            hasNextPage: result.value.hasNextPage,
            ...(result.value.endCursor === undefined ? {} : { endCursor: result.value.endCursor }),
            freshness: { status: "fresh" },
          },
        },
      };
    }
    if (request.kind === "search") {
      const result = await this.#port.searchIssuesAndPullRequests(
        {
          owner: request.owner,
          name: request.name,
          ...(request.query === undefined ? {} : { query: request.query }),
          pageSize: request.pageSize,
          ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
          state: request.state ?? DEFAULT_ISSUE_STATE,
          ...(request.match === undefined ? {} : { match: request.match }),
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: {
          kind: "search",
          page: {
            rows: result.value.rows,
            sort: "updated-desc",
            hasNextPage: result.value.hasNextPage,
            ...(result.value.endCursor === undefined ? {} : { endCursor: result.value.endCursor }),
            freshness: { status: "fresh" },
          },
        },
      };
    }
    if (request.kind === "item") {
      const result = await this.#port.readItem(
        {
          owner: request.owner,
          name: request.name,
          number: request.number,
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: { kind: "item", row: result.value, freshness: { status: "fresh" } },
      };
    }
    if (request.kind === "assigned-work") {
      const result = await this.#port.listAssignedWork(signal);
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: {
          kind: "assigned-work",
          page: { items: result.value, freshness: { status: "fresh" } },
        },
      };
    }
    if (request.kind === "pull-requests") {
      const result = await this.#port.listPullRequests(
        {
          owner: request.owner,
          name: request.name,
          pageSize: request.pageSize,
          ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
          state: request.state ?? DEFAULT_ISSUE_STATE,
          ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
        },
        signal,
      );
      if (result.kind !== "ok") return result;
      return {
        kind: "ok",
        value: {
          kind: "pull-requests",
          page: {
            rows: result.value.rows,
            sort: "updated-desc",
            hasNextPage: result.value.hasNextPage,
            ...(result.value.endCursor === undefined ? {} : { endCursor: result.value.endCursor }),
            freshness: { status: "fresh" },
          },
        },
      };
    }
    const result = await this.#port.listProjects(
      {
        owner: request.owner,
        name: request.name,
        pageSize: request.pageSize,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
        ...(resolvedProfile === undefined ? {} : { profile: resolvedProfile }),
      },
      signal,
    );
    if (result.kind !== "ok") return result;
    return {
      kind: "ok",
      value: {
        kind: "projects",
        page: {
          rows: result.value.rows,
          sort: "updated-desc",
          hasNextPage: result.value.hasNextPage,
          ...(result.value.endCursor === undefined ? {} : { endCursor: result.value.endCursor }),
          freshness: { status: "fresh" },
        },
      },
    };
  }

  #annotateRow(
    row: GhRepositoryObservationRow,
    snapshot: GithubAuthenticationSnapshot | undefined,
    profile?: ResolvedGithubProfileTarget,
  ): GithubRepositoryRow {
    const readCapability = (kind: GithubCapabilityKind): GithubCapability => {
      const capability = snapshot?.capabilities.find((candidate) => candidate.kind === kind);
      if (capability !== undefined) return capability;
      return { kind, available: false, remediation: "operation-probe-required" };
    };
    const host = row.host ?? profile?.host;
    const accountLogin = row.accountLogin ?? profile?.login;
    let pushedAt: ReturnType<typeof decodeUtcTimestamp> | undefined;
    if (row.pushedAt !== undefined) {
      try {
        pushedAt = decodeUtcTimestamp(row.pushedAt);
      } catch {
        pushedAt = undefined;
      }
    }
    return {
      nodeId: row.nodeId,
      owner: row.owner,
      name: row.name,
      visibility: row.visibility,
      ...(row.defaultBranch === undefined ? {} : { defaultBranch: row.defaultBranch }),
      ...(pushedAt === undefined ? {} : { pushedAt }),
      viewerPermission: row.viewerPermission,
      capabilities:
        snapshot === undefined
          ? []
          : [
              readCapability("issues-read"),
              readCapability("pull-requests-read"),
              readCapability("projects-read"),
            ],
      ...(host === undefined ? {} : { host }),
      ...(accountLogin === undefined ? {} : { accountLogin }),
    };
  }

  #rememberRow(row: GithubRepositoryRow, profile?: ResolvedGithubProfileTarget): void {
    const key = profile === undefined ? row.nodeId : `${profileKey(profile)}|${row.nodeId}`;
    this.#knownRows.delete(key);
    this.#knownRows.set(key, row);
    while (this.#knownRows.size > MAX_KNOWN_ROWS) {
      const oldest = this.#knownRows.keys().next().value;
      if (oldest === undefined) break;
      this.#knownRows.delete(oldest);
    }
  }

  /**
   * Drops what this host kept of one repository's issues after a change of the
   * person's own, so the next read shows it instead of the page before it.
   */
  forgetIssues(repository: { readonly owner: string; readonly name: string }): void {
    const same = (value: unknown, name: string) =>
      typeof value === "string" && value.toLowerCase() === name.toLowerCase();
    for (const key of this.#cache.keys()) {
      const read = JSON.parse(key) as Readonly<Record<string, unknown>>;
      if (
        read.kind === "assigned-work" ||
        (same(read.owner, repository.owner) && same(read.name, repository.name))
      ) {
        this.#cache.delete(key);
      }
    }
  }

  #storeCache(key: string, response: GithubCatalogueReadResponse): void {
    this.#cache.delete(key);
    this.#cache.set(key, { response, fetchedAt: this.#now() });
    while (this.#cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#cache.delete(oldest);
    }
  }

  #decodeOrUnavailable(
    response: unknown,
    capability: GithubCapabilityKind,
  ): GithubCatalogueReadResponse {
    try {
      return decodeGithubCatalogueReadResponse(response);
    } catch {
      return { kind: "unavailable", capability, reason: "unavailable" };
    }
  }
}

/** Reads of one named repository, which live on that repository's own host. */
function readsRepositoryOnItsHost(kind: GithubCatalogueReadRequest["kind"]): boolean {
  return (
    kind === "issues" ||
    kind === "issue" ||
    kind === "search" ||
    kind === "item" ||
    kind === "pull-requests" ||
    kind === "projects"
  );
}

function profileKey(profile: { readonly host: string; readonly login: string }): string {
  return `${profile.host}|${profile.login.toLowerCase()}`;
}

function capabilityFor(
  kind: Exclude<GithubCatalogueReadRequest["kind"], "recent-repositories">,
): GithubCapabilityKind {
  switch (kind) {
    case "repositories":
    case "repository":
      return "repository-catalogue";
    case "issues":
    case "issue":
    // Repository search and assigned work read through the one search surface
    // issues share; a token that can search issues can search pull requests,
    // so gating the whole read on issues-read stays honest without inventing
    // a capability.
    case "search":
    case "item":
    case "assigned-work":
      return "issues-read";
    case "pull-requests":
      return "pull-requests-read";
    case "projects":
      return "projects-read";
  }
}

function markStale(
  response: GithubCatalogueReadResponse,
  staleReason: GithubCatalogueStaleReason,
): GithubCatalogueReadResponse {
  if (response.kind === "unavailable" || response.kind === "recent-repositories") return response;
  const freshness: GithubCatalogueFreshness = { status: "stale", staleReason };
  switch (response.kind) {
    case "issue":
      return { kind: "issue", issue: response.issue, freshness };
    case "repository":
      return { kind: "repository", row: response.row, freshness };
    case "repositories":
      return { kind: "repositories", page: { ...response.page, freshness } };
    case "issues":
      return { kind: "issues", page: { ...response.page, freshness } };
    case "pull-requests":
      return { kind: "pull-requests", page: { ...response.page, freshness } };
    case "search":
      return { kind: "search", page: { ...response.page, freshness } };
    case "item":
      return { kind: "item", row: response.row, freshness };
    case "projects":
      return { kind: "projects", page: { ...response.page, freshness } };
    case "assigned-work":
      return { kind: "assigned-work", page: { ...response.page, freshness } };
  }
}
