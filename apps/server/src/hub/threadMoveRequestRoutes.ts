// The routes behind a thread's cards about the person's computers, for a
// window on this host or a device the person paired, the phone app included:
// read and answer the agent's request to link a computer.
// Canonical: docs/design/hub-and-spokes.md "An agent asks to link a computer".

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type EventActor, type MovedThreadReference, type WindowId } from "@octant/contracts";
import {
  MOVE_PHONE_PATH,
  decodeMovePhoneAnswer,
  PERSONAL_MOVE_COMMAND_PATH,
  PERSONAL_MOVE_MAX_BYTES,
  RECEIVED_MOVES_PATH,
  type ReceivedMoves,
  decodePersonalMoveCommand,
  encodePersonalMoveResult,
  decodeMovedThreadReference,
  decodeThreadMoveRequestCommand,
  type ThreadMoveRequestOutcome,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { principalIsDirectlyPaired } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { isDeviceMoveCommand, type PersonalThreadMoves } from "../environment/personalThreadMoves";
import {
  authenticateRoutePrincipal,
  boundPrincipalIsAgent,
  boundPrincipalIsThePerson,
  retainRouteAdmissionCurrent,
} from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ComputerLinkRequests } from "../environment/computerLinkRequests";

export const THREAD_MOVE_REQUEST_ROUTES = {
  read: "/api/thread-move-requests",
  commands: "/api/thread-move-requests/commands",
} as const;

const MAX_BODY_BYTES = 4_096;

export interface ThreadMoveRequestRouteOptions {
  readonly received?: (windowId: WindowId) => ReceivedMoves;
  readonly requestMove?: (thread: MovedThreadReference, deviceId: string) => boolean;
  readonly transfer?: Pick<PersonalThreadMoves, "command">;
  readonly phones?: Pick<
    import("../environment/movePhoneApprovals").MovePhoneApprovals,
    "list" | "answer"
  >;
  readonly proposals?: Pick<PersonalThreadMoves, "suggestion" | "dismiss">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** The agent's request that the person link a computer. */
  readonly links?: Pick<ComputerLinkRequests, "shown" | "answer">;
  /** Whether the caller may see and answer the thread's cards. */
  readonly authorizeThread: (input: {
    readonly thread: MovedThreadReference;
    readonly windowId: WindowId;
  }) => boolean;
  readonly now?: () => number;
}

