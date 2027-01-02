/**
 * The forge router: every pull-request call the Code services make goes
 * through here, and is answered by the one forge that claims the request's
 * host.
 *
 * For each call the router finds the forge from the host with the same rule
 * as remote parsing (exactly one offered adapter must claim it; none, or two,
 * leaves the call refused), checks the method's capability is declared, and
 * only then calls the adapter. A refusal returns the method's existing
 * `unavailable` value, the same answer as "no `gh`", so services see nothing
 * new. An unknown host is never sent to GitHub.
 *
 * GitHub is answered by the host-private bridge over the unchanged `gh` ports,
 * which holds every capability GitHub has. A plugin adapter's methods are
 * translated in the layer that first uses them; listing is translated here.
 */
import { createHash } from "node:crypto";
import {
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES,
  MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES,
  MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS,
  MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_REQUESTS,
  MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_THREADS,
  MAX_CODE_PULL_REQUEST_REVIEW_ITEMS,
  MAX_PULL_REQUEST_CHECK_COUNT,
  MAX_PULL_REQUEST_CHECK_RUNS,
  type CodeProjectPullRequestReviewLineComment,
  type ProjectId,
  type PullRequestCheckCounts,
  type PullRequestCheckItem,
} from "@octant/contracts";
import {
  decodeChangeRequestIdentity,
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import type { CoordinatorDoneWhenPullRequestFact } from "@octant/domain";
import type { RequiredChecksState } from "@octant/domain/code-pull-request-action-policy";
import { asciiLowerCase, normalizeForgeHost } from "@octant/domain/forge-remote-identity";
import type {
  ForgeCapability,
  ForgeChangeRequest,
  ForgeChangeRequestResult,
  ForgeCheckState,
  ForgeHost,
  ForgeHostPort,
  ForgeListResult,
  ForgeMergeMethod,
  ForgeMergeQueueState,
  ForgeObservation,
  ForgeReadSection,
  ForgeRepositoryCoordinates,
  ForgeUnavailable,
  ForgeWriteResult,
} from "@octant/plugin-host/ports/forge";
import {
  declaredForgeCapabilities,
  offeredForgeAdapters,
  type ForgeAdapterEntry,
} from "@octant/plugin-host/forges";
import { mapConcurrentOrdered } from "../checkout/boundedReads";
import type { CodeOperationPullRequestPort } from "../checkout/codeOperationService";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgeCiLogsResult,
  ForgeCiRerunPlan,
  ForgeCiRerunResult,
  ForgePullRequestActionContextResult,
  ForgePullRequestActionPort,
  ForgePullRequestActionResult,
  ForgePullRequestIdentityRequest,
  ForgePullRequestOwnCommentsResult,
  ForgePullRequestPort,
  ForgePullRequestReviewResult,
  ForgePullRequestReviewSection,
  ForgePullRequestSummaryResult,
  ForgePullRequestSwitchPort,
  ForgePullRequestSwitchObservation,
  ForgePullRequestViewedPort,
} from "../checkout/forgePullRequestPorts";
import { MAX_PULL_REQUEST_CI_RERUNS } from "../checkout/pullRequestCiPort";
import {
  GitlabCiGate,
  MAX_TRACE_BYTES,
  type CiLogsInput,
  type CiPlanInput,
  type CiPlan,
} from "./gitlabCiGate";
import {
  createForgeHostPort,
  type ForgeRequestCredential,
  type ForgeWriteReach,
} from "./forgeHostPort";
import type {
  DeliveryTargetResolver,
  GithubForgeBridge,
  GithubForgeBridgePorts,
} from "./githubForgeBridge";
import type { ProjectGithubLoginFailure } from "../github/projectGithubAccounts";

/**
 * Capabilities only the GitHub bridge holds. They stay in the server, not in
 * the public list: no second forge implements them in this delivery.
 */
type HostOnlyCapability =
  | "labels"
  | "reactions"
  | "viewed-files"
  | "merge.fast-forward"
  | "head-push-target"
  | "issue-closure";

/** `read` is one of the four reads every adapter has. */
type RouteCapability = ForgeCapability | HostOnlyCapability | "read";

/** The forges the host answers for itself; a plugin naming one is withheld. */
const HOST_FORGES: ReadonlySet<string> = new Set(["github"]);

type Route =
  | { readonly kind: "github"; readonly ports: GithubForgeBridgePorts }
  | {
      readonly kind: "plugin";
      readonly entry: ForgeAdapterEntry;
      readonly host: ForgeHost;
      readonly capabilities: ReadonlySet<string>;
    };

