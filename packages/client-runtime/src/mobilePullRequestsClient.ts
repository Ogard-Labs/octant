import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import {
  CodeProjectPullRequestActionContext,
  CodeProjectPullRequestActionOutcome,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestStackRebaseOutcome,
  CodeProjectPullRequestSwitchesView,
  CodeProjectPullRequestSwitchOutcome,
  CodeProjectPullRequestView,
  CheckoutProjectPullRequestImplementationThreadOutcome,
  ForgeAccounts,
  type ForgeAccount,
  GithubAuthenticationSnapshot,
  GithubProfileList,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestAutoFixState,
  type CodeProjectPullRequestConnection,
  type CodeProjectPullRequestStackRebaseCommand,
  decodeHostAnswer,
  type CodeProjectPullRequestFreshness,
  type CodeProjectPullRequestRow,
} from "@octant/contracts";
import { sameMobilePullRequest } from "./mobilePullRequestTarget";
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * One computer's open pull requests, across every checkout Project it connects to
 * a repository. A paired phone reads the same Project overview the desktop
 * reads; the host decides which rows the session may see.
 */
export type MobilePullRequestList =
  | {
      readonly status: "ready";
      readonly hostId: string;
      readonly projects: ReadonlyArray<CodeProjectPullRequestConnection>;
      readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
      readonly freshness: CodeProjectPullRequestFreshness;
      /** The host listed only part of what it knows of. */
      readonly truncated: boolean;
    }
  | { readonly status: "refused"; readonly hostId: string; readonly message: string }
  | {
      readonly status: "unavailable";
      readonly hostId: string;
      readonly message: string;
      /** Distinguishes an unreachable host from a host-side or decode error. */
      readonly reason?: "unreachable" | "unavailable" | "error";
    };

async function readHostFailureMessage(response: Response): Promise<string | undefined> {
  try {
    const parsed: unknown = await response.json();
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "message" in parsed &&
      typeof parsed.message === "string" &&
      parsed.message.trim().length > 0
    ) {
      return parsed.message.trim();
    }
  } catch {
    // Fall back to the caller's plain sentence when the body is not JSON.
  }
  return undefined;
}

/**
 * Reads the host's cached overview, or, with `refresh`, asks the host to read
 * each forge again for its connected Projects. The host bounds and paces
 * that refresh itself; a forge failure comes back as stale freshness, not as
 * a failed list.
 */
export async function listMobilePullRequests(
  transport: MobileRemoteTransport,
  options: {
    readonly refresh?: boolean;
    readonly forges?: ReadonlyArray<"gitlab">;
    readonly signal?: AbortSignal;
  } = {},
): Promise<MobilePullRequestList> {
  const hostId = transport.hostId;
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path:
        options.refresh === true
          ? "/api/code/project-pull-requests/refresh"
          : "/api/code/project-pull-requests",
      body: JSON.stringify({
        ...(options.refresh === true ? { kind: "refresh-all" } : { version: 1 }),
        forges: options.forges,
      }),
      contentType: "application/json",
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch {
    return {
      status: "unavailable",
      hostId,
      reason: "unreachable",
      message: "This computer could not be reached.",
    };
  }
  // Hosts with the earlier strict list schema reject the forge selection.
  if (response.status === 400 && options.forges !== undefined && !options.signal?.aborted) {
    const { forges: _forges, ...legacy } = options;
    return listMobilePullRequests(transport, legacy);
  }
  if (response.status === 401 || response.status === 403) {
    return {
      status: "refused",
      hostId,
      message:
        (await readHostFailureMessage(response)) ??
        "This computer does not share its pull requests with this phone.",
    };
  }
  if (!response.ok) {
    return {
      status: "unavailable",
      hostId,
      reason: response.status === 503 ? "unavailable" : "error",
      message:
        (await readHostFailureMessage(response)) ??
        "This computer cannot list pull requests right now.",
    };
  }
  try {
    const view = decodeHostAnswer(CodeProjectPullRequestView)(await response.json());
    return {
      status: "ready",
      hostId,
      projects: view.projects,
      rows: view.rows,
      freshness: view.freshness,
      truncated: view.repositoriesTruncated || view.pullRequestsTruncated,
    };
  } catch {
    return {
      status: "unavailable",
      hostId,
      reason: "error",
      message: "This computer sent a pull request list the phone cannot read.",
    };
  }
}

