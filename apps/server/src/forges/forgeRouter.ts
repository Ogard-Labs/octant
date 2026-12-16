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
import {
  decodeForgeHost,
  decodeForgeKind,
  decodeForgeRepositoryPath,
} from "@octant/contracts/forge-identity";
import { asciiLowerCase, normalizeForgeHost } from "@octant/domain/forge-remote-identity";
import type {
  ForgeCapability,
  ForgeHost,
  ForgeHostPort,
  ForgeListResult,
  ForgeUnavailable,
} from "@octant/plugin-api/forge";
import {
  declaredForgeCapabilities,
  offeredForgeAdapters,
  type ForgeAdapterEntry,
} from "@octant/plugin-host/forges";
import type { CodeOperationPullRequestPort } from "../code/codeOperationService";
import type {
  ForgeActivePullRequestListResult,
  ForgeActivePullRequestRow,
  ForgePullRequestActionPort,
  ForgePullRequestIdentityRequest,
  ForgePullRequestOwnCommentsResult,
  ForgePullRequestPort,
  ForgePullRequestSwitchPort,
  ForgePullRequestViewedPort,
} from "../code/forgePullRequestPorts";
import { createForgeHostPort, type ForgeRequestCredential } from "./forgeHostPort";
import type {
  DeliveryTargetResolver,
  GithubForgeBridge,
  GithubForgeBridgePorts,
} from "./githubForgeBridge";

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