export type ForgeRouterActions = Required<ForgePullRequestActionPort> & {
  ownComments(
    request: ForgePullRequestIdentityRequest & { readonly threadNodeId?: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestOwnCommentsResult>;
};

/**
 * One change request on a plugin forge, named by the Project's resolved host
 * and full repository path: a GitLab path may hold nested groups, which an
 * owner and a name cannot.
 */
export interface ForgeWriteTarget {
  readonly host: string;
  readonly path: string;
  readonly number: number;
}

/** A create, or the open change request already on the head branch. */
export type ForgeCreateAnswer =
  | {
      readonly status: "created" | "existing";
      readonly number: number;
      readonly url: string;
      readonly forgeId?: string;
      readonly baseBranch?: string;
    }
  /** The forge took the create, but its change request could not be found again. */
  | { readonly status: "unobserved" }
  | Exclude<ForgePullRequestActionResult, { readonly status: "done" }>;

/** The open change request whose head is one branch of the repository itself. */
export type ForgeLocateAnswer =
  | {
      readonly status: "found";
      readonly number: number;
      readonly url: string;
      readonly forgeId?: string;
      /** The branch it merges into, which a caller reports with it. */
      readonly baseBranch?: string;
    }
  | { readonly status: "none" | "ambiguous" }
  | { readonly status: "unavailable" };

/**
 * How a change request may be merged now: the methods the forge allows for
 * it, whether the forge must rebase its branch first, whether its project
 * merges through a train, and whether a train holds it already.
 */
export type ForgeMergeOptionsAnswer =
  | {
      readonly status: "read";
      readonly state: "open" | "closed" | "merged";
      readonly headSha: string;
      readonly baseBranch: string;
      readonly methods: ReadonlyArray<ForgeMergeMethod>;
      readonly rebaseNeeded: boolean;
      readonly train: boolean;
      readonly queued: boolean;
    }
  | { readonly status: "unavailable" };

/** Why a forge did not merge, or turn auto-merge on or off, as the writer reads it. */
export type ForgeMergeRefusal =
  /** The forge would not merge it now: a draft, a conflict, a method it refuses. */
  | "not-mergeable"
  | "not-open"
  /** The forge took the request but did not do it. */
  | "failed"
  /** The forge does not let this person merge, rebase or cancel it. */
  | "not-allowed";

/**
 * A merge's answer. `stale` names the head the forge has now; `rebased` says
 * this call rebased the branch to get it, which nobody has reviewed, so
 * nothing was merged.
 */
export type ForgeMergeAnswer =
  | { readonly status: "merged"; readonly mergeCommit?: string }
  | { readonly status: "queued"; readonly queue: ForgeMergeQueueState }
  | { readonly status: "stale"; readonly currentHeadSha: string; readonly rebased: boolean }
  | { readonly status: "refused"; readonly reason: ForgeMergeRefusal }
  | { readonly status: "unavailable"; readonly reason: "unauthenticated" | "unavailable" };

/** Turning a forge's auto-merge on or off. `merged`: the forge merged at once. */
export type ForgeAutoMergeAnswer =
  | { readonly status: "enabled" | "disabled" | "merged" }
  | { readonly status: "queued"; readonly queue: ForgeMergeQueueState }
  | { readonly status: "stale"; readonly currentHeadSha: string }
  | { readonly status: "refused"; readonly reason: ForgeMergeRefusal }
  | { readonly status: "unavailable"; readonly reason: "unauthenticated" | "unavailable" };

/** A change request as it is now, for the "turned off by the forge" check. */
export type ForgeObserveAnswer =
  | {
      readonly status: "observed";
      readonly state: "open" | "closed" | "merged";
      readonly headSha?: string;
      readonly autoMerge: boolean;
      readonly queued: boolean;
    }
  | {
      readonly status: "unavailable";
      readonly reason?: "rate-limited";
      readonly retryAfterSeconds?: number;
    };

/** What the forge lets the signed-in person do on one change request. */
export type ForgeViewerPermissionsAnswer =
  | { readonly status: "read"; readonly merge: boolean; readonly approve: boolean }
  | { readonly status: "unavailable" };

export type ForgeRoutineMergeRequests =
  | {
      readonly status: "read";
      /** A single address can serve several installations under distinct prefixes. */
      readonly instance: string;
      readonly accountId: string;
      readonly projectId: string;
      readonly changeRequests: ReadonlyArray<ForgeChangeRequest>;
    }
  | { readonly status: "unavailable"; readonly retryAfterSeconds?: number };

/**
 * Writes to a plugin forge's change requests. Server-private, and handed only
 * to the module that holds the Project's own authority for that forge: the
 * shared `actions` reach the reviewer, hub shared pull requests and the
 * thread-scoped port, and stay GitHub-only so none of them can write to
 * another forge without that module's checks. Each method checks every
 * capability its request needs before the sign-in is read, and fixes the
 * call's write reach to its one action. A GitHub host answers unavailable.
 */
export interface ForgeRouterWrites {
  /** Zero binds the account and project without reading any merge requests. */
  readRoutineMergeRequests?(
    target: { readonly host: string; readonly path: string },
    limit: number,
    signal: AbortSignal,
  ): Promise<ForgeRoutineMergeRequests>;
  readCiLogs?(
    target: ForgeWriteTarget,
    input: CiLogsInput,
    signal: AbortSignal,
  ): Promise<ForgeCiLogsResult>;
  planCiRerun?(
    target: ForgeWriteTarget,
    input: CiPlanInput,
    signal: AbortSignal,
  ): Promise<ForgeCiRerunPlan>;
  rerunCi?(
    target: ForgeWriteTarget,
    plan: CiPlan,
    signal: AbortSignal,
  ): Promise<ForgeCiRerunResult>;
  summary(target: ForgeWriteTarget, signal: AbortSignal): Promise<ForgePullRequestSummaryResult>;
  readContext(
    target: ForgeWriteTarget,
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionContextResult>;
  comment(
    request: ForgeWriteTarget & { readonly body: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  reply(
    request: ForgeWriteTarget & { readonly threadId: string; readonly body: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  resolve(
    request: ForgeWriteTarget & { readonly threadId: string; readonly resolved: boolean },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  review(
    request: ForgeWriteTarget & {
      readonly event: "comment" | "approve" | "request-changes";
      readonly headSha: string;
      readonly body?: string;
      readonly comments?: ReadonlyArray<CodeProjectPullRequestReviewLineComment>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  unapprove(target: ForgeWriteTarget, signal: AbortSignal): Promise<ForgePullRequestActionResult>;
  requestReviewers(
    request: ForgeWriteTarget & {
      readonly add: ReadonlyArray<string>;
      readonly remove: ReadonlyArray<string>;
    },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  edit(
    request: ForgeWriteTarget & { readonly title?: string; readonly body?: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  setDraft(
    request: ForgeWriteTarget & { readonly draft: boolean },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  setState(
    request: ForgeWriteTarget & { readonly state: "open" | "closed" },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
  /**
   * Opens a change request from a branch of the repository itself, or names
   * the open one already there. A forge's create answers no identity, so the
   * repository's open change requests are read again to find it.
   */
  create(
    request: {
      readonly host: string;
      readonly path: string;
      readonly baseBranch: string;
      readonly headBranch: string;
      readonly title: string;
      readonly body: string;
      readonly draft: boolean;
    },
    signal: AbortSignal,
  ): Promise<ForgeCreateAnswer>;
  locateByHead(
    request: { readonly host: string; readonly path: string; readonly headBranch: string },
    signal: AbortSignal,
  ): Promise<ForgeLocateAnswer>;
  /** How the change request may be merged. Gated on `merge`, as the merge it serves. */
  mergeOptions(target: ForgeWriteTarget, signal: AbortSignal): Promise<ForgeMergeOptionsAnswer>;
  /**
   * The change request's required checks at `headSha`, folded as GitHub's
   * are. A read that names another head is `unknown`. Gated on `merge`.
   */
  requiredChecks(
    request: ForgeWriteTarget & { readonly headSha: string },
    signal: AbortSignal,
  ): Promise<RequiredChecksState>;
  observe(target: ForgeWriteTarget, signal: AbortSignal): Promise<ForgeObserveAnswer>;
  observeActivity?(
    target: ForgeWriteTarget,
    signal: AbortSignal,
    checksOnly?: true,
  ): Promise<ForgeObservation>;
  viewerPermissions(
    target: ForgeWriteTarget,
    signal: AbortSignal,
  ): Promise<ForgeViewerPermissionsAnswer>;
  /**
   * One merge at `headSha`. The call's reach is fixed from the router's own
   * read first: it may ask the forge to join a merge train only where the
   * project has one, and rebase only where the forge says it must.
   */
  merge(
    request: ForgeWriteTarget & { readonly method: ForgeMergeMethod; readonly headSha: string },
    signal: AbortSignal,
  ): Promise<ForgeMergeAnswer>;
  setAutoMerge(
    request: ForgeWriteTarget &
      (
        | { readonly enabled: true; readonly method: ForgeMergeMethod; readonly headSha: string }
        | { readonly enabled: false }
      ),
    signal: AbortSignal,
  ): Promise<ForgeAutoMergeAnswer>;
  /** Points a stack layer at `baseBranch`, the branch the layer below merged into. */
  retarget(
    request: ForgeWriteTarget & { readonly baseBranch: string },
    signal: AbortSignal,
  ): Promise<ForgePullRequestActionResult>;
}

export interface ForgeRouter {
  readonly pullRequests: ForgePullRequestPort;
  readonly actions: ForgeRouterActions;
  readonly forgeWrites: ForgeRouterWrites;
  readonly switches: ForgePullRequestSwitchPort;
  /** Whether this host routes to an adapter that can supply workflow observation evidence. */
  readonly supportsPullRequestWait: (host: string) => Promise<boolean>;
  readonly viewed: ForgePullRequestViewedPort;
  /** Whether the GitHub bridge has a validated `gh`; GitHub calls answer unavailable without it. */
  readonly githubAvailable: boolean;
  /** The thread-scoped calls, with the delivery target resolved once per call. */
  threadScoped(resolveTarget: DeliveryTargetResolver): CodeOperationPullRequestPort;
}

/**
 * How long one adapter call may run. An adapter that ignores its abort signal
 * would otherwise hold the service that asked, and its port, forever.
 */
export const FORGE_ADAPTER_CALL_DEADLINE_MS = 60_000;

/**
 * A forge's sign-in for one adapter call, read by the host: a credential the
 * host attaches itself, or the reason the call is refused before the adapter
 * runs. A plugin never sees the token.
 */
export type ForgeCallSignIn =
  | { readonly status: "signed-in"; readonly credential: ForgeRequestCredential }
  | {
      readonly status: "refused";
      readonly reason: ForgeUnavailable["reason"];
      readonly retryAfterSeconds?: number;
    };

const ACTION_UNAVAILABLE = { status: "unavailable", reason: "unavailable" } as const;
const UNAVAILABLE = { status: "unavailable" } as const;

/**
 * Failing rows of one plugin forge listing whose checks are read, two at a
 * time, so CI failures can name the failed jobs. Each read is one more forge
 * call, so the count is small.
 */
const MAX_FAILING_ROW_CHECK_READS = 5;
const FAILING_ROW_CHECK_CONCURRENCY = 2;

/** Every section of one change request a review reads. */
const REVIEW_SECTIONS: ReadonlyArray<ForgeReadSection> = [
  "description",
  "commits",
  "files",
  "diff",
  "checks",
  "reviews",
  "threads",
];

/** The thread-scoped port of a host without `gh`, as it always was. */
const UNAVAILABLE_THREAD_PORT: CodeOperationPullRequestPort = {
  ensure: async () => UNAVAILABLE,
  update: async () => UNAVAILABLE,
  observeReview: async () => UNAVAILABLE,
};

export function createForgeRouter(options: {
  readonly github: GithubForgeBridge;
  /** The registered plugin adapters with their plugins' current facts. */
  readonly adapters?: () => ReadonlyArray<ForgeAdapterEntry>;
  /** Hosts where the host holds a forge's sign-in. */
  readonly signedIn?: (forge: string) => ReadonlySet<ForgeHost>;
  /**
   * Whether the host sets aside a plugin forge's claim on a host. GitLab
   * leaves every host GitHub claims to GitHub, so a GitHub Enterprise host
   * named like `code.gitlab.acme.com` keeps reaching `gh`.
   */
  readonly withholdsClaim?: (forge: string, host: string) => boolean;
  /**
   * The host a forge's alias stands for, such as gitlab.com for
   * `altssh.gitlab.com`. Routing, the sign-in, the call's host port and the
   * check of the forge's links all use it, so a call is sent to and checked
   * against one host.
   */
  readonly canonicalHost?: (host: string) => string;
  /**
   * Reads the forges' sign-ins on a host nobody claims, once, before the
   * call is refused: a host is a forge's only where that forge's login
   * reaches it. `path` is the request's repository.
   */
  readonly readSignIns?: (host: string, path: string, signal: AbortSignal) => Promise<void>;
  /**
   * The host-held sign-in for one call of the plugin `pluginId`; undefined
   * when the host holds none for that plugin.
   */
  readonly signIn?: (
    pluginId: string,
    host: ForgeHost,
    path: string,
    signal: AbortSignal,
  ) => Promise<ForgeCallSignIn | undefined>;
  readonly fetch?: (input: Request) => Promise<Response>;
  readonly callDeadlineMs?: number;
}): ForgeRouter {
  const bridge = options.github;
  const fetch = options.fetch ?? ((input: Request) => globalThis.fetch(input));
  const offered = () => offeredForgeAdapters(options.adapters?.() ?? [], HOST_FORGES);

  const claimants = (host: string): ReadonlyArray<"github" | ForgeAdapterEntry> => {
    const found: Array<"github" | ForgeAdapterEntry> = bridge.claims(host) ? ["github"] : [];
    const forgeHost = decodedHost(host);
    if (forgeHost === undefined) return found;
    for (const entry of offered()) {
      if (options.withholdsClaim?.(String(entry.adapter.forge), host) === true) continue;
      const signedIn = options.signedIn?.(String(entry.adapter.forge)) ?? new Set<ForgeHost>();
      try {
        if (entry.adapter.hosts.claims(forgeHost, signedIn) === true) found.push(entry);
      } catch {
        // An adapter whose claim throws claims nothing.
      }
    }
    return found;
  };

  const resolve = async (
    rawHost: string,
    probe?: { readonly path: string; readonly signal: AbortSignal },
  ): Promise<Route | undefined> => {
    const normalized = normalizeForgeHost(rawHost);
    if (normalized === undefined) return undefined;
    const host = options.canonicalHost?.(normalized) ?? normalized;
    let found = claimants(host);
    if (!found.includes("github") && bridge.hostsSettled !== undefined) {
      // An Enterprise host is claimed once the person's gh profiles were read,
      // and a plugin's claim may be set aside for it: settle before routing.
      await bridge.hostsSettled().catch(() => undefined);
      found = claimants(host);
    }
    if (found.length === 0 && probe !== undefined && options.readSignIns !== undefined) {
      // A self-managed host is a plugin forge's once that forge's login reaches it.
      await options.readSignIns(host, probe.path, probe.signal).catch(() => undefined);
      found = claimants(host);
    }
    const [only] = found;
    if (found.length !== 1 || only === undefined) return undefined;
    if (only === "github") {
      return bridge.ports === undefined ? undefined : { kind: "github", ports: bridge.ports };
    }
    const forgeHost = decodedHost(host);
    return forgeHost === undefined
      ? undefined
      : {
          kind: "plugin",
          entry: only,
          host: forgeHost,
          capabilities: declaredForgeCapabilities(only.adapter),
        };
  };

  async function call<R>(
    request: { readonly host: string; readonly projectId?: ProjectId | undefined },
    signal: AbortSignal,
    capability: RouteCapability,
    refusal: R,
    github: (ports: GithubForgeBridgePorts) => Promise<R>,
    plugin?: (route: Extract<Route, { kind: "plugin" }>) => Promise<R>,
    probe?: { readonly path: string; readonly signal: AbortSignal },
    loginFailure?: (failure: ProjectGithubLoginFailure) => R,
  ): Promise<R> {
    const route = await resolve(request.host, probe);
    if (route === undefined) return refusal;
    if (route.kind === "github") {
      if (!bridge.withProject || request.projectId === undefined) return github(route.ports);
      return bridge.withProject(
        request.projectId,
        request.host,
        signal,
        github,
        loginFailure ?? (() => refusal),
      );
    }
    if (capability !== "read" && !route.capabilities.has(capability)) return refusal;
    return plugin === undefined ? refusal : plugin(route);
  }

  /**
   * One adapter call, with a host port that is revoked when the call settles
   * or its deadline passes. A sign-in the host refuses ends the call before
   * the adapter runs. A read call's port admits only GET and HEAD on the
   * call's own repository's REST paths and GraphQL rooted at that repository
   * whose fields are on the sign-in's allowlist: an adapter cannot write with
   * the person's login, or name another project in a path or a variable. A
   * write call's port also admits the one action `write` names, as the
   * sign-in's write rules allow it, and nothing else.
   */
  async function callAdapter<R>(
    route: Extract<Route, { kind: "plugin" }>,
    path: string,
    signal: AbortSignal,
    run: (
      port: ForgeHostPort,
      signal: AbortSignal,
      site: ForgeSite,
      sentWrites: (endpoint: string) => number,
    ) => Promise<R>,
    write?: ForgeWriteReach,
    ci?: GitlabCiGate,
  ): Promise<R | ForgeUnavailable> {
    const deadline = new AbortController();
    const callSignal = AbortSignal.any([signal, deadline.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<ForgeUnavailable>((resolveExpired) => {
      timer = setTimeout(() => {
        deadline.abort();
        resolveExpired({ status: "unavailable", reason: "timeout" });
      }, options.callDeadlineMs ?? FORGE_ADAPTER_CALL_DEADLINE_MS);
    });
    let settle: (() => void) | undefined;
    const attempt = async (): Promise<R | ForgeUnavailable> => {
      const signIn = await options.signIn?.(route.entry.pluginId, route.host, path, callSignal);
      if (signIn?.status === "refused") return { ...signIn, status: "unavailable" };
      if (callSignal.aborted) {
        signIn?.credential.release();
        return { status: "unavailable", reason: "timeout" };
      }
      const created = createForgeHostPort({
        host: route.host,
        effective: () => offered().some((entry) => entry.adapter === route.entry.adapter),
        fetch,
        signal: callSignal,
        readScope: { repositoryPath: path },
        ...(write === undefined ? {} : { write }),
        ...(ci === undefined ? {} : { ci }),
        ...(signIn === undefined ? {} : { credential: signIn.credential }),
      });
      settle = created.settle;
      const site: ForgeSite =
        signIn === undefined
          ? { origin: new URL(`https://${String(route.host)}`).origin, prefix: "" }
          : {
              origin: signIn.credential.origin,
              prefix: signIn.credential.prefix,
              ...(signIn.credential.viewerAccount && {
                viewerAccount: signIn.credential.viewerAccount,
              }),
              ...(signIn.credential.viewerLogin && { viewerLogin: signIn.credential.viewerLogin }),
            };
      return await run(created.port, callSignal, site, created.sentWrites);
    };
    try {
      return await Promise.race([
        attempt().catch((): ForgeUnavailable => ({ status: "unavailable", reason: "failed" })),
        expired,
      ]);
    } finally {
      clearTimeout(timer);
      deadline.abort();
      settle?.();
    }
  }

  const pullRequests: ForgePullRequestPort = {
    listActive: (request, signal) =>
      call(
        request,
        signal,
        "read",
        { status: "disconnected" } as ForgeActivePullRequestListResult,
        (ports) => ports.pullRequests.listActive(request, signal),
        async (route) => {
          const repository = repositoryOf(route, `${request.owner}/${request.name}`);
          if (repository === undefined) return { status: "disconnected" };
          const listed = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) =>
              activeListFrom(
                await route.entry.adapter.listChangeRequests(
                  { repository, state: "open", limit: request.limit },
                  port,
                  callSignal,
                ),
                site,
                repository.path,
                request.limit,
              ),
          );
          if (listed.status === "unavailable") return listUnavailable(listed);
          if (listed.status !== "ok") return listed;
          return {
            status: "ok",
            rows: await withFailedJobs(route, repository, listed.rows, signal),
          };
        },
        { path: `${request.owner}/${request.name}`, signal },
        listUnavailable,
      ),
    mergeByIdentity: (request, signal) =>
      call(request, signal, "merge", ACTION_UNAVAILABLE, (ports) =>
        ports.pullRequests.mergeByIdentity(request, signal),
      ),
    observeBaseRepository: (request, signal) =>
      call(request, signal, "read", undefined, (ports) =>
        ports.pullRequests.observeBaseRepository(request, signal),
      ),
    observeIssueClosure: (request, signal) =>
      call(request, signal, "issue-closure", undefined, (ports) =>
        ports.pullRequests.observeIssueClosure(request, signal),
      ),
    observeReviewByIdentity: (request, signal) =>
      call(
        request,
        signal,
        "read",
        UNAVAILABLE as ForgePullRequestReviewResult,
        (ports) => ports.pullRequests.observeReviewByIdentity(request, signal),
        async (route) => {
          const repository = repositoryOf(route, `${request.owner}/${request.name}`);
          if (repository === undefined) return UNAVAILABLE;
          const observed = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) =>
              reviewFrom(
                await route.entry.adapter.readChangeRequest(
                  {
                    repository,
                    changeRequest: { number: request.number },
                    sections: REVIEW_SECTIONS,
                    maxDiffBytes: request.maxDiffBytes,
                  },
                  port,
                  callSignal,
                ),
                site,
                String(repository.path),
                request,
              ),
          );
          return "reason" in observed ? reviewUnavailable(observed.reason) : observed;
        },
        { path: `${request.owner}/${request.name}`, signal },
        ({ reason }) => reviewUnavailable(reason),
      ),
    observeViewerLogin: (host, signal, projectId) =>
      call({ host, projectId }, signal, "read", undefined, (ports) =>
        ports.pullRequests.observeViewerLogin(host, signal),
      ),
  };

  /**
   * The failed jobs of a listing's first few failing rows, read through the
   * adapter's change-request read. A read that fails leaves its row as
   * listed: CI failures then show the row without naming a job.
   */
  async function withFailedJobs(
    route: Extract<Route, { kind: "plugin" }>,
    repository: ForgeRepositoryCoordinates,
    rows: ReadonlyArray<ForgeActivePullRequestRow>,
    signal: AbortSignal,
  ): Promise<ReadonlyArray<ForgeActivePullRequestRow>> {
    const failing = rows
      .filter((row) => row.checks === "failing")
      .slice(0, MAX_FAILING_ROW_CHECK_READS)
      .map((row) => row.number);
    const read = await mapConcurrentOrdered(
      failing,
      FAILING_ROW_CHECK_CONCURRENCY,
      async (number) =>
        [
          number,
          checksFrom(
            await callAdapter(route, repository.path, signal, (port, callSignal) =>
              route.entry.adapter.readChangeRequest(
                { repository, changeRequest: { number }, sections: ["checks"], maxDiffBytes: 0 },
                port,
                callSignal,
              ),
            ),
          ),
        ] as const,
    );
    const checksOf = new Map<number, ReadonlyArray<RoutedCheck>>(
      read.flatMap(([number, checks]) => (checks === undefined ? [] : [[number, checks] as const])),
    );
    return rows.map((row) => {
      const checks = checksOf.get(row.number);
      return checks === undefined ? row : { ...row, ...listCheckFacts(checks) };
    });
  }

  const actions: ForgeRouterActions = {
    comment: (request, signal) =>
      call(request, signal, "comment", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.comment(request, signal),
      ),
    edit: (request, signal) =>
      call(request, signal, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.edit(request, signal),
      ),
    editLabels: (request, signal) =>
      call(request, signal, "labels", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.editLabels(request, signal),
      ),
    fastForwardMergeByIdentity: (request, signal) =>
      call(request, signal, "merge.fast-forward", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.fastForwardMergeByIdentity(request, signal),
      ),
    listPullRequests: (request, signal) =>
      call(request, signal, "read", UNAVAILABLE, (ports) =>
        ports.actions.listPullRequests(request, signal),
      ),
    react: (request, signal) =>
      call(request, signal, "reactions", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.react(request, signal),
      ),
    readContext: (request, signal) =>
      call(request, signal, "read", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.readContext(request, signal),
      ),
    replyToReviewThread: (request, signal) =>
      call(request, signal, "comment", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.replyToReviewThread(request, signal),
      ),
    requestReviewers: (request, signal) =>
      call(request, signal, "reviewers", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.requestReviewers(request, signal),
      ),
    requiredChecks: (request, signal) =>
      call(request, signal, "read", "unknown" as const, (ports) =>
        ports.actions.requiredChecks(request, signal),
      ),
    resolveReviewThread: (request, signal) =>
      call(request, signal, "thread.resolve", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.resolveReviewThread(request, signal),
      ),
    retarget: (request, signal) =>
      call(request, signal, "change-request.retarget", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.retarget(request, signal),
      ),
    review: (request, signal) =>
      call(
        request,
        signal,
        request.event === "request-changes"
          ? "review.request-changes"
          : (request.comments?.length ?? 0) > 0
            ? "review.line-comments"
            : "review",
        ACTION_UNAVAILABLE,
        (ports) => ports.actions.review(request, signal),
      ),
    setDraft: (request, signal) =>
      call(request, signal, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.setDraft(request, signal),
      ),
    setState: (request, signal) =>
      call(request, signal, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.setState(request, signal),
      ),
    summary: (request, signal) =>
      call(request, signal, "read", UNAVAILABLE, (ports) => ports.actions.summary(request, signal)),
    headPushTarget: (request, signal) =>
      call(request, signal, "head-push-target", UNAVAILABLE, (ports) =>
        ports.actions.headPushTarget(request, signal),
      ),
    defaultBranch: (request, signal) =>
      call(request, signal, "read", undefined, (ports) =>
        ports.actions.defaultBranch(request, signal),
      ),
    viewerLogin: (host, signal, projectId) =>
      call({ host, projectId }, signal, "read", undefined, (ports) =>
        ports.actions.viewerLogin(host, signal),
      ),
    ownComments: (request, signal) =>
      call(request, signal, "comment", UNAVAILABLE, (ports) =>
        ports.actions.ownComments(request, signal),
      ),
  };

  const switches: ForgePullRequestSwitchPort = {
    readAutoMergeSettings: (request, signal) =>
      call(request, signal, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.readAutoMergeSettings(request, signal),
      ),
    enableAutoMerge: (request, signal) =>
      call(request, signal, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.enableAutoMerge(request, signal),
      ),
    disableAutoMerge: (request, signal) =>
      call(request, signal, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.disableAutoMerge(request, signal),
      ),
    observe: (request, signal, reads) =>
      call<ForgePullRequestSwitchObservation>(
        request,
        signal,
        "watch",
        reads?.waitEvidence === true
          ? { status: "unavailable", waitRefusal: "unsupported-forge" }
          : UNAVAILABLE,
        (ports) => ports.switches.observe(request, signal, reads),
      ),
    observePullRequestCondition: (request, conditionOptions, signal) =>
      call<CoordinatorDoneWhenPullRequestFact>(request, signal, "watch", UNAVAILABLE, (ports) =>
        ports.switches.observePullRequestCondition(request, conditionOptions, signal),
      ),
    readPullRequestMerge: (request, signal) =>
      call(request, signal, "watch", UNAVAILABLE, (ports) =>
        ports.switches.readPullRequestMerge(request, signal),
      ),
    readCiLogs: (request, input, signal) =>
      call(request, signal, "ci.logs", UNAVAILABLE, (ports) =>
        ports.switches.readCiLogs(request, input, signal),
      ),
    planCiRerun: (request, input, signal) =>
      call(request, signal, "ci.rerun", UNAVAILABLE, (ports) =>
        ports.switches.planCiRerun(request, input, signal),
      ),
    rerunCi: (request, plan, signal) =>
      call(request, signal, "ci.rerun", UNAVAILABLE, (ports) =>
        ports.switches.rerunCi(request, plan, signal),
      ),
  };

  const viewed: ForgePullRequestViewedPort = {
    read: (request, signal) =>
      call(request, signal, "viewed-files", UNAVAILABLE, (ports) =>
        ports.viewed.read(request, signal),
      ),
    write: (request, signal) =>
      call(request, signal, "viewed-files", UNAVAILABLE, (ports) =>
        ports.viewed.write(request, signal),
      ),
  };

  /**
   * A plugin forge call that needs every capability in `capabilities`. The
   * check runs before the adapter, and before the call reads the sign-in, so
   * an undeclared write never reaches the person's login; a GitHub host is
   * the shared `actions`' to answer, never this surface's.
   */
  async function pluginCall<R>(
    host: string,
    path: string,
    capabilities: ReadonlyArray<RouteCapability>,
    refusal: R,
    plugin: (
      route: Extract<Route, { kind: "plugin" }>,
      repository: ForgeRepositoryCoordinates,
    ) => Promise<R>,
    signal: AbortSignal,
  ): Promise<R> {
    // A self-managed host with no cached claim probes the login to resolve
    // it. Do not even probe if the offered adapter cannot serve this call.
    const ci = capabilities.find((value) => value === "ci.logs" || value === "ci.rerun");
    if (
      ci !== undefined &&
      !offered().some(({ adapter }) => declaredForgeCapabilities(adapter).has(ci))
    )
      return refusal;
    const route = await resolve(host, { path, signal });
    if (route === undefined || route.kind !== "plugin") return refusal;
    if (
      capabilities.some(
        (capability) => capability !== "read" && !route.capabilities.has(capability),
      )
    ) {
      return refusal;
    }
    const repository = repositoryOf(route, path);
    return repository === undefined ? refusal : plugin(route, repository);
  }

  /** One change-request write through `method`, its port reaching only `reach`. */
  const write = <Q>(
    target: { readonly host: string; readonly path: string },
    capabilities: ReadonlyArray<RouteCapability>,
    method: (adapter: ForgeAdapterEntry["adapter"]) => WriteCall<Q> | undefined,
    request: (repository: ForgeRepositoryCoordinates) => Q,
    reach: ForgeWriteReach,
    signal: AbortSignal,
    notFound: ActionRefusal = "failed",
  ): Promise<ForgePullRequestActionResult> =>
    pluginCall(
      target.host,
      target.path,
      capabilities,
      ACTION_UNAVAILABLE as ForgePullRequestActionResult,
      async (route, repository) => {
        const call = method(route.entry.adapter);
        if (call === undefined) return ACTION_UNAVAILABLE;
        return actionResultFrom(
          await callAdapter(
            route,
            repository.path,
            signal,
            (port, callSignal) => call(request(repository), port, callSignal),
            reach,
          ),
          notFound,
        );
      },
      signal,
    );

  const changeRequestOf = (repository: ForgeRepositoryCoordinates, target: ForgeWriteTarget) => ({
    repository,
    changeRequest: { number: target.number },
  });

  /**
   * A change request's merge options, read through `readChangeRequest` with
   * no sections. Every caller checks `merge` first; the merge itself reads
   * this to fix its reach, so its own capability check stands alone.
   */
  const readMergeOptions = async (
    route: Extract<Route, { kind: "plugin" }>,
    repository: ForgeRepositoryCoordinates,
    target: ForgeWriteTarget,
    signal: AbortSignal,
  ): Promise<ForgeMergeOptionsAnswer> => {
    const read = await callAdapter(route, repository.path, signal, async (port, callSignal, site) =>
      mergeOptionsFrom(
        await route.entry.adapter.readChangeRequest(
          { ...changeRequestOf(repository, target), sections: [], maxDiffBytes: 0 },
          port,
          callSignal,
        ),
        site,
        repository.path,
        target.number,
      ),
    );
    return read.status === "read" ? read : UNAVAILABLE;
  };

  /** The repository's open change requests whose head is `headBranch` in the repository itself. */
  const locateByHead: ForgeRouterWrites["locateByHead"] = (request, signal) =>
    pluginCall(
      request.host,
      request.path,
      ["read"],
      { status: "unavailable" } as ForgeLocateAnswer,
      async (route, repository) => {
        const located = await callAdapter(
          route,
          repository.path,
          signal,
          async (port, callSignal, site) =>
            locatedFrom(
              await route.entry.adapter.listChangeRequests(
                {
                  repository,
                  state: "open",
                  limit: LOCATE_LIMIT,
                  headBranch: request.headBranch,
                },
                port,
                callSignal,
              ),
              site,
              repository.path,
              request.headBranch,
            ),
        );
        return located.status === "unavailable" ? { status: "unavailable" } : located;
      },
      signal,
    );

  // GitLab pipeline ids are instance-wide. Two simultaneous approvals must
  // not both spend the allowance from the same read, even through aliases.
  const retrying = new Set<string>();
  const forgeWrites: ForgeRouterWrites = {
    readRoutineMergeRequests: async (target, limit, signal) => {
      if (signal.aborted || !Number.isSafeInteger(limit) || limit < 0 || limit > 256)
        return UNAVAILABLE;
      return pluginCall<ForgeRoutineMergeRequests>(
        target.host,
        target.path,
        ["read"],
        UNAVAILABLE,
        async (route, repository) => {
          if (String(repository.forge) !== "gitlab" || String(repository.host) !== target.host)
            return UNAVAILABLE;
          const current = () => {
            const claims = claimants(target.host);
            return (
              !signal.aborted &&
              claims.length === 1 &&
              claims[0] !== "github" &&
              claims[0]?.adapter === route.entry.adapter
            );
          };
          if (!current()) return UNAVAILABLE;
          const result = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) => {
              const active = () => !callSignal.aborted && current();
              if (!active() || !site.viewerAccount || new URL(site.origin).host !== target.host)
                return UNAVAILABLE;
              const viewer = await site.viewerAccount();
              if (viewer.status === "unavailable") return viewer;
              if (!active() || !decimalId(viewer.accountId)) return UNAVAILABLE;
              const checked = routinePort(port, site, repository.path, active);
              const project = await route.entry.adapter.readRepository(
                { repository },
                checked.port,
                callSignal,
              );
              if (project.status === "unavailable") return project;
              if (
                !active() ||
                project.status !== "read" ||
                !decimalId(project.forgeId) ||
                project.forgeId !== checked.projectId ||
                typeof project.path !== "string" ||
                asciiLowerCase(project.path) !== asciiLowerCase(repository.path)
              )
                return UNAVAILABLE;
              const identity = {
                status: "read",
                instance: site.origin + site.prefix,
                accountId: viewer.accountId,
                projectId: project.forgeId,
              } as const;
              if (limit === 0) return { ...identity, changeRequests: [] };
              const listed = await route.entry.adapter.listChangeRequests(
                { repository, state: "all", order: "created", withBody: true, limit },
                checked.port,
                callSignal,
              );
              if (listed.status === "unavailable") return listed;
              if (
                !active() ||
                listed.status !== "listed" ||
                !Array.isArray(listed.changeRequests) ||
                listed.changeRequests.length !== Math.min(limit, checked.ids.length) ||
                !checked.listed
              )
                return UNAVAILABLE;
              const changeRequests = routineRows(
                listed.changeRequests,
                checked.ids,
                site,
                repository.path,
              );
              return changeRequests ? { ...identity, changeRequests } : UNAVAILABLE;
            },
          );
          if (!current()) return UNAVAILABLE;
          if (result.status === "read") return result;
          if ("reason" in result && result.reason === "rate-limited") {
            const retry = result.retryAfterSeconds;
            if (typeof retry === "number" && Number.isSafeInteger(retry) && retry > 0) {
              return { status: "unavailable", retryAfterSeconds: retry };
            }
          }
          return UNAVAILABLE;
        },
        signal,
      );
    },
    readCiLogs: (target, input, signal) =>
      pluginCall<ForgeCiLogsResult>(
        target.host,
        target.path,
        ["ci.logs"],
        UNAVAILABLE,
        async (route, repository) => {
          const read = route.entry.adapter.readCiLogs;
          if (
            read === undefined ||
            !Number.isSafeInteger(input.maxBytes) ||
            input.maxBytes < 1 ||
            !Number.isSafeInteger(input.tailLines) ||
            input.tailLines < 1
          )
            return UNAVAILABLE;
          const limits = {
            tailLines: Math.min(input.tailLines, 2000),
            maxBytes: Math.min(input.maxBytes, MAX_TRACE_BYTES),
          };
          const ci = new GitlabCiGate(
            target.number,
            input.expectedPullRequestNodeId,
            limits.maxBytes,
          );
          const result = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal) =>
              ci.logs(
                await read(
                  {
                    ...changeRequestOf(repository, target),
                    ...limits,
                    ...(input.check === undefined ? {} : { check: input.check }),
                  },
                  port,
                  callSignal,
                ),
                { ...input, ...limits },
              ),
            undefined,
            ci,
          );
          return result.status === "unavailable" ? UNAVAILABLE : result;
        },
        signal,
      ),
    planCiRerun: (target, input, signal) =>
      pluginCall<ForgeCiRerunPlan>(
        target.host,
        target.path,
        ["ci.rerun"],
        UNAVAILABLE,
        async (route, repository) => {
          const plan = route.entry.adapter.planCiRerun;
          if (plan === undefined || !Number.isSafeInteger(input.maxReruns) || input.maxReruns < 1)
            return UNAVAILABLE;
          const ci = new GitlabCiGate(target.number, input.expectedPullRequestNodeId);
          const maxReruns = Math.min(input.maxReruns, MAX_PULL_REQUEST_CI_RERUNS);
          const result = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal) =>
              ci.plan(
                await plan(
                  {
                    ...changeRequestOf(repository, target),
                    maxReruns,
                    ...(input.check === undefined ? {} : { check: input.check }),
                    ...(input.headSha === undefined ? {} : { headSha: input.headSha }),
                  },
                  port,
                  callSignal,
                ),
                { ...input, maxReruns },
              ),
            undefined,
            ci,
          );
          return result.status === "unavailable" ? UNAVAILABLE : result;
        },
        signal,
      ),
    rerunCi: (target, plan, signal) =>
      pluginCall<ForgeCiRerunResult>(
        target.host,
        target.path,
        ["ci.rerun"],
        UNAVAILABLE,
        async (route, repository) => {
          const rerun = route.entry.adapter.rerunCi;
          if (rerun === undefined) return UNAVAILABLE;
          const first = plan.runs[0];
          if (
            !plan.pullRequestNodeId ||
            !first ||
            !first.runId ||
            !Number.isSafeInteger(plan.maxReruns) ||
            plan.runs.length > Math.min(plan.maxReruns, MAX_PULL_REQUEST_CI_RERUNS)
          )
            return { status: "refused", reason: "run-changed" };
          const key = JSON.stringify([route.host, first.runId]);
          if (retrying.has(key)) return { status: "refused", reason: "still-running" };
          retrying.add(key);
          try {
            const ci = new GitlabCiGate(target.number, plan.pullRequestNodeId);
            const result = await callAdapter(
              route,
              repository.path,
              signal,
              (port, callSignal) =>
                rerun(
                  {
                    repository,
                    changeRequest: decodeChangeRequestIdentity({
                      number: target.number,
                      forgeId: plan.pullRequestNodeId,
                    }),
                    plan: {
                      status: "planned",
                      headSha: plan.headSha,
                      runs: plan.runs.map((run) => ({
                        id: `${run.runId}:${run.jobId}:${run.attempt}`,
                        checks: [...run.checks],
                      })),
                    },
                  },
                  port,
                  callSignal,
                ),
              { action: "ci-rerun", number: target.number, plan },
              ci,
            );
            return ci.outcome(plan, result.status === "stale");
          } finally {
            retrying.delete(key);
          }
        },
        signal,
      ),
    summary: (target, signal) =>
      pluginCall(
        target.host,
        target.path,
        ["read"],
        UNAVAILABLE as ForgePullRequestSummaryResult,
        async (route, repository) => {
          const read = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) =>
              summaryFrom(
                await route.entry.adapter.readChangeRequest(
                  {
                    ...changeRequestOf(repository, target),
                    sections: ["description"],
                    maxDiffBytes: 0,
                  },
                  port,
                  callSignal,
                ),
                site,
                repository.path,
                target.number,
              ),
          );
          return read.status === "read" ? read : UNAVAILABLE;
        },
        signal,
      ),
    readContext: (target, signal) =>
      pluginCall(
        target.host,
        target.path,
        ["read"],
        ACTION_UNAVAILABLE as ForgePullRequestActionContextResult,
        async (route, repository) => {
          const read = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) =>
              contextFrom(
                await route.entry.adapter.readChangeRequest(
                  {
                    ...changeRequestOf(repository, target),
                    sections: ["threads"],
                    maxDiffBytes: 0,
                  },
                  port,
                  callSignal,
                ),
                site,
                repository.path,
                target.number,
              ),
          );
          return read.status === "read" ? read : ACTION_UNAVAILABLE;
        },
        signal,
      ),
    comment: (request, signal) =>
      write(
        request,
        ["comment"],
        (adapter) => adapter.comment,
        (repository) => ({ ...changeRequestOf(repository, request), body: request.body }),
        { action: "comment", number: request.number },
        signal,
      ),
    reply: (request, signal) =>
      write(
        request,
        ["comment"],
        (adapter) => adapter.comment,
        (repository) => ({
          ...changeRequestOf(repository, request),
          body: request.body,
          threadId: request.threadId,
        }),
        { action: "reply", number: request.number, threadId: request.threadId },
        signal,
      ),
    resolve: (request, signal) =>
      write(
        request,
        ["thread.resolve"],
        (adapter) => adapter.resolveThread,
        (repository) => ({
          ...changeRequestOf(repository, request),
          threadId: request.threadId,
          resolved: request.resolved,
        }),
        {
          action: "resolve",
          number: request.number,
          threadId: request.threadId,
          resolved: request.resolved,
        },
        signal,
      ),
    review: (request, signal) => {
      const comments = request.comments ?? [];
      return write(
        request,
        [
          "review",
          ...(request.event === "request-changes" ? (["review.request-changes"] as const) : []),
          ...(comments.length > 0 ? (["review.line-comments"] as const) : []),
        ],
        (adapter) => adapter.review,
        (repository) => ({
          ...changeRequestOf(repository, request),
          event: request.event,
          headSha: request.headSha,
          ...(request.body === undefined ? {} : { body: request.body }),
          ...(comments.length === 0
            ? {}
            : {
                comments: comments.map((comment) => ({
                  path: comment.path,
                  side: comment.side === "LEFT" ? ("left" as const) : ("right" as const),
                  line: comment.line,
                  ...(comment.startLine === undefined ? {} : { startLine: comment.startLine }),
                  body: comment.body,
                })),
              }),
        }),
        {
          action: "review",
          number: request.number,
          event: request.event,
          headSha: request.headSha,
          lineComments: comments.length,
          // An approval's body and a request for changes' message are each
          // posted as one general draft before publishing; only a comment
          // review sends its body with the publish.
          generalDraft: request.event !== "comment" && (request.body ?? "").trim() !== "",
        },
        signal,
      );
    },
    unapprove: (target, signal) =>
      write(
        target,
        ["review.unapprove"],
        (adapter) => adapter.unapprove,
        (repository) => changeRequestOf(repository, target),
        { action: "unapprove", number: target.number },
        signal,
      ),
    requestReviewers: (request, signal) =>
      write(
        request,
        ["reviewers"],
        (adapter) => adapter.requestReviewers,
        (repository) => ({
          ...changeRequestOf(repository, request),
          add: request.add,
          remove: request.remove,
        }),
        { action: "reviewers", number: request.number },
        signal,
        "reviewer-not-found",
      ),
    edit: (request, signal) =>
      write(
        request,
        ["change-request.edit"],
        (adapter) => adapter.updateChangeRequest,
        (repository) => ({
          ...changeRequestOf(repository, request),
          change: {
            kind: "edit" as const,
            ...(request.title === undefined ? {} : { title: request.title }),
            ...(request.body === undefined ? {} : { body: request.body }),
          },
        }),
        { action: "edit", number: request.number },
        signal,
      ),
    setDraft: (request, signal) =>
      write(
        request,
        ["change-request.edit"],
        (adapter) => adapter.updateChangeRequest,
        (repository) => ({
          ...changeRequestOf(repository, request),
          change: { kind: "draft" as const, draft: request.draft },
        }),
        { action: "draft", number: request.number },
        signal,
      ),
    setState: (request, signal) =>
      write(
        request,
        ["change-request.edit"],
        (adapter) => adapter.updateChangeRequest,
        (repository) => ({
          ...changeRequestOf(repository, request),
          change: { kind: "state" as const, state: request.state },
        }),
        { action: "state", number: request.number, state: request.state },
        signal,
      ),
    create: async (request, signal) => {
      const head = { host: request.host, path: request.path, headBranch: request.headBranch };
      const before = await locateByHead(head, signal);
      if (before.status === "found") return { ...before, status: "existing" };
      if (before.status !== "none") return ACTION_UNAVAILABLE;
      const created = await write(
        request,
        ["change-request.create"],
        (adapter) => adapter.createChangeRequest,
        (repository) => ({
          repository,
          baseBranch: request.baseBranch,
          headBranch: request.headBranch,
          title: request.title,
          body: request.body,
          draft: request.draft,
        }),
        { action: "create", head: request.headBranch, base: request.baseBranch },
        signal,
      );
      // GitLab answers a create for a branch that already has an open merge
      // request with 409, which reaches here as `invalid` among other
      // refusals; reading the list again tells the two apart.
      if (
        created.status !== "done" &&
        !(created.status === "refused" && created.reason === "invalid")
      ) {
        return created;
      }
      const after = await locateByHead(head, signal);
      if (after.status === "found") {
        return { ...after, status: created.status === "done" ? "created" : "existing" };
      }
      return created.status === "done" ? { status: "unobserved" } : created;
    },
    locateByHead,
    mergeOptions: (target, signal) =>
      pluginCall(
        target.host,
        target.path,
        ["merge"],
        UNAVAILABLE as ForgeMergeOptionsAnswer,
        (route, repository) => readMergeOptions(route, repository, target, signal),
        signal,
      ),
    requiredChecks: (request, signal) =>
      pluginCall(
        request.host,
        request.path,
        ["merge"],
        "unknown" as RequiredChecksState,
        async (route, repository) => {
          const read = await callAdapter(route, repository.path, signal, (port, callSignal) =>
            route.entry.adapter.readChangeRequest(
              { ...changeRequestOf(repository, request), sections: ["checks"], maxDiffBytes: 0 },
              port,
              callSignal,
            ),
          );
          return requiredChecksFrom(read, request.number, request.headSha);
        },
        signal,
      ),
    observe: (target, signal) =>
      pluginCall(
        target.host,
        target.path,
        ["watch"],
        UNAVAILABLE as ForgeObserveAnswer,
        async (route, repository) => {
          const observe = route.entry.adapter.observe;
          if (observe === undefined) return UNAVAILABLE;
          const observed = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, site) =>
              observationFrom(
                await observe(changeRequestOf(repository, target), port, callSignal),
                site,
                repository.path,
                target.number,
              ),
          );
          return observed;
        },
        signal,
      ),
    observeActivity: (target, signal, checksOnly) =>
      pluginCall<ForgeObservation>(
        target.host,
        target.path,
        ["watch"],
        { status: "unavailable", reason: "failed" },
        async (route, repository) => {
          const observe = route.entry.adapter.observe;
          if (observe === undefined || !Number.isSafeInteger(target.number) || target.number <= 0) {
            return { status: "unavailable", reason: "failed" };
          }
          return callAdapter(route, repository.path, signal, async (port, callSignal, site) =>
            activityFrom(
              await observe(
                {
                  ...changeRequestOf(repository, target),
                  activity: true,
                  ...(checksOnly && { checksOnly }),
                },
                port,
                callSignal,
              ),
              site,
              repository,
              target.number,
            ),
          );
        },
        signal,
      ),
    viewerPermissions: (target, signal) =>
      pluginCall(
        target.host,
        target.path,
        ["viewer-permissions"],
        UNAVAILABLE as ForgeViewerPermissionsAnswer,
        async (route, repository) => {
          const read = route.entry.adapter.viewerPermissions;
          if (read === undefined) return UNAVAILABLE;
          const answer: unknown = await callAdapter(
            route,
            repository.path,
            signal,
            (port, callSignal) => read(changeRequestOf(repository, target), port, callSignal),
          );
          if (!isRecord(answer) || answer.status !== "read" || !isRecord(answer.permissions)) {
            return UNAVAILABLE;
          }
          const { merge, approve } = answer.permissions;
          return typeof merge === "boolean" && typeof approve === "boolean"
            ? { status: "read", merge, approve }
            : UNAVAILABLE;
        },
        signal,
      ),
    merge: (request, signal) =>
      pluginCall(
        request.host,
        request.path,
        ["merge"],
        ACTION_UNAVAILABLE as ForgeMergeAnswer,
        async (route, repository) => {
          const merge = route.entry.adapter.merge;
          if (merge === undefined) return ACTION_UNAVAILABLE;
          // The reach comes from this read, not from the adapter: the call
          // may ask to join a train only where the project has one, and
          // rebase only where the forge says it must and no train does it.
          const options = await readMergeOptions(route, repository, request, signal);
          if (options.status !== "read") return ACTION_UNAVAILABLE;
          let rebased = false;
          const answer = await callAdapter(
            route,
            repository.path,
            signal,
            async (port, callSignal, _site, sentWrites) => {
              const merged = await merge(
                {
                  ...changeRequestOf(repository, request),
                  method: request.method,
                  expectedHeadSha: request.headSha,
                },
                port,
                callSignal,
              );
              rebased = sentWrites("rebase") > 0;
              return merged;
            },
            {
              action: "merge",
              number: request.number,
              headSha: request.headSha,
              squash: request.method === "squash",
              autoMerge: options.train,
              rebase: options.rebaseNeeded && !options.train,
            },
          );
          return mergeAnswerFrom(answer, rebased);
        },
        signal,
      ),
    setAutoMerge: (request, signal) =>
      pluginCall(
        request.host,
        request.path,
        ["merge.auto"],
        ACTION_UNAVAILABLE as ForgeAutoMergeAnswer,
        async (route, repository) => {
          const setAutoMerge = route.entry.adapter.setAutoMerge;
          if (setAutoMerge === undefined) return ACTION_UNAVAILABLE;
          const answer = await callAdapter(
            route,
            repository.path,
            signal,
            (port, callSignal) =>
              setAutoMerge(
                {
                  ...changeRequestOf(repository, request),
                  enabled: request.enabled,
                  // Turning it off names no head or method; the seam's
                  // request still carries both, and the adapter reads neither.
                  method: request.enabled ? request.method : "merge",
                  expectedHeadSha: request.enabled ? request.headSha : "",
                },
                port,
                callSignal,
              ),
            request.enabled
              ? {
                  action: "auto-merge",
                  number: request.number,
                  headSha: request.headSha,
                  squash: request.method === "squash",
                }
              : { action: "auto-merge-off", number: request.number },
          );
          return autoMergeAnswerFrom(answer, request.enabled);
        },
        signal,
      ),
    retarget: (request, signal) =>
      write(
        request,
        ["change-request.retarget"],
        (adapter) => adapter.updateChangeRequest,
        (repository) => ({
          ...changeRequestOf(repository, request),
          change: { kind: "retarget" as const, baseBranch: request.baseBranch },
        }),
        { action: "retarget", number: request.number, base: request.baseBranch },
        signal,
      ),
  };

  return {
    pullRequests,
    actions,
    forgeWrites,
    switches,
    viewed,
    githubAvailable: bridge.ports !== undefined,
    supportsPullRequestWait: async (host) => (await resolve(host))?.kind === "github",
    threadScoped: (resolveTarget) => {
      const ports = bridge.ports;
      if (ports === undefined) return UNAVAILABLE_THREAD_PORT;
      // The target is resolved once per call, where `gh` resolves it today. A
      // target on a host GitHub does not answer for reaches `gh` as no target,
      // so it answers `invalid-target` without a forge call.
      const routedTarget: DeliveryTargetResolver = async (threadId, checkoutId) => {
        const target = await resolveTarget(threadId, checkoutId);
        if (target === undefined) return undefined;
        return (await resolve(target.host))?.kind === "github" ? target : undefined;
      };
      const withThread = async <T>(
        input: {
          readonly threadId: Parameters<DeliveryTargetResolver>[0];
          readonly checkoutId?: Parameters<DeliveryTargetResolver>[1];
        },
        signal: AbortSignal,
        run: (port: ReturnType<GithubForgeBridgePorts["threadPort"]>) => Promise<T>,
      ): Promise<T> => {
        const target = await routedTarget(input.threadId, input.checkoutId).catch(() => undefined);
        const projectId = bridge.threadProject?.(input.threadId);
        const invalid = () => run(ports.threadPort(async () => undefined));
        if (!target || (bridge.threadProject && !projectId)) return invalid();
        if (!bridge.withProject || !projectId) return run(ports.threadPort(async () => target));
        const result = await bridge.withProject<T | undefined>(
          projectId,
          target.host,
          signal,
          (scoped) => run(scoped.threadPort(async () => target)),
          () => undefined,
        );
        return result ?? invalid();
      };
      return {
        ensure: (input, signal) => withThread(input, signal, (port) => port.ensure(input, signal)),
        update: (input, signal) => withThread(input, signal, (port) => port.update(input, signal)),
        observeReview: (input, signal) =>
          withThread(input, signal, (port) => port.observeReview(input, signal)),
        locate: (threadId, state, signal, checkoutId) =>
          withThread({ threadId, checkoutId }, signal, (port) =>
            port.locate(threadId, state, signal, checkoutId),
          ),
        actions: {
          defaultBranch: async (input, signal) => {
            const target = await routedTarget(input.threadId, input.checkoutId);
            const projectId = bridge.threadProject?.(input.threadId);
            const [owner, name, ...rest] = target?.baseRepository.split("/") ?? [];
            return target === undefined ||
              (bridge.threadProject !== undefined && projectId === undefined) ||
              owner === undefined ||
              name === undefined ||
              rest.length > 0
              ? undefined
              : actions.defaultBranch(
                  { ...(projectId && { projectId }), host: target.host, owner, name },
                  signal,
                );
          },
          editLabels: actions.editLabels,
          comment: actions.comment,
          replyToReviewThread: actions.replyToReviewThread,
          ownComments: actions.ownComments,
          retarget: actions.retarget,
          setState: actions.setState,
          summary: actions.summary,
          requiredChecks: actions.requiredChecks,
          merge: pullRequests.mergeByIdentity,
        },
      };
    },
  };
}

function decodedHost(host: string): ForgeHost | undefined {
  try {
    return decodeForgeHost(host);
  } catch {
    return undefined;
  }
}

function repositoryOf(route: Extract<Route, { kind: "plugin" }>, path: string) {
  try {
    return {
      forge: decodeForgeKind(String(route.entry.adapter.forge)),
      host: route.host,
      path: decodeForgeRepositoryPath(path),
    };
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_TEXT = 4_096;

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;
}

function oneOf<T extends string>(value: unknown, allowed: ReadonlyArray<T>): T | undefined {
  return allowed.find((item) => item === value);
}

/**
 * Where one adapter call's requests went: the forge's origin and subfolder,
 * from the host-held sign-in, or `https://HOST` without one.
 */
interface ForgeSite {
  readonly viewerAccount?: NonNullable<ForgeRequestCredential["viewerAccount"]>;
  readonly viewerLogin?: () => Promise<string | undefined>;
  readonly origin: string;
  readonly prefix: string;
}

type WriteCall<Q> = (
  request: Q,
  port: ForgeHostPort,
  signal: AbortSignal,
) => Promise<ForgeWriteResult>;

type ActionRefusal = Extract<
  ForgePullRequestActionResult,
  { readonly status: "refused" }
>["reason"];

/**
 * Open change requests read to find one by its head. The adapter is asked for
 * that head branch only, so the cap counts that branch's change requests
 * (forks' included), not the repository's: a repository with a hundred newer
 * open change requests still finds the branch's own.
 */
const LOCATE_LIMIT = 100;

/**
 * An adapter's write answer as the services read it. The host does not trust
 * the adapter's shape: anything else is unavailable. A forge that refuses the
 * person's role, or did not record all of a review, answers `failed`: the
 * effect is not what was asked, and the person refreshes to see what landed.
 * A missing thing is `notFound`, which names an unknown reviewer on a
 * reviewer request.
 */
function actionResultFrom(result: unknown, notFound: ActionRefusal): ForgePullRequestActionResult {
  if (!isRecord(result)) return ACTION_UNAVAILABLE;
  switch (result.status) {
    case "done":
      return { status: "done" };
    case "stale":
      return { status: "refused", reason: "stale" };
    case "refused": {
      switch (result.reason) {
        case "invalid":
        case "not-open":
        case "not-closed":
        case "merged":
        case "failed":
          return { status: "refused", reason: result.reason };
        case "own-change-request":
          return { status: "refused", reason: "own-pull-request" };
        case "not-found":
          return { status: "refused", reason: notFound };
        case "not-allowed":
          return { status: "refused", reason: "failed" };
        default:
          return ACTION_UNAVAILABLE;
      }
    }
    case "unavailable":
      // The adapter was asked, so the action is offered: GitLab is what is missing.
      switch (result.reason) {
        case "signed-out":
          return { status: "unavailable", reason: "unauthenticated" };
        case "forbidden":
        case "not-found":
          return { status: "refused", reason: "failed" };
        default:
          return { status: "unavailable", reason: "disconnected" };
      }
    default:
      return ACTION_UNAVAILABLE;
  }
}

/**
 * A merge answer as the GitLab module reads it. The host does not trust the
 * adapter's shape: anything it does not know is unavailable, and a forge
 * that refuses this person is `not-allowed`, so the caller can say so.
 */
function mergeAnswerFrom(result: unknown, rebased: boolean): ForgeMergeAnswer {
  if (!isRecord(result)) return ACTION_UNAVAILABLE;
  switch (result.status) {
    case "merged":
      return text(result.mergeCommit)
        ? { status: "merged", mergeCommit: result.mergeCommit }
        : { status: "merged" };
    case "queued": {
      const queue = queueFrom(result.queue);
      return queue === undefined ? ACTION_UNAVAILABLE : { status: "queued", queue };
    }
    case "stale":
      return text(result.currentHeadSha)
        ? { status: "stale", currentHeadSha: result.currentHeadSha, rebased }
        : ACTION_UNAVAILABLE;
    default:
      return mergeRefusalFrom(result);
  }
}

function autoMergeAnswerFrom(result: unknown, enabled: boolean): ForgeAutoMergeAnswer {
  if (!isRecord(result)) return ACTION_UNAVAILABLE;
  switch (result.status) {
    case "enabled":
      return enabled ? { status: "enabled" } : ACTION_UNAVAILABLE;
    case "disabled":
      return enabled ? ACTION_UNAVAILABLE : { status: "disabled" };
    // The forge merged at once rather than waiting.
    case "done":
      return enabled ? { status: "merged" } : ACTION_UNAVAILABLE;
    case "queued": {
      const queue = enabled ? queueFrom(result.queue) : undefined;
      return queue === undefined ? ACTION_UNAVAILABLE : { status: "queued", queue };
    }
    case "stale":
      return text(result.currentHeadSha)
        ? { status: "stale", currentHeadSha: result.currentHeadSha }
        : ACTION_UNAVAILABLE;
    default:
      return mergeRefusalFrom(result);
  }
}

function mergeRefusalFrom(
  result: Readonly<Record<string, unknown>>,
):
  | { readonly status: "refused"; readonly reason: ForgeMergeRefusal }
  | { readonly status: "unavailable"; readonly reason: "unauthenticated" | "unavailable" } {
  if (result.status === "refused") {
    switch (result.reason) {
      case "invalid":
        return { status: "refused", reason: "not-mergeable" };
      case "not-open":
      case "merged":
        return { status: "refused", reason: "not-open" };
      case "failed":
        return { status: "refused", reason: "failed" };
      case "not-allowed":
        return { status: "refused", reason: "not-allowed" };
      default:
        return ACTION_UNAVAILABLE;
    }
  }
  if (result.status === "unavailable") {
    return result.reason === "signed-out"
      ? { status: "unavailable", reason: "unauthenticated" }
      : result.reason === "forbidden"
        ? { status: "refused", reason: "not-allowed" }
        : ACTION_UNAVAILABLE;
  }
  return ACTION_UNAVAILABLE;
}

function queueFrom(value: unknown): ForgeMergeQueueState | undefined {
  if (!isRecord(value)) return undefined;
  const kind = oneOf(value.kind, ["merge-queue", "merge-train"] as const);
  if (kind === undefined) return undefined;
  const position = value.position;
  return typeof position === "number" && Number.isSafeInteger(position) && position > 0
    ? { kind, position }
    : { kind };
}

/** The read that fixes a merge's reach, or unavailable when any part is missing. */
function mergeOptionsFrom(
  result: ForgeChangeRequestResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  number: number,
): ForgeMergeOptionsAnswer {
  const answer: unknown = result;
  if (!isRecord(answer) || answer.status !== "read") return UNAVAILABLE;
  const row = activeRowFrom(answer.changeRequest, site, path);
  const methods = Array.isArray(answer.mergeMethods)
    ? (answer.mergeMethods as ReadonlyArray<unknown>).flatMap((method) => {
        const known = oneOf(method, ["merge", "squash", "rebase"] as const);
        return known === undefined ? [] : [known];
      })
    : [];
  if (
    row === undefined ||
    row.number !== number ||
    row.headSha === undefined ||
    methods.length === 0 ||
    typeof answer.rebaseNeeded !== "boolean" ||
    typeof answer.train !== "boolean"
  ) {
    return UNAVAILABLE;
  }
  const changeRequest = isRecord(answer.changeRequest) ? answer.changeRequest : {};
  return {
    status: "read",
    state: row.state,
    headSha: row.headSha,
    baseBranch: row.baseBranch,
    methods: [...new Set(methods)],
    // A missing source project is not evidence that the branch belongs to us.
    rebaseNeeded: answer.rebaseNeeded && changeRequest.crossRepository === false,
    train: answer.train,
    queued: queueFrom(changeRequest.queue) !== undefined,
  };
}

/**
 * Required checks folded as GitHub's are: none read is `unknown`, an empty
 * list `none`, then failing over pending over passing. A check the host
 * cannot read, or a read of another head, is `unknown`, never passing.
 */
function requiredChecksFrom(result: unknown, number: number, headSha: string): RequiredChecksState {
  if (!isRecord(result) || result.status !== "read" || !isRecord(result.changeRequest)) {
    return "unknown";
  }
  if (result.changeRequest.number !== number || result.changeRequest.headSha !== headSha) {
    return "unknown";
  }
  if (!Array.isArray(result.checks)) return "unknown";
  let state: RequiredChecksState = result.checks.length === 0 ? "none" : "passing";
  for (const check of result.checks as ReadonlyArray<unknown>) {
    const checkState = isRecord(check) ? oneOf(check.state, CHECK_STATES) : undefined;
    if (!isRecord(check) || checkState === undefined || typeof check.required !== "boolean") {
      return "unknown";
    }
    if (!check.required) continue;
    if (checkState === "failed" || checkState === "cancelled") state = "failing";
    else if (
      (checkState === "pending" || checkState === "awaiting-approval") &&
      state !== "failing"
    ) {
      state = "pending";
    }
  }
  return state;
}

function observationFrom(
  result: unknown,
  site: ForgeSite,
  path: string,
  number: number,
): ForgeObserveAnswer {
  if (isRecord(result) && result.status === "unavailable" && result.reason === "rate-limited") {
    const seconds = result.retryAfterSeconds;
    return {
      status: "unavailable",
      reason: "rate-limited",
      ...(typeof seconds === "number" &&
        Number.isSafeInteger(seconds) &&
        seconds > 0 && { retryAfterSeconds: seconds }),
    };
  }
  if (!isRecord(result) || result.status !== "observed" || typeof result.autoMerge !== "boolean") {
    return UNAVAILABLE;
  }
  const row = activeRowFrom(result.changeRequest, site, path);
  if (row === undefined || row.number !== number) return UNAVAILABLE;
  const changeRequest = isRecord(result.changeRequest) ? result.changeRequest : {};
  return {
    status: "observed",
    state: row.state,
    ...(row.headSha === undefined ? {} : { headSha: row.headSha }),
    autoMerge: result.autoMerge,
    queued: queueFrom(changeRequest.queue) !== undefined,
  };
}

/** Keep the evidence for the switch service, including unknowns, without
 * accepting a different repository, change request or incomplete identity. */
async function activityFrom(
  observed: ForgeObservation,
  site: ForgeSite,
  repository: ForgeRepositoryCoordinates,
  number: number,
): Promise<ForgeObservation> {
  const malformed = { status: "unavailable", reason: "malformed" } as const;
  if (observed.status === "unavailable") return observed;
  const { changeRequest, activity, checks, unresolvedThreads } = observed;
  const row = activeRowFrom(changeRequest, site, repository.path);
  if (
    observed.status !== "observed" ||
    row === undefined ||
    row.number !== number ||
    typeof observed.autoMerge !== "boolean" ||
    !["none", "pending", "approved", "changes-requested"].includes(observed.reviewDecision) ||
    (changeRequest.labels !== undefined &&
      (!Array.isArray(changeRequest.labels) ||
        !changeRequest.labels.every((label) => typeof label === "string"))) ||
    (changeRequest.queue !== undefined && queueFrom(changeRequest.queue) === undefined)
  )
    return malformed;
  if (String(repository.forge) === "gitlab") {
    const { forgeId } = changeRequest;
    if (
      typeof forgeId !== "string" ||
      !/^[1-9]\d*$/.test(forgeId) ||
      !Number.isSafeInteger(Number(forgeId)) ||
      asciiLowerCase(new URL(row.url).pathname.slice(site.prefix.length)) !==
        asciiLowerCase(`/${repository.path}/-/merge_requests/${number}`)
    )
      return malformed;
  }
  if (
    !Array.isArray(checks) ||
    checks.length > MAX_CODE_PULL_REQUEST_REVIEW_ITEMS ||
    !checks.every(
      (check) =>
        text(check?.name) &&
        CHECK_STATES.includes(check.state) &&
        typeof check.required === "boolean",
    ) ||
    !Array.isArray(unresolvedThreads) ||
    !unresolvedThreads.every(
      (thread) =>
        text(thread?.id) &&
        thread.resolved === false &&
        typeof thread.outdated === "boolean" &&
        typeof thread.author === "string" &&
        typeof thread.excerpt === "string",
    )
  )
    return malformed;
  if (activity === undefined) return observed;
  const event = (item: { readonly id: string; readonly at: string }) =>
    text(item?.id) && utcTimestamp(item.at) !== undefined;
  if (
    !Array.isArray(activity.comments) ||
    activity.comments.length > 100 ||
    !activity.comments.every(
      (comment) =>
        event(comment) &&
        typeof comment.body === "string" &&
        typeof comment.author === "string" &&
        ["outside", "bot", "member"].includes(comment.authorRole),
    ) ||
    !Array.isArray(activity.queueRemovals) ||
    !activity.queueRemovals.every(
      (item) => event(item) && (item.reason === undefined || typeof item.reason === "string"),
    ) ||
    (activity.queueEnqueues !== undefined &&
      (!Array.isArray(activity.queueEnqueues) || !activity.queueEnqueues.every(event))) ||
    (activity.mergeBlockers !== undefined && !Array.isArray(activity.mergeBlockers)) ||
    typeof activity.complete !== "boolean" ||
    typeof activity.behind !== "boolean" ||
    typeof activity.workflowApproval !== "boolean" ||
    (activity.complete &&
      (activity.checksComplete !== true ||
        activity.reviewComplete !== true ||
        activity.discussionsComplete !== true ||
        row.headSha === undefined ||
        changeRequest.review !== observed.reviewDecision))
  )
    return malformed;
  // The project-scoped plugin cannot read the account endpoint. Compare with
  // the host's current login, never with a name provided by the adapter.
  const feedback = activity.comments.length > 0 || unresolvedThreads.length > 0;
  const viewer = feedback && site.viewerLogin ? await site.viewerLogin() : undefined;
  if (feedback && !viewer) return { status: "unavailable", reason: "failed" };
  const own = (author: string) =>
    viewer !== undefined && asciiLowerCase(author) === asciiLowerCase(viewer);
  return {
    ...observed,
    unresolvedThreads: unresolvedThreads.map((thread) => ({
      ...thread,
      ...(own(thread.author) && { authorRole: "outside" as const }),
      excerpt: boundedText(thread.excerpt, 2048),
    })),
    activity: {
      ...activity,
      comments: activity.comments
        .filter((comment) => !own(comment.author))
        .map((comment) => ({
          ...comment,
          body: boundedText(comment.body, 2048),
        })),
      queueRemovals: activity.queueRemovals.map((note) => ({
        ...note,
        ...(note.reason && { reason: boundedText(note.reason, 2048) }),
      })),
    },
  };
}

/** A change request's read as the summary a write checks first, or unavailable. */
function summaryFrom(
  result: ForgeChangeRequestResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  number: number,
): ForgePullRequestSummaryResult {
  const answer: unknown = result;
  if (!isRecord(answer) || answer.status !== "read") return UNAVAILABLE;
  const row = activeRowFrom(answer.changeRequest, site, path);
  if (row === undefined || row.number !== number || row.headSha === undefined) return UNAVAILABLE;
  return {
    status: "read",
    title: row.title,
    url: row.url,
    ...(row.pullRequestNodeId && { pullRequestNodeId: row.pullRequestNodeId }),
    state: row.state,
    headBranch: row.headBranch,
    baseBranch: row.baseBranch,
    headSha: row.headSha,
    crossRepository: row.crossRepository,
    // Hashed as GitHub's summary hashes its body, so an edit checks the
    // description the person read the same way on both forges.
    ...(typeof answer.body === "string"
      ? { bodySha256: createHash("sha256").update(answer.body, "utf8").digest("hex") }
      : {}),
    updatedAt: row.updatedAt,
    mergeability: row.mergeability,
  };
}

/**
 * A change request's discussions as the threads a reply or resolve can name.
 * A forge has no labels here, and no reviewer list a person picks from.
 */
function contextFrom(
  result: ForgeChangeRequestResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  number: number,
): ForgePullRequestActionContextResult {
  const answer: unknown = result;
  if (!isRecord(answer) || answer.status !== "read" || !Array.isArray(answer.threads)) {
    return ACTION_UNAVAILABLE;
  }
  const row = activeRowFrom(answer.changeRequest, site, path);
  if (row === undefined || row.number !== number) return ACTION_UNAVAILABLE;
  const reviewThreads: Array<
    Extract<
      ForgePullRequestActionContextResult,
      { readonly status: "read" }
    >["reviewThreads"][number]
  > = [];
  for (const item of answer.threads as ReadonlyArray<unknown>) {
    if (!isRecord(item) || typeof item.id !== "string" || !THREAD_ID.test(item.id)) continue;
    reviewThreads.push({
      id: item.id,
      resolved: item.resolved === true,
      outdated: item.outdated === true,
      path: typeof item.path === "string" ? boundedText(item.path, 1_024) : "",
      author: typeof item.author === "string" ? boundedText(item.author, 255) : "",
      excerpt: typeof item.excerpt === "string" ? boundedText(item.excerpt, 400) : "",
    });
    if (reviewThreads.length === MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_THREADS) break;
  }
  return { status: "read", labels: [], repositoryLabels: [], reviewThreads };
}

/** A discussion id a reply or resolve may put in a path: letters and digits only. */
const THREAD_ID = /^[0-9A-Za-z]{1,64}$/;

/** The one open change request on `headBranch` in the repository itself, from a listing. */
function locatedFrom(
  result: ForgeListResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  headBranch: string,
): ForgeLocateAnswer {
  const answer: unknown = result;
  if (!isRecord(answer) || answer.status !== "listed" || !Array.isArray(answer.changeRequests)) {
    return { status: "unavailable" };
  }
  const found: Array<Extract<ForgeLocateAnswer, { readonly status: "found" }>> = [];
  for (const item of answer.changeRequests as ReadonlyArray<unknown>) {
    const row = activeRowFrom(item, site, path);
    if (row === undefined || row.state !== "open" || row.crossRepository) continue;
    if (row.headBranch !== headBranch) continue;
    const forgeId = isRecord(item) ? boundedLine(item.forgeId, 128) : undefined;
    found.push({
      status: "found",
      number: row.number,
      url: row.url,
      ...(forgeId === undefined ? {} : { forgeId }),
      baseBranch: row.baseBranch,
    });
  }
  const [only] = found;
  if (only === undefined) return { status: "none" };
  return found.length === 1 ? only : { status: "ambiguous" };
}

function decimalId(value: unknown): value is string {
  return (
    typeof value === "string" && /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value))
  );
}

