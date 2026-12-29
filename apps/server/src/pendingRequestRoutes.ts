import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { principalActsAsHostPerson, type ClientPrincipal } from "./clientPrincipal";
import { eventActorForPrincipal } from "./principalEventActor";
import { Schema } from "effect";
import type { PrincipalKind } from "@octant/domain/remote-access-policy";
import type { EventActor } from "@octant/contracts";
import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  PENDING_REQUEST_DECISIONS_MEDIA_TYPE,
  ResolveDecision,
  PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE,
  PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE,
  PendingQuestionDeferral,
  type PendingRequest,
} from "@octant/contracts/pending-requests";
import { authenticateRoutePrincipal } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import {
  decodePendingRequestFailure,
  decodePendingRequestList,
  type PendingRequestList,
  type WindowId,
} from "@octant/contracts";
import { createLocalWindowReadRoute } from "./localWindowReadRoute";
import type { WindowAuthorityStore } from "./windowAuthorityStore";
import { pendingRequestReadWords, withoutApprovalAnswers } from "./approvalAnswersRead";
import { boundPrincipalIsAgent } from "./principalRouteContext";

export const PENDING_REQUESTS_PATH = "/api/pending-requests";

export interface PendingRequestRouteDependencies {
  readonly service: {
    readonly defer?: (
      windowId: WindowId,
      change: PendingQuestionDeferral | ResolveDecision,
      current: () => boolean,
      actor?: EventActor,
      principal?: ClientPrincipal,
    ) => Promise<boolean>;
    readonly list: (
      windowId: WindowId,
      reader?: PrincipalKind,
      principal?: ClientPrincipal,
      imageOffersOnly?: boolean,
      threadId?: string,
      readsWorkflowQuestions?: boolean,
      readsDecisions?: boolean,
    ) => Promise<PendingRequestList>;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * The thread a read is narrowed to: `?threadId=` alone, once, shaped as a
 * thread id. Anything else is not a thread read.
 */
function threadFilterOf(query: URLSearchParams): string | undefined {
  const keys = [...query.keys()];
  const value = query.get("threadId");
  return keys.length === 1 &&
    keys[0] === "threadId" &&
    value !== null &&
    /^[A-Za-z0-9-]{1,64}$/.test(value)
    ? value
    : undefined;
}

/**
 * `GET /api/pending-requests`: every approval, question and other waiting ask
 * the caller can answer. A local window reads its own; a paired device, which
 * the remote listener forwards here, reads under its own scope, so it is
 * listed only what its own answer commands and ask routes would admit.
 * Listing grants nothing: every answer still passes its own route's check.
 * Deferral stays with a local window. `?threadId=` narrows the list to one
 * thread before the cap, so an open thread reads its own requests whole
 * however many wait elsewhere; it never widens what the caller is listed.
 */
function withoutApprovalSubject(request: PendingRequest): PendingRequest {
  if (request.kind !== "approval") return request;
  if (request.mode === THREAD_ROUTE.checkout) {
    const { approves: _approves, canRememberForProject: _remember, ...rest } = request;
    return rest;
  }
  if (request.approves === undefined) return request;
  const { approves: _approves, ...rest } = request;
  return rest;
}

function withoutHarnessRequestId(request: PendingRequest): PendingRequest {
  if (
    request.kind !== "child-approval" &&
    request.kind !== "child-question" &&
    request.kind !== "lead-approval" &&
    request.kind !== "lead-question"
  ) {
    return request;
  }
  if (request.requestId === undefined) return request;
  const { requestId: _requestId, ...rest } = request;
  return rest;
}

export function createPendingRequestRouteHandler(dependencies: PendingRequestRouteDependencies) {
  const read = createLocalWindowReadRoute({
    path: PENDING_REQUESTS_PATH,
    noun: "Pending request",
    plural: "Pending requests",
    acceptsQuery: (query) => {
      const words = pendingRequestReadWords(query);
      return (
        words !== undefined && (words.rest.size === 0 || threadFilterOf(words.rest) !== undefined)
      );
    },
    read: async (windowId, reader, request, principal) => {
      // What an approval can be answered with goes only to a reader that asks
      // for it and is not an agent's grant (Host protocol).
      const words = pendingRequestReadWords(new URL(request.url).searchParams);
      const agent = boundPrincipalIsAgent(request);
      const accept = request.headers.get("accept");
      const readsFiles = accept === PENDING_REQUEST_QUESTION_FILES_MEDIA_TYPE;
      const decisions =
        accept === PENDING_REQUEST_DECISIONS_MEDIA_TYPE &&
        !agent &&
        principalActsAsHostPerson(principal);
      const subjects =
        decisions || readsFiles || accept === PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE;
      const shared = subjects || accept === PENDING_REQUEST_SERVICE_OFFERS_MEDIA_TYPE;
      const all = await dependencies.service.list(
        windowId,
        reader,
        principal,
        !shared,
        words === undefined ? undefined : threadFilterOf(words.rest),
        words?.workflowQuestions === true && !agent,
        decisions,
      );
      const listed =
        readsFiles && principalActsAsHostPerson(principal)
          ? all
          : {
              ...all,
              requests: all.requests.map((row) => {
                if (row.mode !== THREAD_ROUTE.text || row.kind !== "question") return row;
                const { attachmentKinds: _kinds, imageMediaTypes: _types, ...plain } = row;
                return plain;
              }),
            };
      // A client that did not ask for `approves` would refuse the whole list
      // over it, so it reads each approval as it did before the field.
      const withSubjects = subjects
        ? listed
        : { ...listed, requests: listed.requests.map(withoutApprovalSubject) };
      const withAnswers =
        words?.approvalAnswers === true && !agent
          ? withSubjects
          : withoutApprovalAnswers(withSubjects);
      // Every existing HTTP representation predates internal harness
      // `requestId` on child and lead rows; strict pre-change clients reject
      // excess properties, so keep it off the wire across all five.
      const list = {
        ...withAnswers,
        requests: withAnswers.requests.map(withoutHarnessRequestId),
      };
      if (shared) {
        return decodePendingRequestList(list);
      }
      // Only image offers are served on the legacy pending-list representation.
      const { offerHostRun: _offerHostRun, asks, ...rest } = list;
      return decodePendingRequestList({
        ...rest,
        ...(asks === undefined
          ? {}
          : {
              asks: asks.map((ask) =>
                ask.kind === "service-offer" ? { ...ask, kind: "image-offer" } : ask,
              ),
            }),
      });
    },
    decodeFailure: decodePendingRequestFailure,
    windowAuthorityStore: dependencies.windowAuthorityStore,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  });
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== `${PENDING_REQUESTS_PATH}/defer`) return read(request);
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      url.search ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    )
      return new Response(null, { status: 403 });
    const headers = {
      "cache-control": "no-store",
      ...(origin === null ? {} : { "access-control-allow-origin": origin, vary: "Origin" }),
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, x-octant-window-capability",
    };
    const reply = (status: number) =>
      Response.json({ status: status === 200 ? "accepted" : "refused" }, { status, headers });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (
      request.method !== "POST" ||
      request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
    )
      return reply(400);
    const authenticate = () =>
      authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: dependencies.now?.() ?? Date.now(),
      });
    let windowId: WindowId;
    let actor: EventActor;
    let principal: ClientPrincipal;
    try {
      const context = authenticate();
      if (boundPrincipalIsAgent(request) || !principalActsAsHostPerson(context.principal))
        return reply(403);
      windowId = context.scopeId;
      actor = eventActorForPrincipal(context.principal);
      principal = context.principal;
    } catch {
      return reply(401);
    }
    const reader = request.body?.getReader();
    if (reader === undefined) return reply(400);
    try {
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 1024) return reply(413);
        chunks.push(part.value);
      }
      const change = Schema.decodeUnknownSync(
        Schema.Union([PendingQuestionDeferral, ResolveDecision]),
        {
          onExcessProperty: "error",
        },
      )(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      const current = () => {
        try {
          const context = authenticate();
          return (
            principalActsAsHostPerson(context.principal) &&
            String(context.scopeId) === String(windowId)
          );
        } catch {
          return false;
        }
      };
      if (!current()) return reply(401);
      return reply(
        (await dependencies.service.defer?.(windowId, change, current, actor, principal))
          ? 200
          : 409,
      );
    } catch {
      return reply(400);
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  };
}
