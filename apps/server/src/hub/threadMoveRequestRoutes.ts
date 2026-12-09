// The routes behind a thread's cards about the person's computers, for a
// window on this host or a device the person paired, the phone app included:
// read the agent's waiting move request and whether the thread moved in
// limited, accept or decline the request, adopt a limited thread, and answer
// the agent's request to link a computer. Anyone who may answer the thread's
// approvals answers its move card; only a person here adopts a thread, from a
// window or a device paired at Full, never an agent's grant, a device paired
// below Full, or a device another computer's person reached it with.
// Canonical: docs/design/hub-and-spokes.md "Moving a thread to another member".

import {
  type EventActor,
  type MovedThreadReference,
  type ThreadMoveStartOutcome,
  type ThreadMoveStartRequest,
  type WindowId,
} from "@octant/contracts";
import {
  decodeMovedThreadReference,
  decodeThreadMoveRequestCommand,
  type PendingThreadMoveRequest,
  type ThreadMoveRequestOutcome,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { eventActorForPrincipal } from "../principalEventActor";
import {
  authenticateRoutePrincipal,
  boundPrincipalIsAgent,
  boundPrincipalIsHubIntroduced,
  boundPrincipalIsRestricted,
} from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { LimitedArrival } from "./threadMoveJournal";
import type { ThreadMoveRequests } from "./threadMoveRequests";
import type { ComputerLinkRequests } from "../environment/computerLinkRequests";

export const THREAD_MOVE_REQUEST_ROUTES = {
  read: "/api/thread-move-requests",
  commands: "/api/thread-move-requests/commands",
} as const;

const MAX_BODY_BYTES = 4_096;

export interface ThreadMoveRequestRouteOptions {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly requests: Pick<ThreadMoveRequests, "pending" | "decline">;
  /** The waiting request a card shows; one left by a thread that is gone is withdrawn. */
  readonly shownRequests: (
    thread: MovedThreadReference,
  ) => Promise<ReadonlyArray<PendingThreadMoveRequest>>;
  /** `actor` is who answered the card, journaled on the request it accepts. */
  readonly start: (
    request: ThreadMoveStartRequest,
    actor: EventActor,
  ) => Promise<ThreadMoveStartOutcome>;
  readonly arrivals: {
    readonly limitedArrival: (threadId: string) => LimitedArrival | undefined;
    readonly arrivalAdopted: (input: {
      readonly moveId: LimitedArrival["moveId"];
      readonly thread: MovedThreadReference;
      readonly actor: EventActor;
    }) => void;
  };
  /** The agent's note a moved thread here carries while its first turn waits or after it was refused. */
  readonly continuations?: {
    readonly continuationOf: (threadId: string) =>
      | {
          readonly memberId: string;
          readonly status: "waiting" | "refused";
          readonly text?: string;
        }
      | undefined;
    readonly dismissContinuation: (threadId: string) => boolean;
  };
  /** The agent's request that the person link a computer. */
  readonly links?: Pick<ComputerLinkRequests, "shown" | "answer">;
  readonly memberName: (memberId: string) => string | undefined;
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
    if (!read && url.pathname !== THREAD_MOVE_REQUEST_ROUTES.commands) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return respond({ error: "Move card origin is not allowed." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: headers(origin) });
    }
    if (read ? request.method !== "GET" : request.method !== "POST") {
      return respond({ error: "Move card method is not supported." }, 405, origin);
    }
    // An agent's grant never answers a move card, as it never answers an approval.
    if (boundPrincipalIsAgent(request)) {
      return respond({ error: "Move card request is unauthorized." }, 401, origin);
    }
    let windowId: WindowId;
    // The journal names who answered a card: a paired device by its id, so its
    // accept, decline or adoption is never recorded as the person here.
    let actor: EventActor;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: options.windowAuthorityStore,
        now: (options.now ?? Date.now)(),
      });
      windowId = context.scopeId;
      actor = eventActorForPrincipal(context.principal);
    } catch (error) {
      return respond(
        { error: "Move card request is unauthorized." },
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
        return respond({ error: "Move card target is invalid." }, 400, origin);
      }
      if (!options.authorizeThread({ thread, windowId })) {
        return respond(
          { status: "read", requests: [] } satisfies ThreadMoveRequestsRead,
          200,
          origin,
        );
      }
      const limited = options.arrivals.limitedArrival(thread.threadId);
      const continuation = options.continuations?.continuationOf(thread.threadId);
      const link = options.links?.shown(thread);
      const nameOf = (memberId: string) =>
        (options.memberName(memberId) ?? "another computer").slice(0, 256);
      const answer: ThreadMoveRequestsRead = {
        status: "read",
        requests: await options.shownRequests(thread),
        ...(limited === undefined
          ? {}
          : { limited: { memberName: nameOf(limited.memberId), level: limited.level } }),
        ...(continuation === undefined
          ? {}
          : {
              continuation: {
                memberName: nameOf(continuation.memberId),
                status: continuation.status,
                ...(continuation.text === undefined ? {} : { text: continuation.text }),
              },
            }),
        ...(link === undefined ? {} : { link }),
      };
      return respond(answer, 200, origin);
    }
    if (url.search !== "") return respond({ error: "Move card target is invalid." }, 400, origin);
    let command;
    try {
      const text = await request.text();
      if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new Error("size");
      command = decodeThreadMoveRequestCommand(JSON.parse(text));
    } catch {
      return respond({ error: "Move card command is invalid." }, 400, origin);
    }
    const refused = (reason: Extract<ThreadMoveRequestOutcome, { status: "refused" }>["reason"]) =>
      respond({ status: "refused", reason } satisfies ThreadMoveRequestOutcome, 200, origin);
    if (!options.authorizeThread({ thread: command.thread, windowId })) return refused("refused");
    if (command.kind === "adopt") {
      // A thread limited to another computer becomes the person's own only
      // by a person here: a device another computer's person reached this
      // host with acts for that computer, not this one, and a device paired
      // below Full answers the card without taking the thread as the person's.
      if (boundPrincipalIsHubIntroduced(request) || boundPrincipalIsRestricted(request)) {
        return refused("refused");
      }
      const limited = options.arrivals.limitedArrival(command.thread.threadId);
      if (limited === undefined) return refused("no-such-request");
      try {
        options.arrivals.arrivalAdopted({
          moveId: limited.moveId,
          thread: command.thread,
          actor,
        });
      } catch {
        return respond({ error: "The thread could not be adopted." }, 503, origin);
      }
      return respond({ status: "adopted" } satisfies ThreadMoveRequestOutcome, 200, origin);
    }
    if (command.kind === "link-answer") {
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
    }
    if (command.kind === "dismiss-continuation") {
      return options.continuations?.dismissContinuation(command.thread.threadId) === true
        ? respond({ status: "dismissed" } satisfies ThreadMoveRequestOutcome, 200, origin)
        : refused("no-such-request");
    }
    if (command.kind === "decline") {
      return options.requests.decline(command.thread, String(command.requestId), actor)
        ? respond({ status: "declined" } satisfies ThreadMoveRequestOutcome, 200, origin)
        : refused("no-such-request");
    }
    const pending = options.requests.pending(command.thread);
    if (pending === undefined || String(pending.requestId) !== String(command.requestId)) {
      return refused("no-such-request");
    }
    // The card accepts the agent's suggestion as it stands; any other
    // computer or Project is the move sheet's to choose.
    if (
      pending.memberId === undefined ||
      (command.thread.mode !== "chat" && pending.projectId === undefined)
    ) {
      return refused("no-suggestion");
    }
    const started = await options.start(
      {
        thread: command.thread,
        destinationMemberId: pending.memberId,
        ...(pending.projectId === undefined ? {} : { destinationProjectId: pending.projectId }),
        timing: "after-turn",
        requestId: pending.requestId,
      },
      actor,
    );
    return respond(started satisfies ThreadMoveRequestOutcome, 200, origin);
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