/**
 * The public list has no target project ID. Check it on the actual responses
 * before accepting the adapter's window, including after a path is reused.
 */
function routinePort(port: ForgeHostPort, site: ForgeSite, path: string, active: () => boolean) {
  const base = `/api/v4/projects/${encodeURIComponent(path)}`;
  const ids: string[] = [];
  let projectId: string | undefined;
  let listed = false;
  const checked: ForgeHostPort = {
    ...port,
    fetch: async (request) => {
      const project = projectId === undefined;
      if (
        !active() ||
        request.method !== "GET" ||
        new URL(request.url).pathname !== (project ? base : `${base}/merge_requests`)
      ) {
        return new Response(null, { status: 403 });
      }
      const response = await port.fetch(request);
      if (!active() || response.status !== 200) return response;
      const data: unknown = await response.clone().json();
      if (project) {
        if (
          !isRecord(data) ||
          typeof data.id !== "number" ||
          !Number.isSafeInteger(data.id) ||
          data.id < 1
        )
          return new Response(null, { status: 422 });
        if (data.web_url !== undefined) {
          if (typeof data.web_url !== "string") return new Response(null, { status: 422 });
          const link = new URL(data.web_url);
          if (
            link.origin !== site.origin ||
            link.username ||
            link.password ||
            !link.pathname.startsWith(`${site.prefix}/`) ||
            asciiLowerCase(link.pathname.slice(site.prefix.length)) !== asciiLowerCase(`/${path}`)
          )
            return new Response(null, { status: 422 });
        }
        projectId = String(data.id);
      } else {
        if (!Array.isArray(data)) return new Response(null, { status: 422 });
        for (const row of data as ReadonlyArray<unknown>) {
          if (!isRecord(row) || row.target_project_id !== Number(projectId))
            return new Response(null, { status: 422 });
          ids.push(String(row.id));
        }
        listed = true;
      }
      return response;
    },
  };
  return {
    port: checked,
    ids,
    get projectId() {
      return projectId;
    },
    get listed() {
      return listed;
    },
  };
}

function routineTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || (!UTC_TIMESTAMP.test(value) && !OFFSET_TIMESTAMP.test(value)))
    return undefined;
  const instant = Date.parse(value);
  // Date.parse normalizes e.g. 30 February into March.
  if (
    !Number.isFinite(instant) ||
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    return undefined;
  return new Date(instant).toISOString();
}

function routineRows(
  items: ReadonlyArray<ForgeChangeRequest>,
  ids: ReadonlyArray<string>,
  site: ForgeSite,
  path: string,
): ReadonlyArray<ForgeChangeRequest> | undefined {
  const rows: ForgeChangeRequest[] = [];
  const numbers = new Set<number>();
  const seen = new Set<string>();
  let previous: string | undefined;
  for (const item of items) {
    const row = activeRowFrom(item, site, path);
    if (!row) return undefined;
    const createdAt = routineTimestamp(item.createdAt);
    const updatedAt = routineTimestamp(item.updatedAt);
    const link = new URL(row.url);
    if (
      !createdAt ||
      !updatedAt ||
      (previous && previous < createdAt) ||
      !decimalId(item.forgeId) ||
      item.forgeId !== ids[rows.length] ||
      seen.has(item.forgeId) ||
      numbers.has(row.number) ||
      asciiLowerCase(link.pathname.slice(site.prefix.length)) !==
        asciiLowerCase(`/${path}/-/merge_requests/${row.number}`) ||
      typeof item.body !== "string" ||
      !Array.isArray(item.labels) ||
      !item.labels.every((label) => typeof label === "string" && label.trim()) ||
      (item.crossRepository !== undefined && typeof item.crossRepository !== "boolean")
    )
      return undefined;
    previous = createdAt;
    seen.add(item.forgeId);
    numbers.add(row.number);
    rows.push({
      number: row.number,
      forgeId: item.forgeId,
      url: link.origin + link.pathname,
      state: row.state,
      draft: row.draft,
      title: item.title,
      author: row.author,
      baseBranch: row.baseBranch,
      headBranch: row.headBranch,
      ...(item.crossRepository !== undefined && { crossRepository: item.crossRepository }),
      createdAt,
      updatedAt,
      labels: [...item.labels],
      body: item.body,
    });
  }
  return rows;
}

