import {
  type NavigatorAssistantCommand,
  NavigatorAssistantCommandResult,
  NavigatorAssistantSnapshot,
  type NavigatorFollowedThread,
  NavigatorFollowedThreadList,
  type NavigatorOpenRequest,
  NavigatorOpenRequestList,
  type NavigatorProposal,
  type NavigatorProposalDecision,
  NavigatorProposalDecisionResult,
  NavigatorProposalList,
  type NavigatorResolveOpenInput,
  type NavigatorResolveOpenResult,
  NavigatorResolveOpenResult as NavigatorResolveOpenResultSchema,
  type NavigatorSavedCandidate,
  NavigatorSavedCandidateList,
  type NavigatorSavedFollowingState,
  NavigatorSavedFollowingState as NavigatorSavedFollowingStateSchema,
  type NavigatorSavedSelectionId,
  type NavigatorSavedTarget,
  SettingsDeepLink,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface NavigatorAssistantClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface NavigatorAssistantClient {
  snapshot(signal?: AbortSignal): Promise<NavigatorAssistantSnapshot>;
  execute(
    command: NavigatorAssistantCommand,
    signal?: AbortSignal,
  ): Promise<NavigatorAssistantCommandResult>;
  /** What Navigator asked to do in this window's turns and the person has not answered. */
  listProposals(signal?: AbortSignal): Promise<ReadonlyArray<NavigatorProposal>>;
  /** The person's answer to one ask. Only a confirm makes the host act. */
  decideProposal(decision: NavigatorProposalDecision): Promise<NavigatorProposalDecisionResult>;
  /** What Navigator asked this window to show. Each is handed over once; the window opens it. */
  takeOpens(signal?: AbortSignal): Promise<ReadonlyArray<NavigatorOpenRequest>>;
  /** The threads this window's confirmed cards started or messaged, newest first. */
  listFollowed(signal?: AbortSignal): Promise<ReadonlyArray<NavigatorFollowedThread>>;
  /** Forgets that list for this window. The threads themselves are untouched. */
  clearFollowed(): Promise<ReadonlyArray<NavigatorFollowedThread>>;
  /** Explicit durable Saved selections (with live access checks) and any cached briefing. */
  readSavedFollowing?(signal?: AbortSignal): Promise<NavigatorSavedFollowingState>;
  /** Eligible ordinary threads, coordinators, workers, and permanent Project conversations for Browse. */
  listSavedFollowingCandidates?(
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<NavigatorSavedCandidate>>;
  /** Explicitly follow a thread, coordinator, worker, or permanent Project conversation. */
  saveFollowing?(target: NavigatorSavedTarget): Promise<NavigatorSavedFollowingState>;
  /** Explicitly unfollow a saved selection (including unavailable entries) without touching underlying work. */
  removeSavedFollowing?(
    selectionId: NavigatorSavedSelectionId,
  ): Promise<NavigatorSavedFollowingState>;
  /** Clear all explicit saved selections without touching window-local Recent activity. */
  clearSavedFollowing?(): Promise<NavigatorSavedFollowingState>;
  /** Explicitly generate a fresh on-demand briefing for saved selections. Never called automatically. */
  requestFollowingBriefing?(): Promise<NavigatorSavedFollowingState>;
  /** Dismiss the currently displayed briefing without removing saved selections. */
  dismissFollowingBriefing?(): Promise<NavigatorSavedFollowingState>;
  /** Perform an explicit live server access recheck before opening a saved selection or decision. */
  resolveSavedFollowingOpen?(input: NavigatorResolveOpenInput): Promise<NavigatorResolveOpenResult>;
}

/**
 * A Navigator request the host refused, carrying the host's own category and —
 * when the fix is a setting — the exact Settings destination, so the surface
 * offers that fix instead of re-deriving Navigator policy in the renderer.
 */
export class NavigatorAssistantClientFailure extends Error {
  readonly status: number;
  readonly category: "unconfigured" | "invalid" | "conflict" | "unavailable" | "unknown";
  readonly settingsTarget: SettingsDeepLink | undefined;

  constructor(
    message: string,
    status: number,
    category: NavigatorAssistantClientFailure["category"] = "unknown",
    settingsTarget?: SettingsDeepLink,
  ) {
    super(message);
    this.name = "NavigatorAssistantClientFailure";
    this.status = status;
    this.category = category;
    this.settingsTarget = settingsTarget;
  }
}

/**
 * Client for the host-owned Navigator surface.
 *
 * The host owns readiness, the bound conversation, and the model every turn
 * runs on; this client only carries the window capability and decodes the
 * host's typed answer before returning it, so a renderer can never render a
 * Navigator state the host did not report.
 */
export function createNavigatorAssistantClient(
  options: NavigatorAssistantClientOptions,
): NavigatorAssistantClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);

  return {
    async snapshot(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/snapshot", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorAssistantSnapshot)(body);
    },

    async execute(command, signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(command),
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator command failed.",
      );
      return decodeHostAnswer(NavigatorAssistantCommandResult)(body);
    },

    async listProposals(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/proposals", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorProposalList)(body).proposals;
    },

    async decideProposal(decision) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/proposals/decide", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(decision),
        },
        "Your answer could not be sent.",
      );
      return decodeHostAnswer(NavigatorProposalDecisionResult)(body);
    },

    async takeOpens(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/opens/take", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorOpenRequestList)(body).opens;
    },

    async listFollowed(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/followed", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorFollowedThreadList)(body).threads;
    },

    async clearFollowed() {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/followed/clear", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { "x-octant-window-capability": options.windowCapability },
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorFollowedThreadList)(body).threads;
    },

    async readSavedFollowing(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async listSavedFollowingCandidates(signal) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following/candidates", options.baseUrl).toString(),
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Navigator is unavailable.",
      );
      return decodeHostAnswer(NavigatorSavedCandidateList)(body).candidates;
    },

    async saveFollowing(target) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following/save", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify({ target }),
        },
        "Could not save following selection.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async removeSavedFollowing(selectionId) {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following/remove", options.baseUrl).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify({ selectionId }),
        },
        "Could not unfollow selection.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async clearSavedFollowing() {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following/clear", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { "x-octant-window-capability": options.windowCapability },
        },
        "Could not clear saved selections.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async requestFollowingBriefing() {
      const body = await send(
        fetch,
        new URL("/api/navigator-assistant/saved-following/briefing", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { "x-octant-window-capability": options.windowCapability },
        },
        "Could not request briefing.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async dismissFollowingBriefing() {
      const body = await send(
        fetch,
        new URL(
          "/api/navigator-assistant/saved-following/briefing/dismiss",
          options.baseUrl,
        ).toString(),
        {
          method: "POST",
          headers: { "x-octant-window-capability": options.windowCapability },
        },
        "Could not dismiss briefing.",
      );
      return decodeHostAnswer(NavigatorSavedFollowingStateSchema)(body);
    },

    async resolveSavedFollowingOpen(input) {
      const body = await send(
        fetch,
        new URL(
          "/api/navigator-assistant/saved-following/resolve-open",
          options.baseUrl,
        ).toString(),
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(input),
        },
        "Could not verify access to open this selection.",
      );
      return decodeHostAnswer(NavigatorResolveOpenResultSchema)(body);
    },
  };
}