/**
 * The signed-in GitHub login on this computer, used only to answer "Needs my
 * review" against `reviewRequestedFrom`. Returns undefined when unavailable.
 */
export async function readMobileGithubLogin(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/github/authentication",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return undefined;
    const snapshot = decodeHostAnswer(GithubAuthenticationSnapshot)(await response.json());
    return snapshot.account?.login;
  } catch {
    return undefined;
  }
}

/**
 * Signed-in logins keyed by forge host (lowercase, e.g. `github.com` or an
 * enterprise host) from `/api/github/profiles`, falling back to
 * `/api/github/authentication` for hosts that predate multi-profile reads.
 */
export async function readMobileGithubLogins(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const logins = new Map<string, string>();
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/github/profiles",
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.ok) {
      const list = decodeHostAnswer(GithubProfileList)(await response.json());
      for (const profile of list.profiles) {
        if (profile.active && profile.state === "ready" && profile.login.length > 0) {
          logins.set(profile.host.trim().toLowerCase(), profile.login);
        }
      }
      return logins;
    }
    if (response.status !== 404 && response.status !== 405) return logins;
  } catch {
    return logins;
  }
  const fallback = await readMobileGithubLogin(transport, signal);
  if (fallback !== undefined && fallback.length > 0) {
    logins.set("github.com", fallback);
  }
  return logins;
}

/** For Needs my review. An explicit refusal or sign-out must not resurrect a previous login. */
export async function readMobileForgeAccounts(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<ReadonlyArray<ForgeAccount>> {
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/code/forge-accounts",
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.ok) return decodeHostAnswer(ForgeAccounts)(await response.json());
    if (response.status === 404 || response.status === 405) {
      const logins = await readMobileGithubLogins(transport, signal);
      return decodeHostAnswer(ForgeAccounts)(
        Array.from(logins, ([host, login]) => ({ forge: "github", host, login })),
      );
    }
  } catch {
    // Without a verified login the phone cannot match a review request.
  }
  return [];
}

/** Which pull request a switch names, as the overview row gives it. */
export interface MobilePullRequestSwitchTarget {
  readonly forge?: "gitlab" | undefined;
  readonly projectId: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly number: number;
}

function requestTarget({
  projectId,
  forge,
  repositoryOwner,
  repositoryName,
  number,
}: MobilePullRequestSwitchTarget) {
  return { projectId, forge, repositoryOwner, repositoryName, number };
}

export type MobileBabysitChange =
  | { readonly status: "applied"; readonly autoFix: CodeProjectPullRequestAutoFixState }
  | { readonly status: "refused"; readonly message: string };

function repairRefusal(
  reason: string,
  target: MobilePullRequestSwitchTarget,
  action: string,
): MobileBabysitChange {
  const noun = target.forge === "gitlab" ? "merge request" : "pull request";
  const messages: Readonly<Record<string, string>> = {
    "not-authorized": `This phone may not change ${action} for this ${noun}.`,
    "not-open": `The ${noun} is no longer open.`,
    stale: `${action} changed on the computer. Look again and try once more.`,
    "thread-not-linked": `That thread is no longer linked to this ${noun}.`,
    "already-active": `Another thread already watches this ${noun}.`,
  };
  return {
    status: "refused",
    message: messages[reason] ?? `${action} could not be changed. Check its state on the computer.`,
  };
}

async function postSwitch(
  transport: MobileRemoteTransport,
  path: "switches" | "auto-fix",
  body: unknown,
): Promise<unknown> {
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: `/api/code/project-pull-requests/${path}`,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  if (response.status === 401 || response.status === 403) throw new Error("refused");
  if (!response.ok) throw new Error("failed");
  return response.json();
}

/**
 * Turns Babysit (with checks) or Auto-fix (without checks) on or off. The
 * thread then fixes failing checks, answers review findings and keeps the
 * branch current, as when it is turned on at the computer. A Babysit that
 * stopped is restarted only from the stop the phone just read, so a newer
 * stop on the computer is not overridden unseen.
 */