function reviewUnavailable(reason: unknown): ForgePullRequestReviewResult {
  return reason === "signed-out" ? { status: "unauthorized", signedOut: true } : UNAVAILABLE;
}

/** A refused or failed listing as the services read it. */
function listUnavailable(answer: {
  readonly reason?: unknown;
  readonly retryAfterSeconds?: unknown;
}): ForgeActivePullRequestListResult {
  const retry = answer.retryAfterSeconds;
  switch (answer.reason) {
    case "signed-out":
      return { status: "unauthorized", signedOut: true };
    case "forbidden":
      return { status: "unauthorized" };
    case "rate-limited":
      return typeof retry === "number" && Number.isSafeInteger(retry) && retry > 0
        ? { status: "rate-limited", retryAfterSeconds: retry }
        : { status: "rate-limited" };
    case "timeout":
      return { status: "timeout" };
    case "malformed":
      return { status: "malformed" };
    default:
      return { status: "disconnected" };
  }
}

/**
 * An adapter's listing as the services read it. The host does not trust the
 * adapter's shapes: a malformed answer is `malformed`, and a row is dropped
 * unless its link is on the call's forge origin, under its subfolder, and
 * inside the repository. The origin is the one the sign-in checked against
 * the Project's host, so a GitLab served from a subfolder or over plain http
 * keeps its rows while another host's links are still dropped.
 */
