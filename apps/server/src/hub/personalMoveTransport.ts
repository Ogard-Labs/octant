import {
  PERSONAL_MOVE_PATH,
  PERSONAL_MOVE_MAX_BYTES,
  decodePersonalMoveRequest,
  decodePersonalMoveReply,
  type PersonalMoveReply,
  type PersonalMoveRequest,
} from "@octant/contracts/thread-move-requests";
import type { PersonalThreadMoves } from "../environment/personalThreadMoves";
import { listenerPinFromDigest } from "./hubCrypto";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER, sendHubLinkRequest } from "./hubLink";
import { readBody, refused } from "./hubLinkRoutes";
import type { HubHostIdentity } from "./hubService";
import { memberOrigin } from "./memberOrigin";
import type { HubMemberSenders } from "./memberSenders";
import type { HubTransport } from "./pinnedHubTransport";

function activated(request: PersonalMoveRequest, reply: PersonalMoveReply) {
  return (
    request.kind === "activate" &&
    reply.status === "active" &&
    request.move.moveId === reply.moveId &&
    request.move.digest === reply.digest &&
    request.destinationThreadId === reply.destinationThreadId
  );
}

export function personalMoveTransport(options: {
  readonly senders: HubMemberSenders & {
    readonly canMoveThreads?: (id: string, direction: "send" | "receive") => boolean;
  };
  readonly identity: () => HubHostIdentity;
  readonly transport: HubTransport;
}) {
  const { senders } = options;
  const self = () => String(options.identity().hostId);
  // A roster entry, thread-read grant or agent action grant never authorizes a move.
  const permitted = (id: string, direction: "send" | "receive") =>
    id !== self() && senders.canMoveThreads?.(id, direction) === true;
  return {
    self,
    targets: () => senders.listFullMembers().filter((t) => permitted(t.memberId, "send")),
    permitted,
    async send(memberId: string, request: PersonalMoveRequest) {
      if (!permitted(memberId, "send")) return undefined;
      const resolved = senders.target(memberId);
      if (
        resolved.status !== "member" ||
        resolved.member.role === "guest" ||
        String(resolved.member.memberId) !== memberId ||
        String(resolved.self) !== self()
      )
        return undefined;
      const origin = memberOrigin(resolved.member);
      if (!origin) return undefined;
      const { signing } = options.identity();
      try {
        const transmit = (packet: PersonalMoveRequest) =>
          sendHubLinkRequest({
            transport: options.transport,
            target: {
              origin,
              pin: listenerPinFromDigest(resolved.member.listenerPin),
              ...(resolved.routes ? { routes: resolved.routes } : {}),
              current: () => resolved.current?.() !== false && permitted(memberId, "send"),
            },
            signHostPayload: signing.signHostPayload,
            senderMemberId: self(),
            recipientMemberId: memberId,
            method: "POST",
            path: PERSONAL_MOVE_PATH,
            body: JSON.stringify(packet),
            headers: { [HUB_PEER_KEY_HEADER]: signing.hostPublicKey },
            now: Date.now(),
            timeoutMs: 30_000,
            // Only a readiness check can list multiple matching Projects.
            maxResponseBytes: request.kind === "check" ? 64 * 1024 : 4096,
          });
        let sent = await transmit(request);
        // A peer can support Code continuation and still reject the newer
        // note flag. Downgrade one capability at a time, only for read-only checks.
        if (request.kind === "check") {
          const rejected = () =>
            sent.status !== "unreachable" &&
            sent.response.status === 400 &&
            resolved.current?.() !== false &&
            permitted(memberId, "send");
          const { withNote, ...withoutNote } = request;
          if (withNote && rejected()) sent = await transmit(withoutNote);
          const { offerCodeContinuation, ...legacy } = withoutNote;
          if (offerCodeContinuation && rejected()) sent = await transmit(legacy);
        }
        if (sent.status === "unreachable" || sent.response.status !== 200) return undefined;
        const reply = decodePersonalMoveReply(await sent.response.json());
        if (resolved.current?.() === false || !permitted(memberId, "send")) return undefined;
        if (activated(request, reply)) resolved.used?.();
        return reply;
      } catch {
        return undefined;
      }
    },
    async route(
      request: Request,
      moves: Pick<PersonalThreadMoves, "receive">,
    ): Promise<Response | undefined> {
      const url = new URL(request.url);
      if (url.pathname !== PERSONAL_MOVE_PATH) return undefined;
      if (request.method !== "POST" || url.search !== "") return refused(405, "invalid");
      const body = await readBody(request, PERSONAL_MOVE_MAX_BYTES);
      if (body === undefined) return refused(413, "invalid");
      const sender = senders.authenticate({
        header: request.headers.get(HUB_LINK_HEADER),
        publicKey: request.headers.get(HUB_PEER_KEY_HEADER),
        method: "POST",
        path: PERSONAL_MOVE_PATH,
        body,
      });
      if (sender.status !== "member") return refused(401, "unauthenticated");
      if (
        sender.member.role === "guest" ||
        String(sender.selfMemberId) !== self() ||
        !permitted(sender.member.memberId, "receive")
      )
        return refused(403, "unauthorized");
      let message;
      try {
        message = decodePersonalMoveRequest(JSON.parse(body));
      } catch {
        return refused(400, "invalid");
      }
      const result = await moves.receive(sender.member.memberId, message);
      if (sender.current?.() === false || !permitted(sender.member.memberId, "receive"))
        return refused(403, "unauthorized");
      if (activated(message, result)) sender.used?.();
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    },
  };
}
