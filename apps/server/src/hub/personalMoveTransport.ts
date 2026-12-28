import {
  PERSONAL_MOVE_PATH,
  PERSONAL_MOVE_MAX_BYTES,
  decodePersonalMoveRequest,
  decodePersonalMoveReply,
  encodePersonalMoveRequest,
  encodePersonalMoveReply,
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
  const canCheckpoint = (id: string, direction: "send" | "receive") =>
    id !== self() && senders.canCheckpoint?.(id, direction) === true;
  const returning = (request: PersonalMoveRequest) =>
    request.kind === "checkpoint-probe" || request.kind === "checkpoint-continued";
  const preparing = (request: PersonalMoveRequest) =>
    (request.kind === "check" && request.withCheckpoint) ||
    ("move" in request && !!request.move.checkpoint);
  async function transmitRequest(
    memberId: string,
    request: PersonalMoveRequest,
    timeoutMs: number,
  ): Promise<PersonalMoveReply | undefined> {
    const reverse = returning(request);
    const checkpoint = preparing(request);
    const allowed = () =>
      reverse
        ? canCheckpoint(memberId, "receive")
        : checkpoint
          ? canCheckpoint(memberId, "send")
          : permitted(memberId, "send");
    if (!allowed()) return reverse ? { status: "refused" } : undefined;
    const resolved = senders.target(memberId);
    if (
      resolved.status !== "member" ||
      resolved.member.role === "guest" ||
      String(resolved.member.memberId) !== memberId ||
      String(resolved.self) !== self()
    )
      return reverse ? { status: "refused" } : undefined;
    const origin = memberOrigin(resolved.member);
    if (!origin) return reverse ? { status: "refused" } : undefined;
    const { signing } = options.identity();
    try {
      const transmit = (packet: PersonalMoveRequest) =>
        sendHubLinkRequest({
          transport: options.transport,
          target: {
            origin,
            pin: listenerPinFromDigest(resolved.member.listenerPin),
            ...(resolved.routes ? { routes: resolved.routes } : {}),
            current: () => resolved.current?.() !== false && allowed(),
          },
          signHostPayload: signing.signHostPayload,
          senderMemberId: self(),
          recipientMemberId: memberId,
          method: "POST",
          path: PERSONAL_MOVE_PATH,
          body: JSON.stringify(encodePersonalMoveRequest(packet)),
          headers: { [HUB_PEER_KEY_HEADER]: signing.hostPublicKey },
          now: Date.now(),
          timeoutMs,
          // Only a readiness check can list multiple matching Projects.
          maxResponseBytes: request.kind === "check" ? 64 * 1024 : 4096,
        });
      let sent = await transmit(request);
      // A peer can support Code continuation and still reject the newer
      // note flag. Downgrade one capability at a time, only for read-only checks.
      if (request.kind === "check" && !request.withCheckpoint) {
        const rejected = () =>
          sent.status !== "unreachable" &&
          sent.response.status === 400 &&
          resolved.current?.() !== false &&
          allowed();
        const { withNote, ...withoutNote } = request;
        if (withNote && rejected()) sent = await transmit(withoutNote);
        const { offerCheckoutStart, ...legacy } = withoutNote;
        if (offerCheckoutStart && rejected()) sent = await transmit(legacy);
      }
      // Only an unanswered probe permits a local continuation. An HTTP
      // refusal, a stale link or a failed identity check is not sleep.
      if (sent.status === "unreachable")
        return sent.transportRefused && reverse ? { status: "refused" } : undefined;
      if (sent.response.status !== 200) return reverse ? { status: "refused" } : undefined;
      const reply = decodePersonalMoveReply(await sent.response.json());
      if (resolved.current?.() === false || !allowed()) return undefined;
      if (activated(request, reply) || (checkpoint && reply.status === "prepared"))
        resolved.used?.();
      return reply;
    } catch {
      return reverse ? { status: "refused" } : undefined;
    }
  }

  return {
    self,
    targets: () => senders.listFullMembers().filter((t) => permitted(t.memberId, "send")),
    permitted,
    canCheckpoint,
    send: (memberId: string, request: PersonalMoveRequest) =>
      transmitRequest(memberId, request, 30_000),
    sendCheckpointRequest: (
      memberId: string,
      request: Extract<PersonalMoveRequest, { kind: "checkpoint-probe" | "checkpoint-continued" }>,
      timeoutMs: number,
    ) => transmitRequest(memberId, request, timeoutMs),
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
        (!permitted(sender.member.memberId, "receive") &&
          !canCheckpoint(sender.member.memberId, "send"))
      )
        return refused(403, "unauthorized");
      let message: PersonalMoveRequest;
      try {
        message = decodePersonalMoveRequest(JSON.parse(body));
      } catch {
        return refused(400, "invalid");
      }
      const id = sender.member.memberId;
      const allowed = () =>
        returning(message)
          ? canCheckpoint(id, "send")
          : preparing(message)
            ? canCheckpoint(id, "receive")
            : permitted(id, "receive");
      if (!allowed()) return refused(403, "unauthorized");
      const result = await moves.receive(id, message);
      if (sender.current?.() === false || !allowed()) return refused(403, "unauthorized");
      if (activated(message, result) || (preparing(message) && result.status === "prepared"))
        sender.used?.();
      return Response.json(encodePersonalMoveReply(result), {
        headers: { "cache-control": "no-store" },
      });
    },
  };
}