export async function setMobilePullRequestBabysit(
  transport: MobileRemoteTransport,
  input: MobilePullRequestSwitchTarget &
    (
      | { readonly on: true; readonly threadId: string; readonly checks?: "required" | "all" }
      | { readonly on: false; readonly threadId?: string }
    ),
): Promise<MobileBabysitChange> {
  const target = requestTarget(input);
  const action =
    input.on && input.checks === undefined
      ? "Auto-fix"
      : !input.on && input.forge
        ? "automatic repairs"
        : "Babysit";
  try {
    let command: unknown;
    if (input.on) {
      const view = decodeHostAnswer(CodeProjectPullRequestSwitchesView)(
        await postSwitch(transport, "switches", target),
      );
      if (!sameMobilePullRequest(view.target, target))
        return repairRefusal("failed", target, action);
      const stopped =
        view.autoFix.status === "stopped" && String(view.autoFix.threadId) === input.threadId
          ? view.autoFix.stoppedAt
          : undefined;
      command = {
        kind: "enable",
        target,
        threadId: input.threadId,
        ...(input.checks === undefined ? {} : { babysit: { checks: input.checks } }),
        ...(stopped === undefined ? {} : { expectedStoppedAt: stopped }),
      };
    } else {
      command = {
        kind: "disable",
        target,
        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
      };
    }
    const outcome = decodeHostAnswer(CodeProjectPullRequestSwitchOutcome)(
      await postSwitch(transport, "auto-fix", command),
    );
    if (outcome.status === "applied")
      return sameMobilePullRequest(outcome.view.target, target)
        ? { status: "applied", autoFix: outcome.view.autoFix }
        : repairRefusal("failed", target, action);
    return repairRefusal(outcome.reason, target, action);
  } catch (error) {
    return repairRefusal(
      error instanceof Error && error.message === "refused" ? "not-authorized" : "failed",
      target,
      action,
    );
  }
}

/**
 * Babysit and Merge when ready as the computer holds them now. The overview's
 * row may predate either, so a pull request's page reads them when it opens.
 */
export async function readMobilePullRequestSwitches(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
): Promise<
  | {
      readonly autoFix: CodeProjectPullRequestAutoFixState;
      readonly mergeWhenReadyOn: boolean;
    }
  | undefined
> {
  try {
    const view = decodeHostAnswer(CodeProjectPullRequestSwitchesView)(
      await postSwitch(transport, "switches", requestTarget(target)),
    );
    if (!sameMobilePullRequest(view.target, target)) return undefined;
    return { autoFix: view.autoFix, mergeWhenReadyOn: view.mergeWhenReady.status === "on" };
  } catch {
    return undefined;
  }
}

export type MobilePullRequestDetailRead =
  | { readonly status: "ready"; readonly view: CodeProjectPullRequestDetailView }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string };

/**
 * Reads one pull request's full detail snapshot from the computer, either its
 * cached snapshot or a fresh read from the forge.
 */
export async function loadMobilePullRequestDetail(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
  options: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
): Promise<MobilePullRequestDetailRead> {
  const noun = target.forge ? "merge request" : "pull request";
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path:
        options.refresh === true
          ? "/api/code/project-pull-requests/detail/refresh"
          : "/api/code/project-pull-requests/detail",
      contentType: "application/json",
      body: JSON.stringify(requestTarget(target)),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch {
    return { status: "unavailable", message: "This computer could not be reached." };
  }
  if (response.status === 401 || response.status === 403) {
    return {
      status: "refused",
      message:
        (await readHostFailureMessage(response)) ??
        `This computer does not share this ${noun} with this phone.`,
    };
  }
  if (!response.ok) {
    return {
      status: "unavailable",
      message:
        (await readHostFailureMessage(response)) ?? `This ${noun} could not be read right now.`,
    };
  }
  try {
    const view = decodeHostAnswer(CodeProjectPullRequestDetailView)(await response.json());
    if (
      !sameMobilePullRequest(view.query, target) ||
      (view.detail.state === "observed" && view.detail.number !== target.number)
    ) {
      return { status: "unavailable", message: "This computer answered for a different request." };
    }
    return { status: "ready", view };
  } catch {
    return {
      status: "unavailable",
      message: `This computer sent ${noun} details the phone cannot read.`,
    };
  }
}

export type MobilePullRequestActionContextRead =
  | CodeProjectPullRequestActionContext
  | {
      readonly status: "refused";
      readonly reason: "not-authorized";
      readonly hostMessage?: string;
    };

/**
 * Reads the labels and open review threads for one pull request so the phone's
 * controls name only what the repository and pull request actually hold.
 */
