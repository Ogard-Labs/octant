// Outgoing signed client for cross-computer thread list, read, and state calls.
// Pinning, private-origin enforcement, and signing match delegation and thread
// move; nothing from a remote host is cached.

import {
  MAX_PEER_THREAD_ACT_BODY_BYTES,
  decodePeerThreadActResponse,
  decodePeerThreadReadResponse,
  decodePeerThreadStateResponse,
  decodePeerThreadsCapabilitiesResponse,
  decodePeerThreadsGrantResponse,
  decodePeerThreadsListResponse,
  type HubMemberId,
  type PeerThreadActRequest,
  type PeerThreadActResponse,
  type PeerThreadReadResponse,
  type PeerThreadStateResponse,
  type PeerThreadsCapabilitiesRequest,
  type PeerThreadsCapabilitiesResponse,
  type PeerThreadsGrantResponse,
  type PeerThreadsListResponse,
  type ProjectId,
  type SiblingThreadId,
} from "@octant/contracts";
import { AGENT_MENTION_MAX_RESPONSE_BYTES } from "@octant/contracts/agent-mentions";
import { parseRemoteSiblingThreadReference, remoteSiblingThreadReference } from "@octant/domain";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_LINK_REQUEST_TIMEOUT_MS, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import type { HubHostIdentity } from "./hubService";
import { memberOrigin } from "./memberOrigin";
import type { HubMemberSenders } from "./memberSenders";
import { PEER_THREADS_ROUTES } from "./peerThreadsRoutes";
import type { HubTransport } from "./pinnedHubTransport";

export type RemoteThreadsListResult =
  | { readonly status: "listed"; readonly response: PeerThreadsListResponse }
  | {
      readonly status: "refused";
      readonly kind:
        | "unreachable"
        | "unsupported"
        | "unauthorized"
        | "rate-limited"
        | "unavailable";
    };

export type RemoteThreadsReadResult =
  | { readonly status: "read"; readonly response: PeerThreadReadResponse }
  | {
      readonly status: "refused";
      readonly kind: "unsupported" | "unauthorized" | "rate-limited" | "unavailable";
    };

export type RemoteThreadsStateResult =
  | { readonly status: "state"; readonly response: PeerThreadStateResponse }
  | {
      readonly status: "refused";
      readonly kind: "unsupported" | "unauthorized" | "rate-limited" | "unavailable";
    };

export type RemoteThreadsActResult =
  | { readonly status: "acted"; readonly response: PeerThreadActResponse }
  | {
      readonly status: "refused";
      /** `no-answer`: the request went and no answer came in time; it may have run there. */
      readonly kind:
        | "no-answer"
        | "unreachable"
        | "unsupported"
        | "unauthorized"
        | "rate-limited"
        | "unavailable";
    };