function activeListFrom(
  result: ForgeListResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  limit: number,
): ForgeActivePullRequestListResult {
  const answer: unknown = result;
  if (!isRecord(answer)) return { status: "malformed" };
  if (answer.status === "unavailable") return listUnavailable(answer);
  if (answer.status !== "listed" || !Array.isArray(answer.changeRequests)) {
    return { status: "malformed" };
  }
  const rows: ForgeActivePullRequestRow[] = [];
  for (const item of answer.changeRequests as ReadonlyArray<unknown>) {
    const row = activeRowFrom(item, site, path);
    if (row !== undefined) rows.push(row);
    if (rows.length === limit) break;
  }
  return { status: "ok", rows };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `value` cut to at most `maxBytes` UTF-8 bytes, never inside a character. */
function clampBytes(value: string, maxBytes: number): string {
  const bytes = encoder.encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  return decoder.decode(bytes.subarray(0, maxBytes)).replace(/�+$/u, "");
}

/** `value` trimmed, when it is then 1 to `maxBytes` bytes with no NUL; else undefined. */
function boundedLine(value: unknown, maxBytes: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 &&
    !trimmed.includes("\0") &&
    encoder.encode(trimmed).byteLength <= maxBytes
    ? trimmed
    : undefined;
}

/** Text a detail field holds: NUL removed, cut to `maxBytes`. */
function boundedText(value: string, maxBytes: number): string {
  return clampBytes(value.replaceAll("\0", ""), maxBytes);
}

/** A branch name the Pull requests views accept: no whitespace and no `..`. */
function branchName(value: unknown): string | undefined {
  const branch = boundedLine(value, 255);
  return branch !== undefined && branch === value && !/\s/.test(branch) && !branch.includes("..")
    ? branch
    : undefined;
}

const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const OFFSET_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?[+-]\d{2}:\d{2}$/;

/**
 * A forge timestamp as the views store it, in UTC ending in `Z`. A
 * self-managed GitLab may answer in its own zone (`+01:00`); that is the same
 * instant, so it is converted. Anything else is not a time.
 */
function utcTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (UTC_TIMESTAMP.test(value)) return value;
  if (!OFFSET_TIMESTAMP.test(value)) return undefined;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? new Date(instant).toISOString() : undefined;
}

