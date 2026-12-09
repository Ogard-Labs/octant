// Outgoing signed client for cross-computer thread list, read, and state calls.
// Pinning, private-origin enforcement, and signing match delegation and thread
// move; nothing from a remote host is cached.

import {
  decodePeerThreadReadResponse,
  decodePeerThreadStateResponse,
  decodePeerThreadsListResponse,
  type HubMemberId,
  type PeerThreadReadResponse,
  type PeerThreadStateResponse,
  type PeerThreadsListResponse,
  type ProjectId,
  type SiblingThreadId,
} from "@octant/contracts";
import { parseRemoteSiblingThreadReference, remoteSiblingThreadReference } from "@octant/domain";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import type { HubHostIdentity } from "./hubService";
import { memberOrigin } from "./memberOrigin";
import type { HubMemberSenders } from "./memberSenders";
import { PEER_DELEGATION_ROUTES } from "./peerDelegationRoutes";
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

export interface RemoteThreadsPort {
  readonly members: () => ReadonlyArray<{ readonly memberId: HubMemberId; readonly name: string }>;
  /**
   * Whether a member answers a signed request now, asked through the same
   * Project listing the agents tool's capabilities reads. Any answer, a
   * refusal included, counts; only a member that cannot be reached is false.
   */
  readonly reachable: (memberId: HubMemberId) => Promise<boolean>;
  readonly list: (memberId: HubMemberId) => Promise<RemoteThreadsListResult>;
  readonly read: (
    memberId: HubMemberId,
    projectId: ProjectId,
    threadId: SiblingThreadId,
  ) => Promise<RemoteThreadsReadResult>;
  readonly state: (
    memberId: HubMemberId,
    projectId: ProjectId,
    threadId: SiblingThreadId,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<RemoteThreadsStateResult>;
}

export interface RemoteThreadsClientOptions {
  readonly senders: Pick<HubMemberSenders, "target" | "listFullMembers">;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly now: () => number;
}

type SendOutcome<TTransport extends "unreachable" | "unavailable"> =
  | { readonly status: "ok"; readonly body: string }
  | {
      readonly status: "refused";
      readonly kind: TTransport | "unsupported" | "unauthorized" | "rate-limited" | "unavailable";
    };

export function createRemoteThreadsClient(options: RemoteThreadsClientOptions): RemoteThreadsPort {
  const send = async <TTransport extends "unreachable" | "unavailable">(
    memberId: HubMemberId,
    path: string,
    body: unknown,
    onTransportFailure: TTransport,
    signal?: AbortSignal,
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
      target: { origin, pin: listenerPinFromDigest(resolved.member.listenerPin) },
      signHostPayload: identity.signing.signHostPayload,
      senderMemberId: String(resolved.self),
      recipientMemberId: String(resolved.member.memberId),
      method: "POST",
      path,
      body: JSON.stringify(body),
      headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
      now: options.now(),
      ...(signal === undefined ? {} : { signal }),
    });
    if (sent.status === "unreachable") {
      return { status: "refused", kind: onTransportFailure };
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
    if (statusCode !== 200) {
      return { status: "refused", kind: "unavailable" };
    }
    try {
      return { status: "ok", body: await sent.response.text() };
    } catch {
      return { status: "refused", kind: onTransportFailure };
    }
  };

  return {
    members: () => options.senders.listFullMembers(),
    reachable: async (memberId) => {
      const sent = await send(memberId, PEER_DELEGATION_ROUTES.projects, {}, "unreachable");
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
        return { status: "listed", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    read: async (memberId, projectId, threadId) => {
      const sent = await send(
        memberId,
        PEER_THREADS_ROUTES.read,
        { projectId, threadId },
        "unavailable",
      );
      if (sent.status === "refused") return sent;
      try {
        const response = decodePeerThreadReadResponse(JSON.parse(sent.body));
        const expectedRef = remoteSiblingThreadReference({ threadId, projectId, memberId });
        if (response.reference !== expectedRef) {
          return { status: "refused", kind: "unavailable" };
        }
        return { status: "read", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
    state: async (memberId, projectId, threadId, callOptions) => {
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
        return { status: "state", response };
      } catch {
        return { status: "refused", kind: "unavailable" };
      }
    },
  };
}
