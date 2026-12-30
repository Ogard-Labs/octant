import type {
  HubOfferDelivery,
  HubMirrorRequest,
  HubSignInDelivery,
  HubSignInOutcomeReport,
  ComputerEndpoint,
  DirectWakeRequest,
  DirectPushRequest,
} from "@octant/contracts";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { MemberSignedRequest } from "./memberSenders";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import { readBody } from "./linkedRequestBody";
import type { HubHostIdentity } from "./hubLink";
import type { HubTransport } from "./pinnedHubTransport";
import type { PrivateComputerRoutes } from "./privateRouteOrder";

export type DirectServiceLink = {
  readonly transport: HubTransport;
  readonly identity: () => HubHostIdentity;
  readonly now: () => number;
};

export async function sendDirectMessage(
  options: DirectServiceLink,
  peer: {
    readonly peer: ComputerEndpoint;
    readonly current: () => boolean;
    readonly routes: PrivateComputerRoutes | undefined;
  },
  path: string,
  message:
    | DirectWakeRequest
    | DirectPushRequest
    | HubSignInDelivery
    | HubSignInOutcomeReport
    | HubOfferDelivery
    | HubMirrorRequest,
  maxResponseBytes: number,
  timeoutMs?: number,
) {
  if (!peer.current()) return;
  const { signing, hostId } = options.identity();
  const answer = await sendHubLinkRequest({
    transport: options.transport,
    target: {
      origin: peer.peer.origin,
      pin: listenerPinFromDigest(peer.peer.pin),
      ...(peer.routes ? { routes: peer.routes } : {}),
      current: peer.current,
    },
    senderMemberId: hostId,
    recipientMemberId: peer.peer.id,
    signHostPayload: signing.signHostPayload,
    method: "POST",
    path,
    headers: { [HUB_PEER_KEY_HEADER]: signing.hostPublicKey },
    body: JSON.stringify(message),
    now: options.now(),
    ...(timeoutMs ? { timeoutMs } : {}),
    maxResponseBytes,
  });
  if (answer.status === "answered" && peer.current()) return answer.response;
}

export async function readDirectMessage<
  Peer extends { readonly verify: (request: MemberSignedRequest) => boolean },
>(
  request: Request,
  facts: RemoteRouteFacts | undefined,
  path: string,
  maxBytes: number,
  resolve: (id: string) => Peer | undefined,
) {
  const url = new URL(request.url);
  if (url.pathname !== path) return;
  if (request.method !== "POST" || url.search) return new Response(null, { status: 405 });
  if (
    facts?.relayed ||
    (facts?.sourceClass !== "lan-private" && facts?.sourceClass !== "tailscale")
  )
    return new Response(null, { status: 403 });
  const header = request.headers.get(HUB_LINK_HEADER);
  const id = header?.split(".", 2)[1];
  const peer = id && resolve(id);
  if (!peer) return new Response(null, { status: 403 });
  const body = await readBody(request, maxBytes);
  if (body === undefined) return new Response(null, { status: 413 });
  if (
    !peer.verify({
      header,
      publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
      method: "POST",
      path,
      body,
    })
  )
    return new Response(null, { status: 403 });
  return { peer, body };
}