async function send(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  unavailableMessage: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new NavigatorAssistantClientFailure(unavailableMessage, 0);
  }
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new NavigatorAssistantClientFailure(
      readString(body, "error") ?? readString(body, "message") ?? unavailableMessage,
      response.status,
      readCategory(body),
      readSettingsTarget(body),
    );
  }
  return body;
}

function readString(body: unknown, key: string): string | undefined {
  if (typeof body !== "object" || body === null || !(key in body)) return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function readCategory(body: unknown): NavigatorAssistantClientFailure["category"] {
  const category = readString(body, "category");
  return category === "unconfigured" ||
    category === "invalid" ||
    category === "conflict" ||
    category === "unavailable"
    ? category
    : "unknown";
}

/**
 * The deep link is decoded, not trusted: a malformed target would otherwise
 * become a Settings navigation to nowhere. An absent or invalid target simply
 * leaves the failure without one.
 */
function readSettingsTarget(body: unknown): SettingsDeepLink | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const target = (body as { readonly settingsTarget?: unknown }).settingsTarget;
  if (typeof target !== "object" || target === null) return undefined;
  try {
    return decodeHostAnswer(SettingsDeepLink)(target);
  } catch {
    return undefined;
  }
}

function validateLoopbackBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new NavigatorAssistantClientFailure("Navigator base URL is invalid.", 0);
  }
  const host = url.hostname;
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new NavigatorAssistantClientFailure("Navigator base URL must be loopback.", 0);
  }
}