export async function readMobilePullRequestActionContext(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
  signal?: AbortSignal,
): Promise<MobilePullRequestActionContextRead> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/project-pull-requests/action-context",
      contentType: "application/json",
      body: JSON.stringify(requestTarget(target)),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (response.status === 401 || response.status === 403) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "refused",
      reason: "not-authorized",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  if (!response.ok) {
    return { status: "unavailable", reason: "unavailable" };
  }
  try {
    return decodeHostAnswer(CodeProjectPullRequestActionContext)(await response.json());
  } catch {
    return { status: "unavailable", reason: "unavailable" };
  }
}

export type MobilePullRequestActionResult =
  | CodeProjectPullRequestActionOutcome
  | { readonly status: "refused"; readonly reason: "not-authorized"; readonly hostMessage?: string }
  | {
      readonly status: "unavailable";
      readonly reason: "disconnected" | "unavailable";
      readonly hostMessage?: string;
    };

/**
 * Sends one pull-request action (comment, reply, approve, request changes,
 * close, reopen, or labels) through the computer's existing action route.
 */
export async function actOnMobilePullRequest(
  transport: MobileRemoteTransport,
  command: CodeProjectPullRequestActionCommand,
  signal?: AbortSignal,
): Promise<MobilePullRequestActionResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/project-pull-requests/actions",
      contentType: "application/json",
      body: JSON.stringify(command),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (response.status === 401 || response.status === 403) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "refused",
      reason: "not-authorized",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  if (!response.ok) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "unavailable",
      reason: "unavailable",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  try {
    return decodeHostAnswer(CodeProjectPullRequestActionOutcome)(await response.json());
  } catch {
    return { status: "unavailable", reason: "unavailable" };
  }
}

export type MobilePullRequestImplementationThreadResult =
  | CheckoutProjectPullRequestImplementationThreadOutcome
  | { readonly status: "refused"; readonly reason: "not-authorized"; readonly hostMessage?: string }
  | {
      readonly status: "unavailable";
      readonly reason: "disconnected" | "unavailable";
      readonly hostMessage?: string;
    };

/**
 * Prepares a dedicated PR-branch worktree on the computer, creates a new Code
 * thread bound to that worktree, and links the pull request to the thread.
 */
export async function startMobilePullRequestImplementationThread(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
  options: {
    readonly providerInstanceId?: string;
    readonly modelId?: string;
    readonly signal?: AbortSignal;
  } = {},
): Promise<MobilePullRequestImplementationThreadResult> {
  if (target.forge === "gitlab") return { status: "unavailable", reason: "unavailable" };
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: THREAD_PROTOCOL.pullRequestThread,
      contentType: "application/json",
      body: JSON.stringify({
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
        ...(options.providerInstanceId !== undefined && options.modelId !== undefined
          ? { providerInstanceId: options.providerInstanceId, modelId: options.modelId }
          : {}),
      }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (response.status === 401 || response.status === 403) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "refused",
      reason: "not-authorized",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  if (!response.ok) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "unavailable",
      reason: "unavailable",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  try {
    return decodeHostAnswer(CheckoutProjectPullRequestImplementationThreadOutcome)(
      await response.json(),
    );
  } catch {
    return { status: "unavailable", reason: "unavailable" };
  }
}

export type MobilePullRequestStackRebaseResult =
  | CodeProjectPullRequestStackRebaseOutcome
  | { readonly status: "refused"; readonly reason: "not-authorized"; readonly hostMessage?: string }
  | {
      readonly status: "unavailable";
      readonly reason: "disconnected" | "unavailable";
      readonly hostMessage?: string;
    };

/**
 * Rebases an open pull request stack onto `baseBranch` from the bottom layer
 * upward (`POST /api/code/project-pull-requests/rebase-stack`).
 */
export async function rebaseMobilePullRequestStack(
  transport: MobileRemoteTransport,
  command: CodeProjectPullRequestStackRebaseCommand,
  options: { readonly signal?: AbortSignal } = {},
): Promise<MobilePullRequestStackRebaseResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/project-pull-requests/rebase-stack",
      contentType: "application/json",
      body: JSON.stringify(command),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch {
    return { status: "unavailable", reason: "disconnected" };
  }
  if (response.status === 401 || response.status === 403) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "refused",
      reason: "not-authorized",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  if (!response.ok) {
    const hostMessage = await readHostFailureMessage(response);
    return {
      status: "unavailable",
      reason: "unavailable",
      ...(hostMessage === undefined ? {} : { hostMessage }),
    };
  }
  try {
    return decodeHostAnswer(CodeProjectPullRequestStackRebaseOutcome)(await response.json());
  } catch {
    return { status: "unavailable", reason: "unavailable" };
  }
}
