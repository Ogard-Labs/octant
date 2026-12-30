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
import type { HubHostIdentity } from "../hub/hubLink";
import type { MemberSignedRequest } from "../hub/memberSenders";
import type { DirectComputerLinks } from "../hub/directComputerLinks";
import type { HubTransport } from "../hub/pinnedHubTransport";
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

export function createPersonMemorySyncTransport(input: {
  readonly links: Pick<
    DirectComputerLinks,
    "memoryPeer" | "memoryPeerIds" | "memoryRevoked" | "has"
  >;
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
  readonly synchronization: Pick<PersonMemorySynchronization, "receive">;
  readonly now: () => number;
}): {
  readonly network: PersonMemorySyncNetwork;
  readonly route: (request: Request, facts?: RemoteRouteFacts) => Promise<Response | undefined>;
} {
  const { links } = input;
  function currentTarget(id: string, signed?: MemberSignedRequest) {
    const direct = links.has(id) ? links.memoryPeer(id) : undefined;
    if (!direct || (signed && !direct.verify(signed))) return undefined;
    const { peer, self, memoryReset, current, used } = direct;
    const computer: PersonMemorySyncComputer = {
      id: peer.id,
      name: peer.name,
      key: peer.fingerprint,
      pin: peer.pin,
      ...(memoryReset === undefined ? {} : { memoryReset }),
    };
    return { self, computer, origin: peer.origin, routes: direct.routes, current, used };
  }

  return {
    network: {
      computers: () =>
        links.memoryPeerIds().flatMap((id) => {
          const target = currentTarget(id);
          return target === undefined ? [] : [target.computer];
        }),
      ownKey: () => input.identity().signing.hostKeyFingerprint,
      // A computer that is no longer linked keeps what it synchronized: only a
      // link that was withdrawn on purpose says its enrollment is over.
      enrollmentRevoked: (computer) => links.has(computer.id) && links.memoryRevoked(computer),
      request: async (computer, request, signal) => {
        const target = currentTarget(computer.id);
        if (target === undefined) return undefined;
        if (!sameMemoryComputer(target.computer, computer)) return "revoked";
        const identity = input.identity();
        const result = await sendHubLinkRequest({
          transport: input.transport,
          target: {
            origin: target.origin,
            pin: listenerPinFromDigest(computer.pin),
            ...(target.routes ? { routes: target.routes } : {}),
            current: target.current,
          },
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
        if (signal.aborted || !target.current() || result.status !== "answered") return;
        if (result.response.status === 410) return "revoked";
        if (result.response.status !== 200) return;
        const response = decodeResponse(JSON.parse(await result.response.text()));
        if (signal.aborted || !target.current()) return;
        if (response.accepted) target.used?.();
        return response;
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
      const header = request.headers.get(HUB_LINK_HEADER);
      const id = header?.split(".", 2)[1];
      if (!id) return new Response(null, { status: 403, headers });
      const target = currentTarget(id, {
        header,
        publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
        method: request.method,
        path: url.pathname,
        body,
      });
      if (!target || !target.current()) {
        return new Response(null, { status: 403, headers });
      }
      let decoded: PersonMemorySyncRequest;
      try {
        decoded = decodeRequest(JSON.parse(body));
      } catch {
        return new Response(null, { status: 400, headers });
      }
      const response = input.synchronization.receive(target.computer, decoded);
      if (response?.accepted) target.used?.();
      return response === undefined
        ? new Response(null, { status: 410, headers })
        : Response.json(response, { headers });
    },
  };
}
