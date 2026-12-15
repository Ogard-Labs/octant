import { HubMemberId, decodeHubOfferDelivery, decodeHubMirrorRequest } from "@octant/contracts";
import { Schema } from "effect";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { DirectComputerLinks } from "./directComputerLinks";
import { readDirectMessage } from "./directServiceLink";
import type { ProvisionService } from "./provisionService";
import type { SpokeProvisionService } from "./spokeProvisionService";

export const directSetupPath = "/api/computers/setup";
const memberId = Schema.decodeUnknownSync(HubMemberId);

export async function directSetup(
  request: Request,
  facts: RemoteRouteFacts | undefined,
  links: DirectComputerLinks,
  sent: ProvisionService,
  received: SpokeProvisionService,
) {
  const read = await readDirectMessage(request, facts, directSetupPath, 65_536, links.setupPeer);
  if (!read || read instanceof Response) return read;
  const { peer, body } = read;
  const denied = () => new Response(null, { status: 403 });
  let message:
    | { kind: "delivery"; value: ReturnType<typeof decodeHubOfferDelivery> }
    | { kind: "mirror"; value: ReturnType<typeof decodeHubMirrorRequest> };
  try {
    const value: unknown = JSON.parse(body);
    message =
      typeof value === "object" && value !== null && "offer" in value
        ? { kind: "delivery", value: decodeHubOfferDelivery(value) }
        : { kind: "mirror", value: decodeHubMirrorRequest(value) };
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!peer.current()) return denied();
  const sender = memberId(peer.peer.id);
  const result =
    message.kind === "delivery"
      ? peer.access.receiveSetup && (await received.receive(sender, message.value, peer))
      : peer.access.offerSetup && sent.serveMirror(sender, message.value.offerId, peer);
  if (!result || !peer.current()) return denied();
  if (result.status === "refused") return Response.json(result, { status: 403 });
  peer.used();
  return result.status === "served"
    ? new Response(result.bytes, { headers: { "content-type": "application/json" } })
    : new Response(null, { status: 204 });
}