export function createThreadMoveRequestRouteHandler(options: ThreadMoveRequestRouteOptions) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const read = url.pathname === THREAD_MOVE_REQUEST_ROUTES.read;
    const received = url.pathname === RECEIVED_MOVES_PATH;
    const transfer = url.pathname === PERSONAL_MOVE_COMMAND_PATH;
    const phone = url.pathname === MOVE_PHONE_PATH;
    if (
      !phone &&
      !received &&
      !transfer &&
      !read &&
      url.pathname !== THREAD_MOVE_REQUEST_ROUTES.commands
    )
      return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return respond({ error: "Computer link card origin is not allowed." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: headers(origin) });
    }
    if (
      phone
        ? request.method !== "GET" && request.method !== "POST"
        : read || received
          ? request.method !== "GET"
          : request.method !== "POST"
    ) {
      return respond({ error: "Computer link card method is not supported." }, 405, origin);
    }
    // An agent's grant never answers a computer link card, as it never answers an approval.
    if (boundPrincipalIsAgent(request)) {
      return respond({ error: "Computer link card request is unauthorized." }, 401, origin);
    }
    let windowId: WindowId;
    let localCurrent: (() => boolean) | undefined;
    let deviceCurrent: (() => boolean) | undefined;
    // The journal names who answered a card: a paired device by its id, so its
    // answer is never recorded as the person here.
    let actor: EventActor;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: options.windowAuthorityStore,
        now: (options.now ?? Date.now)(),
      });
      if (phone) {
        const { principal } = context;
        const current = retainRouteAdmissionCurrent({
          request,
          context,
          store: options.windowAuthorityStore,
          now: options.now ?? Date.now,
        });
        if (
          !options.phones ||
          principal.kind !== "remote-device" ||
          principal.admittedBy !== "host-person" ||
          principal.accessLevel !== undefined ||
          !current() ||
          url.search
        )
          return respond({ error: "Use the selected directly paired phone." }, 403, origin);
        if (request.method === "GET")
          return respond(options.phones.list(principal.deviceId), 200, origin);
        let decision;
        try {
          const body = await request.text();
          if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw Error("size");
          decision = decodeMovePhoneAnswer(JSON.parse(body));
        } catch {
          return respond({ error: "Invalid phone decision." }, 400, origin);
        }
        return current() &&
          options.phones.answer(principal.deviceId, decision.requestId, decision.approve)
          ? respond({ status: "answered" }, 200, origin)
          : respond({ status: "refused" }, 409, origin);
      }
      if (received) {
        if (
          !options.received ||
          context.principal.kind !== "local-window" ||
          !boundPrincipalIsThePerson(request)
        )
          return respond(
            { error: "A local window is required to list received threads." },
            403,
            origin,
          );
        if (url.search) return respond({ error: "Received threads take no scope." }, 400, origin);
        return respond(options.received(context.scopeId), 200, origin);
      }
      if (transfer) {
        // A window here, or a device this host's person paired directly at
        // Full. The service checks the device's registration again at each step.
        const refused = () =>
          respond(
            { error: "Move a conversation from its computer or a device paired with Full access." },
            403,
            origin,
          );
        const { principal } = context;
        const byDevice = principal.kind === "remote-device";
        if (
          !options.transfer ||
          !boundPrincipalIsThePerson(request) ||
          (byDevice && !principalIsDirectlyPaired(principal))
        )
          return refused();
        const current = retainRouteAdmissionCurrent({
          request,
          context,
          store: options.windowAuthorityStore,
          now: options.now ?? Date.now,
        });
        let command;
        try {
          const body = await request.text();
          // A local file selection can exceed the small card-answer envelope.
          if (url.search || Buffer.byteLength(body) > PERSONAL_MOVE_MAX_BYTES)
            throw new Error("Invalid move.");
          command = decodePersonalMoveCommand(JSON.parse(body));
        } catch {
          return respond({ error: "Invalid move." }, 400, origin);
        }
        if (byDevice && !isDeviceMoveCommand(command)) return refused();
        return respond(
          encodePersonalMoveResult(
            await options.transfer.command(
              command,
              eventActorForPrincipal(principal),
              current,
              context.scopeId,
            ),
          ),
          200,
          origin,
        );
      }
      if (context.principal.kind === "local-window" && boundPrincipalIsThePerson(request))
        localCurrent = retainRouteAdmissionCurrent({
          request,
          context,
          store: options.windowAuthorityStore,
          now: options.now ?? Date.now,
        });
      if (
        context.principal.kind === "remote-device" &&
        context.principal.admittedBy === "host-person" &&
        context.principal.accessLevel === undefined
      )
        deviceCurrent = retainRouteAdmissionCurrent({
          request,
          context,
          store: options.windowAuthorityStore,
          now: options.now ?? Date.now,
        });
      windowId = context.scopeId;
      actor = eventActorForPrincipal(context.principal);
    } catch (error) {
      return respond(
        { error: "Computer link card request is unauthorized." },
        error instanceof WindowAuthorityError ? 401 : 400,
        origin,
      );
    }
    if (read) {
      let thread: MovedThreadReference;
      try {
        if (url.searchParams.size !== 2) throw new Error("target");
        thread = decodeMovedThreadReference({
          mode: url.searchParams.get("mode"),
          threadId: url.searchParams.get("threadId"),
        });
      } catch {
        return respond({ error: "Computer link card target is invalid." }, 400, origin);
      }
      if (!options.authorizeThread({ thread, windowId })) {
        return respond({ status: "read" } satisfies ThreadMoveRequestsRead, 200, origin);
      }
      const link = thread.mode === THREAD_ROUTE.text ? undefined : options.links?.shown(thread);
      const move = localCurrent?.() ? options.proposals?.suggestion(thread) : undefined;
      const answer: ThreadMoveRequestsRead = {
        status: "read",
        ...(link === undefined ? {} : { link }),
        ...(move ? { move } : {}),
      };
      return respond(answer, 200, origin);
    }
    if (url.search !== "") {
      return respond({ error: "Computer link card target is invalid." }, 400, origin);
    }
    let command;
    try {
      const text = await request.text();
      if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new Error("size");
      command = decodeThreadMoveRequestCommand(JSON.parse(text));
    } catch {
      return respond({ error: "Computer link card command is invalid." }, 400, origin);
    }
    const refused = (reason: Extract<ThreadMoveRequestOutcome, { status: "refused" }>["reason"]) =>
      respond({ status: "refused", reason } satisfies ThreadMoveRequestOutcome, 200, origin);
    if (command.kind === "request-move") {
      if (
        !deviceCurrent?.() ||
        actor.kind !== "remote-device" ||
        !options.requestMove?.(command.thread, actor.deviceId)
      )
        return refused("refused");
      return respond({ status: "answered" } satisfies ThreadMoveRequestOutcome, 200, origin);
    }
    if (!options.authorizeThread({ thread: command.thread, windowId })) return refused("refused");
    if (command.kind === "dismiss-move") {
      if (!localCurrent?.()) return refused("refused");
      return options.proposals?.dismiss(command.thread, command.requestId)
        ? respond({ status: "answered" } satisfies ThreadMoveRequestOutcome, 200, origin)
        : refused("no-such-request");
    }
    if (command.thread.mode === THREAD_ROUTE.text) return refused("refused");
    const answered = options.links?.answer({
      thread: command.thread,
      requestId: String(command.requestId),
      answer: command.answer,
      ...(command.memberId === undefined ? {} : { memberId: String(command.memberId) }),
      actor,
    });
    return answered === "answered"
      ? respond({ status: "answered" } satisfies ThreadMoveRequestOutcome, 200, origin)
      : refused(answered ?? "no-such-request");
  };
}

function headers(origin: string | null): Record<string, string> {
  return {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...loopbackCorsHeaders(
      origin,
      "GET, POST, OPTIONS",
      "content-type, x-octant-window-capability",
    ),
  };
}

function respond(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}