export interface RemoteThreadsPort {
  readonly members: () => ReadonlyArray<{ readonly memberId: HubMemberId; readonly name: string }>;
  /** Bind an approval to this outgoing link locally, without sending anything. */
  readonly captureLink: (memberId: HubMemberId) => () => boolean;
  /**
   * Whether a member answers a signed request now, asked through its peer
   * grant route. Any answer, a refusal included, counts; only a member that
   * cannot be reached is false.
   */
  readonly reachable: (memberId: HubMemberId) => Promise<boolean>;
  readonly list: (memberId: HubMemberId) => Promise<RemoteThreadsListResult>;
  /**
   * What that member's grant lets this computer's agents do there. A member
   * from before the route answers `unsupported`; it stays listed without it.
   */
  readonly grant: (
    memberId: HubMemberId,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<RemoteThreadsGrantResult>;
  readonly capabilities?: (
    memberId: HubMemberId,
    request?: PeerThreadsCapabilitiesRequest,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<RemoteThreadsCapabilitiesResult>;
  readonly read: (
    memberId: HubMemberId,
    projectId: ProjectId,
    threadId: SiblingThreadId,
    options?: {
      readonly includeDoneForHelper?: boolean;
      readonly expectedCompletedTurnId?: string;
      readonly signal?: AbortSignal;
    },
  ) => Promise<RemoteThreadsReadResult>;
  readonly state: (
    memberId: HubMemberId,
    projectId: ProjectId,
    threadId: SiblingThreadId,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<RemoteThreadsStateResult>;
  /**
   * Asks a member to run one thread action there under the grant it gave this
   * computer. Nothing is queued: a member that does not answer is
   * `unreachable` at once, and one that does not know the route `unsupported`.
   */
  readonly act: (
    memberId: HubMemberId,
    request: PeerThreadActRequest,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<RemoteThreadsActResult>;
}

export interface RemoteThreadsClientOptions {
  readonly senders: Pick<HubMemberSenders, "target" | "listFullMembers" | "awaitingLink">;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly now: () => number;
  /** Only tests shorten it; absent, {@link PEER_THREAD_ACT_TIMEOUT_MS}. */
  readonly actTimeoutMs?: number;
}

export type RemoteThreadsGrantResult =
  | { readonly status: "granted"; readonly response: PeerThreadsGrantResponse }
  | {
      readonly status: "refused";
      readonly kind:
        | "unreachable"
        | "unsupported"
        | "unauthorized"
        | "rate-limited"
        | "unavailable";
    };

export type RemoteThreadsCapabilitiesResult =
  | { readonly status: "capabilities"; readonly response: PeerThreadsCapabilitiesResponse }
  | {
      readonly status: "refused";
      readonly kind:
        | "unreachable"
        | "unsupported"
        | "unauthorized"
        | "rate-limited"
        | "unavailable";
    };

type SendOutcome<TTransport extends "unreachable" | "unavailable"> =
  | { readonly status: "ok"; readonly body: string; readonly used: (() => void) | undefined }
  | {
      readonly status: "refused";
      readonly kind: TTransport | "unsupported" | "unauthorized" | "rate-limited" | "unavailable";
      /** The deadline passed after the request went: it may have run there. */
      readonly timedOut?: true;
      /** An older peer may refuse an unrecognized optional field on a read. */
      readonly invalidRequest?: true;
    };

/**
 * How long an action on another computer may take to answer. A launch of
 * several worktree threads there takes far longer than the eight seconds a
 * read gets, and an answer that comes after the deadline still ran.
 */
export const PEER_THREAD_ACT_TIMEOUT_MS = 120_000;

export function createRemoteThreadsClient(options: RemoteThreadsClientOptions): RemoteThreadsPort {
  const send = async <TTransport extends "unreachable" | "unavailable">(
    memberId: HubMemberId,
    path: string,
    body: unknown,
    onTransportFailure: TTransport,
    signal?: AbortSignal,
    limits?: { readonly timeoutMs: number; readonly maxResponseBytes: number },
  ): Promise<SendOutcome<TTransport>> => {
    const resolved = options.senders.target(String(memberId));
    if (
      resolved.status === "refused" ||
      resolved.member.role === "guest" ||
      String(resolved.member.memberId) === String(resolved.self)
    ) {
      return { status: "refused", kind: "unauthorized" };
    }
    const origin = memberOrigin(resolved.member);
    if (origin === undefined) {
      return { status: "refused", kind: onTransportFailure };
    }
    const identity = options.identity();
    const sent = await sendHubLinkRequest({
      transport: options.transport,
      target: {
        origin,
        pin: listenerPinFromDigest(resolved.member.listenerPin),
        ...(resolved.routes ? { routes: resolved.routes } : {}),
        ...(resolved.current ? { current: resolved.current } : {}),
      },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(resolved.self),
      recipientMemberId: String(resolved.member.memberId),
      method: "POST",
      path,
      body: JSON.stringify(body),
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: options.now(),
      ...(signal === undefined ? {} : { signal }),
      ...limits,
    });
    if (sent.status === "unreachable") {
      return sent.timedOut === true
        ? { status: "refused", kind: onTransportFailure, timedOut: true }
        : { status: "refused", kind: onTransportFailure };
    }
    const statusCode = sent.response.status;
    if (statusCode === 404 || statusCode === 405) {
      return { status: "refused", kind: "unsupported" };
    }
    if (statusCode === 429) {
      return { status: "refused", kind: "rate-limited" };
    }
    if (statusCode === 401 || statusCode === 403) {
      return { status: "refused", kind: "unauthorized" };
    }
    if (
      statusCode === 400 &&
      path === PEER_THREADS_ROUTES.capabilities &&
      resolved.current?.() !== false
    ) {
      return { status: "refused", kind: "unavailable", invalidRequest: true };
    }
    if (statusCode !== 200) {
      return { status: "refused", kind: "unavailable" };
    }
    try {
      const response = await sent.response.text();
      if (resolved.current?.() === false) {
        // An action may already have reached its destination. Retain the
        // caller's reservation and never return data under an old grant.
        return { status: "refused", kind: "unavailable" };
      }
      return { status: "ok", body: response, used: resolved.used };
    } catch {
      return { status: "refused", kind: onTransportFailure };
    }
  };

  return {
    members: () => options.senders.listFullMembers(),
    captureLink: (memberId) => {
      const target = options.senders.target(String(memberId));
      if (target.status === "refused") return () => false;
      if (target.current !== undefined) return target.current;
      // An older membership cannot supply approval for a new direct link.
      return () => {
        const live = options.senders.target(String(memberId));
        return live.status !== "refused" && live.current === undefined;
      };
    },
    reachable: async (memberId) => {
      const sent = await send(memberId, PEER_THREADS_ROUTES.grant, {}, "unreachable");
      return sent.status === "ok" || sent.kind !== "unreachable";
    },
    list: async (memberId) => {
      const sent = await send(memberId, PEER_THREADS_ROUTES.list, {}, "unreachable");
      if (sent.status === "refused") return sent;
      try {
        const response = decodePeerThreadsListResponse(JSON.parse(sent.body));
        // Refuse a response that claims a row belongs to a different member than asked.
        const allMatch = response.threads.every((row) => {
          const parsed = parseRemoteSiblingThreadReference(row.reference);
          return parsed !== undefined && String(parsed.memberId) === String(memberId);
        });
        if (!allMatch) return { status: "refused", kind: "unavailable" };
        sent.used?.();
        return { status: "listed", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    grant: async (memberId, callOptions) => {
      const sent = await send(
        memberId,
        PEER_THREADS_ROUTES.grant,
        {},
        "unreachable",
        callOptions?.signal,
      );
      if (sent.status === "refused") return sent;
      try {
        return {
          status: "granted",
          response: decodePeerThreadsGrantResponse(JSON.parse(sent.body)),
        };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    capabilities: async (memberId, request = {}, callOptions) => {
      const read = (body: PeerThreadsCapabilitiesRequest) =>
        send(
          memberId,
          PEER_THREADS_ROUTES.capabilities,
          body,
          "unreachable",
          callOptions?.signal,
          request.forComposer
            ? {
                timeoutMs: HUB_LINK_REQUEST_TIMEOUT_MS,
                maxResponseBytes: AGENT_MENTION_MAX_RESPONSE_BYTES,
              }
            : undefined,
        );
      let sent = await read(request);
      if (
        request.forComposer &&
        sent.status === "refused" &&
        sent.invalidRequest &&
        !callOptions?.signal?.aborted
      ) {
        // Pre-picker peers still know the eligible IDs and reasoning levels.
        // Retry only a schema rejection, with the very same Project and ceiling.
        const { forComposer: _, ...legacy } = request;
        sent = await read(legacy);
      }
      if (sent.status === "refused") return sent;
      try {
        const response = decodePeerThreadsCapabilitiesResponse(JSON.parse(sent.body));
        sent.used?.();
        return { status: "capabilities", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    read: async (memberId, projectId, threadId, callOptions) => {
      const sent = await send(
        memberId,
        PEER_THREADS_ROUTES.read,
        {
          projectId,
          threadId,
          ...(callOptions?.includeDoneForHelper === true ? { includeDoneForHelper: true } : {}),
          ...(callOptions?.expectedCompletedTurnId === undefined
            ? {}
            : { expectedCompletedTurnId: callOptions.expectedCompletedTurnId }),
        },
        "unavailable",
        callOptions?.signal,
        {
          timeoutMs: callOptions?.includeDoneForHelper === true ? 15_000 : 8_000,
          maxResponseBytes: MAX_PEER_THREAD_ACT_BODY_BYTES,
        },
      );
      if (sent.status === "refused") return sent;
      try {
        const response = decodePeerThreadReadResponse(JSON.parse(sent.body));
        const expectedRef = remoteSiblingThreadReference({ threadId, projectId, memberId });
        if (response.reference !== expectedRef) {
          return { status: "refused", kind: "unavailable" };
        }
        sent.used?.();
        return { status: "read", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    act: async (memberId, request, callOptions) => {
      const sent = await send(
        memberId,
        PEER_THREADS_ROUTES.act,
        request,
        "unreachable",
        callOptions?.signal,
        // The answer may carry a queued message of 120,000 characters, so it
        // gets the route's own 512 KiB rather than the transport's usual 256.
        {
          timeoutMs: options.actTimeoutMs ?? PEER_THREAD_ACT_TIMEOUT_MS,
          maxResponseBytes: MAX_PEER_THREAD_ACT_BODY_BYTES,
        },
      );
      if (sent.status === "refused") {
        return { status: "refused", kind: sent.timedOut === true ? "no-answer" : sent.kind };
      }
      try {
        const response = decodePeerThreadActResponse(JSON.parse(sent.body));
        if (!response.isError) sent.used?.();
        return { status: "acted", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    state: async (memberId, projectId, threadId, callOptions) => {
      // Keep a pre-upgrade wait or assignment pending without dialing an old
      // address. An explicit revocation still ends the wait.
      if (options.senders.awaitingLink?.(memberId))
        return { status: "refused", kind: "unavailable" };
      const sent = await send(
        memberId,
        PEER_THREADS_ROUTES.state,
        { projectId, threadId },
        "unavailable",
        callOptions?.signal,
      );
      if (sent.status === "refused") return sent;
      try {
        const response = decodePeerThreadStateResponse(JSON.parse(sent.body));
        sent.used?.();
        return { status: "state", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
  };
}
