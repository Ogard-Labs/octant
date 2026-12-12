import {
  CodeProjectPullRequestActionContext,
  CodeProjectPullRequestActionOutcome,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestStackRebaseOutcome,
  CodeProjectPullRequestSwitchesView,
  CodeProjectPullRequestSwitchOutcome,
  CodeProjectPullRequestView,
  CodeProjectPullRequestWorkThreadOutcome,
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
import type { MobileRemoteTransport } from "./mobileInboxClient";

/**
 * One computer's open pull requests, across every Code Project it connects to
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
 * GitHub again for every connected Project first. The host bounds and paces
 * that refresh itself; a GitHub failure comes back as stale freshness, not as
 * a failed list.
 */
export async function listMobilePullRequests(
  transport: MobileRemoteTransport,
  options: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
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
      body: JSON.stringify(options.refresh === true ? { kind: "refresh-all" } : { version: 1 }),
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
        if (profile.state === "ready" && profile.login.length > 0) {
          logins.set(profile.host.trim().toLowerCase(), profile.login);
        }
      }
      if (logins.size > 0) return logins;
    }
  } catch {
    // Fall back to the single-host authentication route below.
  }
  const fallback = await readMobileGithubLogin(transport, signal);
  if (fallback !== undefined && fallback.length > 0) {
    logins.set("github.com", fallback);
  }
  return logins;
}

/** Which pull request a switch names, as the overview row gives it. */
export interface MobilePullRequestSwitchTarget {
  readonly projectId: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly number: number;
}

export type MobileBabysitChange =
  | { readonly status: "applied"; readonly autoFix: CodeProjectPullRequestAutoFixState }
  | { readonly status: "refused"; readonly message: string };

const BABYSIT_REFUSALS: Readonly<Record<string, string>> = {
  "not-authorized": "This phone may not change Babysit for this pull request.",
  "not-open": "The pull request is no longer open.",
  stale: "Babysit changed on the computer. Look again and try once more.",
  "thread-not-linked": "That thread is no longer linked to this pull request.",
  "already-active": "Another thread already babysits this pull request.",
  failed: "Babysit could not be changed. Nothing changed.",
};
const BABYSIT_FAILED = "Babysit could not be changed. Nothing changed.";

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
 * Turns Babysit on for one thread linked to the pull request, or off. The
 * thread then fixes failing checks, answers review findings and keeps the
 * branch current, as when it is turned on at the computer. A Babysit that
 * stopped is restarted only from the stop the phone just read, so a newer
 * stop on the computer is not overridden unseen.
 */
export async function setMobilePullRequestBabysit(
  transport: MobileRemoteTransport,
  input: MobilePullRequestSwitchTarget &
    (
      | { readonly on: true; readonly threadId: string; readonly checks: "required" | "all" }
      | { readonly on: false; readonly threadId?: string }
    ),
): Promise<MobileBabysitChange> {
  const target = {
    projectId: input.projectId,
    repositoryOwner: input.repositoryOwner,
    repositoryName: input.repositoryName,
    number: input.number,
  };
  try {
    let command: unknown;
    if (input.on) {
      const view = decodeHostAnswer(CodeProjectPullRequestSwitchesView)(
        await postSwitch(transport, "switches", target),
      );
      const stopped =
        view.autoFix.status === "stopped" && String(view.autoFix.threadId) === input.threadId
          ? view.autoFix.stoppedAt
          : undefined;
      command = {
        kind: "enable",
        target,
        threadId: input.threadId,
        babysit: { checks: input.checks },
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
    if (outcome.status === "applied") return { status: "applied", autoFix: outcome.view.autoFix };
    return {
      status: "refused",
      message: BABYSIT_REFUSALS[outcome.reason] ?? BABYSIT_FAILED,
    };
  } catch (error) {
    return {
      status: "refused",
      message:
        error instanceof Error && error.message === "refused"
          ? (BABYSIT_REFUSALS["not-authorized"] ?? BABYSIT_FAILED)
          : BABYSIT_FAILED,
    };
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
      await postSwitch(transport, "switches", {
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
      }),
    );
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
 * cached snapshot or a fresh read from GitHub.
 */
export async function loadMobilePullRequestDetail(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
  options: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
): Promise<MobilePullRequestDetailRead> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path:
        options.refresh === true
          ? "/api/code/project-pull-requests/detail/refresh"
          : "/api/code/project-pull-requests/detail",
      contentType: "application/json",
      body: JSON.stringify({
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
      }),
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
        "This computer does not share this pull request with this phone.",
    };
  }
  if (!response.ok) {
    return {
      status: "unavailable",
      message:
        (await readHostFailureMessage(response)) ??
        "This pull request could not be read right now.",
    };
  }
  try {
    return {
      status: "ready",
      view: decodeHostAnswer(CodeProjectPullRequestDetailView)(await response.json()),
    };
  } catch {
    return {
      status: "unavailable",
      message: "This computer sent pull request details the phone cannot read.",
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
      body: JSON.stringify({
        projectId: target.projectId,
        repositoryOwner: target.repositoryOwner,
        repositoryName: target.repositoryName,
        number: target.number,
      }),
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

export type MobilePullRequestWorkThreadResult =
  | CodeProjectPullRequestWorkThreadOutcome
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
export async function startMobilePullRequestWorkThread(
  transport: MobileRemoteTransport,
  target: MobilePullRequestSwitchTarget,
  options: {
    readonly providerInstanceId?: string;
    readonly modelId?: string;
    readonly signal?: AbortSignal;
  } = {},
): Promise<MobilePullRequestWorkThreadResult> {
  let response: Response;
  try {
    response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/project-pull-requests/work-thread",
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
    return decodeHostAnswer(CodeProjectPullRequestWorkThreadOutcome)(await response.json());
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