/** Reviewers as a row holds them: unique ignoring case, each a short line, at most 32. */
function reviewRequests(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const logins: string[] = [];
  for (const item of value as ReadonlyArray<unknown>) {
    const login = boundedLine(item, 128);
    if (login === undefined || seen.has(login.toLowerCase())) continue;
    seen.add(login.toLowerCase());
    logins.push(login);
    if (logins.length === MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_REQUESTS) break;
  }
  return logins;
}

/**
 * One listed change request as a row the Pull requests views accept. A
 * plugin's title is cut to the views' 256 bytes, as `gh`'s is; a row whose
 * author, branches or update time the views would refuse is dropped, so one
 * odd merge request cannot fail the whole view.
 */
function activeRowFrom(
  item: unknown,
  site: ForgeSite,
  path: string,
): ForgeActivePullRequestRow | undefined {
  if (!isRecord(item)) return undefined;
  const { number, url } = item;
  const state = oneOf(item.state, ["open", "merged", "closed"] as const);
  const title =
    typeof item.title === "string" ? clampBytes(item.title.replaceAll("\0", ""), 256).trim() : "";
  const author = boundedLine(item.author, 128);
  const baseBranch = branchName(item.baseBranch);
  const headBranch = branchName(item.headBranch);
  const updatedAt = utcTimestamp(item.updatedAt);
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    !text(url) ||
    title.length === 0 ||
    author === undefined ||
    baseBranch === undefined ||
    headBranch === undefined ||
    updatedAt === undefined ||
    typeof item.draft !== "boolean" ||
    state === undefined
  ) {
    return undefined;
  }
  let link: URL;
  try {
    link = new URL(url);
  } catch {
    return undefined;
  }
  if (
    link.origin !== site.origin ||
    link.username !== "" ||
    link.password !== "" ||
    // The subfolder matches exactly, as the host port's API paths do; the
    // repository path ignores ASCII case, as forges compare it.
    !link.pathname.startsWith(`${site.prefix}/`) ||
    !asciiLowerCase(link.pathname.slice(site.prefix.length)).startsWith(`/${asciiLowerCase(path)}/`)
  ) {
    return undefined;
  }
  const headSha = boundedLine(item.headSha, 64);
  const createdAt = utcTimestamp(item.createdAt);
  return {
    number,
    title,
    draft: item.draft,
    ...(typeof item.forgeId === "string" &&
      /^[1-9]\d*$/u.test(item.forgeId) &&
      Number.isSafeInteger(Number(item.forgeId)) && { pullRequestNodeId: item.forgeId }),
    state,
    mergeability: oneOf(item.mergeability, ["mergeable", "conflicting"] as const) ?? "unknown",
    author,
    baseBranch,
    headBranch,
    ...(headSha === undefined ? {} : { headSha }),
    updatedAt,
    ...(createdAt === undefined ? {} : { createdAt }),
    url,
    checks: oneOf(item.checks, ["pending", "passing", "failing"] as const) ?? "unknown",
    review:
      oneOf(item.review, ["none", "pending", "approved", "changes-requested"] as const) ??
      "unknown",
    reviewRequestedFrom: reviewRequests(item.reviewRequestedFrom),
    // Empty is "not read" here: the service leaves an empty list off the row.
    failingChecks: [],
    crossRepository: item.crossRepository === true,
  };
}

