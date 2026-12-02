import type { RosterMember } from "@octant/contracts";
import {
  PERSON_MEMORY_SYNC_MAX_BYTES,
  PERSON_MEMORY_SYNC_PATH,
  PersonMemorySyncRequest,
  PersonMemorySyncResponse,
  type PersonMemorySyncComputer,
} from "@octant/contracts/person-memory";
import { Schema } from "effect";
import { listenerPinFromDigest } from "../hub/hubCrypto";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "../hub/hubLink";
import type { HubHostIdentity } from "../hub/hubService";
import { memberOrigin } from "../hub/memberOrigin";
import type { HubMemberSenders } from "../hub/memberSenders";
import type { HubTransport } from "../hub/pinnedHubTransport";
import { originIsPrivate } from "../hub/privateListenerReading";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import {
  sameMemoryComputer,
  type PersonMemorySynchronization,
  type PersonMemorySyncNetwork,
} from "./personMemorySynchronization";

const decodeRequest = Schema.decodeUnknownSync(PersonMemorySyncRequest, {
  onExcessProperty: "error",
});
const decodeResponse = Schema.decodeUnknownSync(PersonMemorySyncResponse, {
  onExcessProperty: "error",
});

function computerFor(member: RosterMember): PersonMemorySyncComputer {
  return {
    id: String(member.memberId),
    name: member.name,
    key: member.identityKeyFingerprint,
    pin: member.listenerPin,
  };
}

export function createPersonMemorySyncTransport(input: {
  readonly senders: HubMemberSenders;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly synchronization: Pick<PersonMemorySynchronization, "receive">;
  readonly now: () => number;
}): {
  readonly network: PersonMemorySyncNetwork;
  readonly route: (request: Request, facts?: RemoteRouteFacts) => Promise<Response | undefined>;
} {
  const currentTarget = (id: string) => {
    const target = input.senders.target(id);
    if (target.status !== "member" || target.member.role === "guest" || String(target.self) === id)
      return undefined;
    const origin = memberOrigin(target.member);
    if (origin === undefined || !originIsPrivate(origin)) return undefined;
    return { self: target.self, computer: computerFor(target.member), origin };
  };

  return {
    network: {
      computers: () =>
        input.senders.listFullMembers().flatMap(({ memberId }) => {
          const target = currentTarget(String(memberId));
          return target === undefined ? [] : [target.computer];
        }),
      ownKey: () => input.identity().signing.hostKeyFingerprint,
      enrollmentRevoked: (computer) => {
        // A member can lack a private address while its enrolled identity is still current.
        const target = input.senders.target(computer.id);
        if (target.status === "refused") {
          return target.kind === "hub-revoked" || target.kind === "not-in-roster";
        }
        return (
          target.member.role === "guest" ||
          !sameMemoryComputer(computerFor(target.member), computer)
        );
      },
      request: async (computer, request, signal) => {
        const target = currentTarget(computer.id);
        if (target === undefined) return undefined;
        if (!sameMemoryComputer(target.computer, computer)) return "revoked";
        const identity = input.identity();
        const result = await sendHubLinkRequest({
          transport: input.transport,
          target: { origin: target.origin, pin: listenerPinFromDigest(computer.pin) },
          signHostPayload: identity.signing.signHostPayload,
          senderMemberId: String(target.self),
          recipientMemberId: computer.id,
          method: "POST",
          path: PERSON_MEMORY_SYNC_PATH,
          body: JSON.stringify(request),
          headers: { [HUB_PEER_KEY_HEADER]: identity.signing.hostPublicKey },
          now: input.now(),
          signal,
          maxResponseBytes: PERSON_MEMORY_SYNC_MAX_BYTES,
        });
        const current = currentTarget(computer.id);
        if (signal.aborted || current === undefined || result.status !== "answered")
          return undefined;
        if (!sameMemoryComputer(current.computer, computer) || result.response.status === 410)
          return "revoked";
        if (result.response.status !== 200) return undefined;
        return decodeResponse(JSON.parse(await result.response.text()));
      },
    },
    route: async (request, facts) => {
      const url = new URL(request.url);
      if (url.pathname !== PERSON_MEMORY_SYNC_PATH) return undefined;
      if (request.method !== "POST" || url.search !== "")
        return new Response(null, { status: 405 });
      const headers = { "cache-control": "no-store" };
      if (
        facts?.relayed === true ||
        (facts?.sourceClass !== "lan-private" && facts?.sourceClass !== "tailscale")
      ) {
        return new Response(null, { status: 403, headers });
      }
      const body = await request.text();
      const authenticated = input.senders.authenticate({
        header: request.headers.get(HUB_LINK_HEADER),
        publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
        method: request.method,
        path: url.pathname,
        body,
      });
      if (authenticated.status !== "member") return new Response(null, { status: 403, headers });
      const target = currentTarget(String(authenticated.member.memberId));
      if (
        target === undefined ||
        !sameMemoryComputer(target.computer, computerFor(authenticated.member))
      ) {
        return new Response(null, { status: 403, headers });
      }
      let decoded: PersonMemorySyncRequest;
      try {
        decoded = decodeRequest(JSON.parse(body));
      } catch {
        return new Response(null, { status: 400, headers });
      }
      const response = input.synchronization.receive(target.computer, decoded);
      return response === undefined
        ? new Response(null, { status: 410, headers })
        : Response.json(response, { headers });
    },
  };
}