export interface ForgeRouter {
  readonly pullRequests: ForgePullRequestPort;
  readonly actions: ForgeRouterActions;
  readonly switches: ForgePullRequestSwitchPort;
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
  | { readonly status: "refused"; readonly reason: ForgeUnavailable["reason"] };

const ACTION_UNAVAILABLE = { status: "unavailable", reason: "unavailable" } as const;
const UNAVAILABLE = { status: "unavailable" } as const;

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
    host: string,
    capability: RouteCapability,
    refusal: R,
    github: (ports: GithubForgeBridgePorts) => Promise<R>,
    plugin?: (route: Extract<Route, { kind: "plugin" }>) => Promise<R>,
    probe?: { readonly path: string; readonly signal: AbortSignal },
  ): Promise<R> {
    const route = await resolve(host, probe);
    if (route === undefined) return refusal;
    if (route.kind === "github") return github(route.ports);
    if (capability !== "read" && !route.capabilities.has(capability)) return refusal;
    return plugin === undefined ? refusal : plugin(route);
  }

  /**
   * One adapter call, with a host port that is revoked when the call settles
   * or its deadline passes. A sign-in the host refuses ends the call before
   * the adapter runs. Every adapter call the router makes is a read, so the
   * port admits only reads of the call's own repository: an adapter cannot
   * use the person's login on another project, or to write.
   */
  async function callAdapter<R>(
    route: Extract<Route, { kind: "plugin" }>,
    path: string,
    signal: AbortSignal,
    run: (port: ForgeHostPort, signal: AbortSignal, site: ForgeSite) => Promise<R>,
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
      if (signIn?.status === "refused") return { status: "unavailable", reason: signIn.reason };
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
        ...(signIn === undefined ? {} : { credential: signIn.credential }),
      });
      settle = created.settle;
      const site: ForgeSite =
        signIn === undefined
          ? { origin: new URL(`https://${String(route.host)}`).origin, prefix: "" }
          : { origin: signIn.credential.origin, prefix: signIn.credential.prefix };
      return await run(created.port, callSignal, site);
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
        request.host,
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
          return listed.status === "unavailable" ? listUnavailable(listed) : listed;
        },
        { path: `${request.owner}/${request.name}`, signal },
      ),
    mergeByIdentity: (request, signal) =>
      call(request.host, "merge", ACTION_UNAVAILABLE, (ports) =>
        ports.pullRequests.mergeByIdentity(request, signal),
      ),
    observeBaseRepository: (request, signal) =>
      call(request.host, "read", undefined, (ports) =>
        ports.pullRequests.observeBaseRepository(request, signal),
      ),
    observeIssueClosure: (request, signal) =>
      call(request.host, "issue-closure", undefined, (ports) =>
        ports.pullRequests.observeIssueClosure(request, signal),
      ),
    observeReviewByIdentity: (request, signal) =>
      call(request.host, "read", UNAVAILABLE, (ports) =>
        ports.pullRequests.observeReviewByIdentity(request, signal),
      ),
    observeViewerLogin: (host, signal) =>
      call(host, "read", undefined, (ports) => ports.pullRequests.observeViewerLogin(host, signal)),
  };

  const actions: ForgeRouterActions = {
    comment: (request, signal) =>
      call(request.host, "comment", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.comment(request, signal),
      ),
    edit: (request, signal) =>
      call(request.host, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.edit(request, signal),
      ),
    editLabels: (request, signal) =>
      call(request.host, "labels", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.editLabels(request, signal),
      ),
    fastForwardMergeByIdentity: (request, signal) =>
      call(request.host, "merge.fast-forward", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.fastForwardMergeByIdentity(request, signal),
      ),
    listPullRequests: (request, signal) =>
      call(request.host, "read", UNAVAILABLE, (ports) =>
        ports.actions.listPullRequests(request, signal),
      ),
    react: (request, signal) =>
      call(request.host, "reactions", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.react(request, signal),
      ),
    readContext: (request, signal) =>
      call(request.host, "read", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.readContext(request, signal),
      ),
    replyToReviewThread: (request, signal) =>
      call(request.host, "comment", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.replyToReviewThread(request, signal),
      ),
    requestReviewers: (request, signal) =>
      call(request.host, "reviewers", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.requestReviewers(request, signal),
      ),
    requiredChecks: (request, signal) =>
      call(request.host, "read", "unknown" as const, (ports) =>
        ports.actions.requiredChecks(request, signal),
      ),
    resolveReviewThread: (request, signal) =>
      call(request.host, "thread.resolve", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.resolveReviewThread(request, signal),
      ),
    retarget: (request, signal) =>
      call(request.host, "change-request.retarget", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.retarget(request, signal),
      ),
    review: (request, signal) =>
      call(
        request.host,
        request.event === "request-changes"
          ? "review.request-changes"
          : (request.comments?.length ?? 0) > 0
            ? "review.line-comments"
            : "review",
        ACTION_UNAVAILABLE,
        (ports) => ports.actions.review(request, signal),
      ),
    setDraft: (request, signal) =>
      call(request.host, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.setDraft(request, signal),
      ),
    setState: (request, signal) =>
      call(request.host, "change-request.edit", ACTION_UNAVAILABLE, (ports) =>
        ports.actions.setState(request, signal),
      ),
    summary: (request, signal) =>
      call(request.host, "read", UNAVAILABLE, (ports) => ports.actions.summary(request, signal)),
    headPushTarget: (request, signal) =>
      call(request.host, "head-push-target", UNAVAILABLE, (ports) =>
        ports.actions.headPushTarget(request, signal),
      ),
    defaultBranch: (request, signal) =>
      call(request.host, "read", undefined, (ports) =>
        ports.actions.defaultBranch(request, signal),
      ),
    viewerLogin: (host, signal) =>
      call(host, "read", undefined, (ports) => ports.actions.viewerLogin(host, signal)),
    ownComments: (request, signal) =>
      call(request.host, "comment", UNAVAILABLE, (ports) =>
        ports.actions.ownComments(request, signal),
      ),
  };

  const switches: ForgePullRequestSwitchPort = {
    readAutoMergeSettings: (request, signal) =>
      call(request.host, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.readAutoMergeSettings(request, signal),
      ),
    enableAutoMerge: (request, signal) =>
      call(request.host, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.enableAutoMerge(request, signal),
      ),
    disableAutoMerge: (request, signal) =>
      call(request.host, "merge.auto", ACTION_UNAVAILABLE, (ports) =>
        ports.switches.disableAutoMerge(request, signal),
      ),
    observe: (request, signal, reads) =>
      call(request.host, "watch", UNAVAILABLE, (ports) =>
        ports.switches.observe(request, signal, reads),
      ),
    observePullRequestCondition: (request, conditionOptions, signal) =>
      call(request.host, "watch", UNAVAILABLE, (ports) =>
        ports.switches.observePullRequestCondition(request, conditionOptions, signal),
      ),
    readPullRequestMerge: (request, signal) =>
      call(request.host, "watch", UNAVAILABLE, (ports) =>
        ports.switches.readPullRequestMerge(request, signal),
      ),
    readCiLogs: (request, input, signal) =>
      call(request.host, "ci.logs", UNAVAILABLE, (ports) =>
        ports.switches.readCiLogs(request, input, signal),
      ),
    planCiRerun: (request, input, signal) =>
      call(request.host, "ci.rerun", UNAVAILABLE, (ports) =>
        ports.switches.planCiRerun(request, input, signal),
      ),
    rerunCi: (request, plan, signal) =>
      call(request.host, "ci.rerun", UNAVAILABLE, (ports) =>
        ports.switches.rerunCi(request, plan, signal),
      ),
  };

  const viewed: ForgePullRequestViewedPort = {
    read: (request, signal) =>
      call(request.host, "viewed-files", UNAVAILABLE, (ports) =>
        ports.viewed.read(request, signal),
      ),
    write: (request, signal) =>
      call(request.host, "viewed-files", UNAVAILABLE, (ports) =>
        ports.viewed.write(request, signal),
      ),
  };

  return {
    pullRequests,
    actions,
    switches,
    viewed,
    githubAvailable: bridge.ports !== undefined,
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
      const port = ports.threadPort(routedTarget);
      return {
        ensure: (input, signal) => port.ensure(input, signal),
        update: (input, signal) => port.update(input, signal),
        observeReview: (input, signal) => port.observeReview(input, signal),
        locate: (threadId, state, signal, checkoutId) =>
          port.locate(threadId, state, signal, checkoutId),
        actions: {
          defaultBranch: async (input, signal) => {
            const target = await routedTarget(input.threadId, input.checkoutId);
            const [owner, name, ...rest] = target?.baseRepository.split("/") ?? [];
            return target === undefined ||
              owner === undefined ||
              name === undefined ||
              rest.length > 0
              ? undefined
              : actions.defaultBranch({ host: target.host, owner, name }, signal);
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
  readonly origin: string;
  readonly prefix: string;
}

/** A refused or failed listing as the services read it. */
function listUnavailable(answer: {
  readonly reason?: unknown;
  readonly retryAfterSeconds?: unknown;
}): ForgeActivePullRequestListResult {
  const retry = answer.retryAfterSeconds;
  switch (answer.reason) {
    case "signed-out":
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

function activeRowFrom(
  item: unknown,
  site: ForgeSite,
  path: string,
): ForgeActivePullRequestRow | undefined {
  if (!isRecord(item)) return undefined;
  const { number, url, title, author, baseBranch, headBranch, updatedAt } = item;
  const state = oneOf(item.state, ["open", "merged", "closed"] as const);
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number <= 0 ||
    !text(url) ||
    !text(title) ||
    !text(author) ||
    !text(baseBranch) ||
    !text(headBranch) ||
    !text(updatedAt) ||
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
  const requested = Array.isArray(item.reviewRequestedFrom)
    ? (item.reviewRequestedFrom as ReadonlyArray<unknown>).filter(text)
    : [];
  return {
    number,
    title,
    draft: item.draft,
    state,
    mergeability: oneOf(item.mergeability, ["mergeable", "conflicting"] as const) ?? "unknown",
    author,
    baseBranch,
    headBranch,
    ...(text(item.headSha) ? { headSha: item.headSha } : {}),
    updatedAt,
    ...(text(item.createdAt) ? { createdAt: item.createdAt } : {}),
    url,
    checks: oneOf(item.checks, ["pending", "passing", "failing"] as const) ?? "unknown",
    review:
      oneOf(item.review, ["none", "pending", "approved", "changes-requested"] as const) ??
      "unknown",
    reviewRequestedFrom: requested,
    failingChecks: [],
    crossRepository: item.crossRepository === true,
  };
}