/** One check a plugin reported, as the host reads it. */
interface RoutedCheck {
  readonly name: string;
  readonly state: ForgeCheckState;
  readonly required: boolean;
  readonly url?: string;
}

const CHECK_STATES: ReadonlyArray<ForgeCheckState> = [
  "pending",
  "awaiting-approval",
  "passed",
  "failed",
  "skipped",
  "cancelled",
];

/** The checks of a change-request read, or undefined when they were not read. */
function checksFrom(result: unknown): ReadonlyArray<RoutedCheck> | undefined {
  if (!isRecord(result) || result.status !== "read" || !Array.isArray(result.checks)) {
    return undefined;
  }
  const checks: RoutedCheck[] = [];
  for (const item of result.checks as ReadonlyArray<unknown>) {
    if (!isRecord(item)) continue;
    const name =
      typeof item.name === "string" ? clampBytes(item.name.replaceAll("\0", ""), 512).trim() : "";
    const state = oneOf(item.state, CHECK_STATES);
    if (name.length === 0 || state === undefined) continue;
    const url = httpsUrl(item.url);
    checks.push({
      name,
      state,
      required: item.required !== false,
      ...(url === undefined ? {} : { url }),
    });
  }
  return checks;
}

function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2_048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === ""
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A check's state in a review: a failed job that may fail does not hold the
 * merge request back, so it reads neutral, as a skipped one does; a cancelled
 * job did not pass, so it reads as a failure; a manual job is still waiting.
 */
function reviewCheckState(check: RoutedCheck): PullRequestCheckItem["state"] {
  switch (check.state) {
    case "passed":
      return "success";
    case "failed":
      return check.required ? "failure" : "neutral";
    case "cancelled":
      return "failure";
    case "skipped":
      return "neutral";
    case "pending":
    case "awaiting-approval":
      return "pending";
  }
}

const CHECK_PRIORITY: Readonly<Record<PullRequestCheckItem["state"], number>> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

/** A check as a list row or a review carries it. */
interface CheckItem {
  readonly name: string;
  readonly state: PullRequestCheckItem["state"];
  readonly detailsUrl?: string;
}

function checkItems(checks: ReadonlyArray<RoutedCheck>): ReadonlyArray<CheckItem> {
  return checks.map((check) => ({
    name: check.name,
    state: reviewCheckState(check),
    ...(check.url === undefined ? {} : { detailsUrl: check.url }),
  }));
}

/** Passed out of counted: a neutral check neither passes nor holds a merge back. */
function countChecks(items: ReadonlyArray<CheckItem>): PullRequestCheckCounts | undefined {
  let passed = 0;
  let total = 0;
  for (const item of items) {
    if (item.state === "success") passed += 1;
    else if (item.state !== "failure" && item.state !== "pending") continue;
    total += 1;
  }
  return total === 0
    ? undefined
    : {
        passed: Math.min(passed, MAX_PULL_REQUEST_CHECK_COUNT),
        total: Math.min(total, MAX_PULL_REQUEST_CHECK_COUNT),
      };
}

/** A failing row's checks as the list carries them: failed required jobs, runs and counts. */
function listCheckFacts(
  checks: ReadonlyArray<RoutedCheck>,
): Pick<
  ForgeActivePullRequestRow,
  "failingChecks" | "checkRuns" | "checkRunsTruncated" | "checkCounts"
> {
  const items = [...checkItems(checks)].sort(
    (left, right) =>
      CHECK_PRIORITY[left.state] - CHECK_PRIORITY[right.state] ||
      left.name.localeCompare(right.name),
  );
  const counts = countChecks(items);
  return {
    failingChecks: checks
      .filter((check) => check.state === "failed" && check.required)
      .slice(0, MAX_CODE_PROJECT_PULL_REQUEST_FAILING_CHECKS)
      .map((check) => ({ name: check.name })),
    ...(items.length === 0 ? {} : { checkRuns: items.slice(0, MAX_PULL_REQUEST_CHECK_RUNS) }),
    ...(items.length > MAX_PULL_REQUEST_CHECK_RUNS ? { checkRunsTruncated: true } : {}),
    ...(counts === undefined ? {} : { checkCounts: counts }),
  };
}

/**
 * `diff` cut to `maxBytes` at the last whole line. `cut` says whether
 * anything was left out.
 */
function boundedDiff(
  diff: string,
  maxBytes: number,
): { readonly text: string; readonly cut: boolean } {
  const clean = diff.replaceAll("\0", "");
  const bounded = clampBytes(clean, maxBytes);
  if (bounded.length === clean.length) return { text: clean, cut: clean !== diff };
  const lastLine = bounded.lastIndexOf("\n");
  return { text: lastLine < 0 ? "" : bounded.slice(0, lastLine + 1), cut: true };
}

/** Added and deleted lines per file of a unified diff, keyed by the new path. */
function diffLineCounts(
  diff: string,
): ReadonlyMap<string, { readonly additions: number; readonly deletions: number }> {
  const counts = new Map<string, { additions: number; deletions: number }>();
  let current: { additions: number; deletions: number } | undefined;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const marker = line.lastIndexOf(" b/");
      current = { additions: 0, deletions: 0 };
      if (marker >= 0) counts.set(line.slice(marker + 3), current);
      inHunk = false;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && current !== undefined) {
      if (line.startsWith("+")) current.additions += 1;
      else if (line.startsWith("-")) current.deletions += 1;
    }
  }
  return counts;
}

/**
 * A plugin's change-request read as a review. The host does not trust the
 * adapter: the change request must be the one asked for, its link on the
 * call's forge origin and inside the repository, and every field fits the
 * detail view or the answer is unavailable. A link over plain http is
 * unavailable too: the review keeps only HTTPS links, and a self-managed
 * GitLab served over http has none. A section the adapter did not read is
 * named stale, never shown as empty.
 */
function reviewFrom(
  result: ForgeChangeRequestResult | ForgeUnavailable,
  site: ForgeSite,
  path: string,
  request: { readonly number: number; readonly maxDiffBytes: number },
): ForgePullRequestReviewResult {
  const answer: unknown = result;
  if (isRecord(answer) && answer.status === "unavailable") return reviewUnavailable(answer.reason);
  if (!isRecord(answer) || answer.status !== "read" || !isRecord(answer.changeRequest)) {
    return UNAVAILABLE;
  }
  const changeRequest = answer.changeRequest;
  const row = activeRowFrom(changeRequest, site, path);
  if (
    row === undefined ||
    row.number !== request.number ||
    httpsUrl(row.url) === undefined ||
    // The review names its repository in at most 512 bytes; a deeper path cannot be shown.
    encoder.encode(path).byteLength > 512
  ) {
    return UNAVAILABLE;
  }
  const stale = new Set<ForgePullRequestReviewSection>();

  const body = typeof answer.body === "string" ? answer.body : undefined;
  if (body === undefined) stale.add("description");
  const description = boundedText(
    body ?? "",
    MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DESCRIPTION_BYTES,
  );
  if (body !== undefined && description !== body) stale.add("description");

  const diffAnswer =
    isRecord(answer.diff) && typeof answer.diff.text === "string" ? answer.diff : undefined;
  if (diffAnswer === undefined) stale.add("diff");
  const diff = boundedDiff(
    typeof diffAnswer?.text === "string" ? diffAnswer.text : "",
    Math.max(0, Math.min(request.maxDiffBytes, MAX_CODE_PROJECT_PULL_REQUEST_DETAIL_DIFF_BYTES)),
  );
  const diffTruncated = diff.cut || diffAnswer?.truncated === true;

  const lineCounts = diffLineCounts(diff.text);
  const files: Array<{
    readonly path: string;
    readonly additions: number;
    readonly deletions: number;
  }> = [];
  if (Array.isArray(answer.files)) {
    for (const item of answer.files as ReadonlyArray<unknown>) {
      const filePath = isRecord(item) ? boundedLine(item.path, 4_096) : undefined;
      if (filePath === undefined) continue;
      files.push({
        path: filePath,
        ...(lineCounts.get(filePath) ?? { additions: 0, deletions: 0 }),
      });
    }
  }
  // A file past a cut diff has no counted lines yet: its zeros are not known.
  if (!Array.isArray(answer.files) || diffTruncated) stale.add("files");

  const commits: Array<{
    readonly oid: string;
    readonly messageHeadline: string;
    readonly author: string;
  }> = [];
  if (Array.isArray(answer.commits)) {
    for (const item of answer.commits as ReadonlyArray<unknown>) {
      if (!isRecord(item)) continue;
      const oid = boundedLine(item.sha, 64);
      if (oid === undefined) continue;
      const headline = typeof item.title === "string" ? (item.title.split("\n")[0] ?? "") : "";
      commits.push({ oid, messageHeadline: boundedText(headline, 1_024), author: "" });
    }
  } else {
    stale.add("commits");
  }

  const routedChecks = checksFrom(answer);
  if (routedChecks === undefined) stale.add("checks");
  const checks = checkItems(routedChecks ?? []);

  const reviewDecision = oneOf(answer.reviewDecision, [
    "none",
    "pending",
    "approved",
    "changes-requested",
  ] as const);
  if (reviewDecision === undefined) stale.add("reviews");

  const comments: Array<{ readonly author: string; readonly body: string }> = [];
  if (Array.isArray(answer.threads)) {
    for (const item of answer.threads as ReadonlyArray<unknown>) {
      if (!isRecord(item)) continue;
      comments.push({
        author: boundedText(typeof item.author === "string" ? item.author : "", 255),
        body: boundedText(typeof item.excerpt === "string" ? item.excerpt : "", 16_384),
      });
    }
  } else {
    stale.add("comments");
  }

  const title =
    typeof changeRequest.title === "string" ? boundedText(changeRequest.title, 1_024) : row.title;
  const checkCounts = countChecks(checks);
  const capped = <T>(items: ReadonlyArray<T>) => items.slice(0, MAX_CODE_PULL_REQUEST_REVIEW_ITEMS);
  return {
    status: "observed",
    freshness: stale.size === 0 ? "fresh" : "stale",
    ambiguous: false,
    staleSections: [...stale],
    pullRequest: {
      number: row.number,
      url: row.url,
      title,
      state: row.state === "open" && row.draft ? "draft" : row.state,
      baseRepository: path,
      baseBranch: row.baseBranch,
      // A fork's own path is not read, so no call ever names the fork.
      headRepository: row.crossRepository ? "" : path,
      headBranch: row.headBranch,
      headSha: row.headSha ?? "",
      author: row.author,
      mergeability: row.mergeability,
      updatedAt: row.updatedAt,
      matchesDeliveryBranch: false,
      ...(row.pullRequestNodeId && { pullRequestNodeId: row.pullRequestNodeId }),
      ...(checkCounts === undefined ? {} : { checkCounts }),
    },
    description,
    diff: diff.text,
    diffTruncated,
    commits: capped(commits),
    files: capped(files),
    checks: capped(checks),
    ...(checks.length > MAX_CODE_PULL_REQUEST_REVIEW_ITEMS ? { checksTruncated: true } : {}),
    reviews: [],
    comments: capped(comments),
    ...(reviewDecision === undefined ? {} : { reviewDecision }),
  };
}
