import {
  HubMemberId,
  decodeHubSignInDelivery,
  decodeHubSignInOutcomeReport,
} from "@octant/contracts";
import { Schema } from "effect";
import type { RemoteRouteFacts } from "../remoteRoutePolicy";
import type { DirectComputerLinks } from "./directComputerLinks";
import { readDirectMessage } from "./directServiceLink";
import type { SignInService } from "./signInService";
import type { SpokeSignInService } from "./spokeSignInService";

export const directSignInPath = "/api/computers/sign-in";
export type SetupPeer = NonNullable<ReturnType<DirectComputerLinks["setupPeer"]>>;
export type SetupLinks = () => Pick<DirectComputerLinks, "setupPeer" | "has" | "setupComputers">;
const memberId = Schema.decodeUnknownSync(HubMemberId);

export async function directSignIn(
  request: Request,
  facts: RemoteRouteFacts | undefined,
  links: DirectComputerLinks,
  sent: SignInService,
  received: SpokeSignInService,
) {
  const read = await readDirectMessage(request, facts, directSignInPath, 1024, links.setupPeer);
  if (!read || read instanceof Response) return read;
  const { peer, body } = read;
  const denied = () => new Response(null, { status: 403 });
  let message;
  try {
    const value: unknown = JSON.parse(body);
    message =
      typeof value === "object" && value !== null && "outcome" in value
        ? decodeHubSignInOutcomeReport(value)
        : decodeHubSignInDelivery(value);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!peer.current()) return denied();
  const sender = memberId(peer.peer.id);
  const result =
    "outcome" in message
      ? peer.access.requestSignIn && sent.receiveOutcome(sender, message, peer.version)
      : peer.access.receiveSignIn && (await received.receive(sender, message, peer));
  if (!result || !peer.current()) return denied();
  if (result.status === "refused") return Response.json(result, { status: 403 });
  peer.used();
  return new Response(null, { status: 204 });
}
