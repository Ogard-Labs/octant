import { Schema } from "effect";
import type { EventActor } from "@octant/contracts";
import {
  CredentialRequestAnswer,
  CredentialRequestStartInput,
  type CredentialRequestActionsView,
  type CredentialRequestStartResult,
} from "@octant/contracts/credential-request";
import { ThreadRoute, type ThreadRoute as ThreadRouteType } from "@octant/contracts/thread-route";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { readPrincipalRouteContext, resolvePrincipalRouteContext } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { CredentialRequests } from "./credentialRequests";

type RemotePrincipal = Extract<
  NonNullable<ReturnType<typeof readPrincipalRouteContext>>["principal"],
  { readonly kind: "remote-device" }
>;

export type ResolvedThreadCredentialActions =
  | {
      readonly available: true;
      readonly operations: ReadonlyArray<CredentialOperation>;
      readonly current: () => boolean;
    }
  | {
      readonly available: false;
      readonly unavailableReason: string;
    };

export interface CredentialRequestRouteOptions {
  /** Re-checks that a paired device's session still stands at Full access. */
  readonly sessionCurrent?: (principal: RemotePrincipal, sessionNow?: () => number) => boolean;
  /**
   * Resolves owner-permitted credential operations for one actual stored thread
   * (enforcing archived, Plan, and Chat read-only boundaries without inventing
   * checkouts or activating archived threads).
   */
  readonly resolveThreadActions?: (
    threadRoute: ThreadRouteType,
    threadId: string,
  ) => ResolvedThreadCredentialActions;
}

const PATHS = {
  root: "/api/credential-requests",
  actions: "/api/credential-requests/actions",
  start: "/api/credential-requests/start",
} as const;

export function createCredentialRequestRoutes(
  service: CredentialRequests,
  store: WindowAuthorityStore,
  options: CredentialRequestRouteOptions = {},
) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      url.pathname !== PATHS.root &&
      url.pathname !== PATHS.actions &&
      url.pathname !== PATHS.start
    ) {
      return undefined;
    }
    const bound = readPrincipalRouteContext(request);
    const boundRemote = bound?.principal.kind === "remote-device";
    const origin = request.headers.get("origin");
    const headers = {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(!boundRemote && origin !== null && isAllowedRendererOrigin(origin)
        ? { "access-control-allow-origin": origin, vary: "Origin" }
        : {}),
    };
    const reply = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers });
    if (
      !boundRemote &&
      (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
    )
      return reply({ status: "refused" }, 403);
    if (!boundRemote && request.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-methods": "GET, POST",
          "access-control-allow-headers": "content-type, x-octant-window-capability",
        },
      });
    const authenticate = ():
      | { readonly ok: true; readonly scopeId: string; readonly actor: EventActor }
      | { readonly ok: false; readonly status: 401 | 403 } => {
      let context;
      try {
        context = resolvePrincipalRouteContext({ request, store, now: Date.now() });
      } catch {
        return { ok: false, status: 401 };
      }
      if (context.principal.kind === "local-window") {
        return {
          ok: true,
          scopeId: String(context.scopeId),
          actor: eventActorForPrincipal(context.principal),
        };
      }
      if (!principalActsAsHostPerson(context.principal) || isAgentGrantSession(context.principal)) {
        return { ok: false, status: 403 };
      }
      if (
        context.abortSignal?.aborted === true ||
        (options.sessionCurrent !== undefined &&
          !options.sessionCurrent(context.principal, context.sessionNow))
      ) {
        return { ok: false, status: 401 };
      }
      return {
        ok: true,
        scopeId: String(context.scopeId),
        actor: eventActorForPrincipal(context.principal),
      };
    };
    const auth = authenticate();
    if (!auth.ok) return reply({ status: "refused" }, auth.status);

    if (url.pathname === PATHS.actions) {
      if (request.method !== "GET") return reply({ status: "invalid" }, 405);
      const threadId = url.searchParams.get("threadId");
      const rawRoute = url.searchParams.get("threadRoute");
      if (
        !threadId ||
        threadId.length > 256 ||
        !rawRoute ||
        [...url.searchParams.keys()].some((key) => key !== "threadId" && key !== "threadRoute")
      ) {
        return reply({ status: "invalid" }, 400);
      }
      let threadRoute: ThreadRouteType;
      try {
        threadRoute = Schema.decodeUnknownSync(ThreadRoute)(rawRoute);
      } catch {
        return reply({ status: "invalid" }, 400);
      }
      const resolved =
        options.resolveThreadActions === undefined
          ? ({
              available: false,
              unavailableReason: "No 1Password actions are available in this thread.",
            } as const)
          : options.resolveThreadActions(threadRoute, threadId);
      if (!resolved.available) {
        const view: CredentialRequestActionsView = {
          available: false,
          unavailableReason: resolved.unavailableReason,
          ...(service.hostLabel === undefined ? {} : { hostLabel: service.hostLabel }),
          operations: [],
        };
        return reply(view);
      }
      const operations = await Promise.all(
        resolved.operations.map(async (operation) => {
          const opUrl = new URL(operation.request.url);
          return {
            id: operation.id,
            label: operation.label,
            reason: operation.reason,
            consumer: operation.consumer,
            destination: operation.request.method === "GET" ? opUrl.href : opUrl.origin,
            actionLabel: operation.actionLabel,
            readOnly: operation.readOnly === true,
            managedBindings: await service.listManagedBindingsForOperation(operation.id),
          };
        }),
      );
      const view: CredentialRequestActionsView = {
        available: operations.length > 0,
        ...(operations.length > 0
          ? {}
          : { unavailableReason: "No 1Password actions are registered on this computer." }),
        ...(service.hostLabel === undefined ? {} : { hostLabel: service.hostLabel }),
        operations,
      };
      return reply(view);
    }

    if (url.pathname === PATHS.start) {
      if (
        request.method !== "POST" ||
        url.search ||
        request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
      ) {
        return reply({ status: "invalid" }, 400);
      }
      const reader = request.body?.getReader();
      if (reader === undefined) return reply({ status: "invalid" }, 400);
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 4096) return reply({ status: "invalid" }, 413);
          chunks.push(part.value);
        }
        const input = Schema.decodeUnknownSync(CredentialRequestStartInput, {
          onExcessProperty: "error",
        })(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        const current = authenticate();
        if (!current.ok) return reply({ status: "refused" }, current.status);
        if (current.scopeId !== auth.scopeId) return reply({ status: "refused" }, 403);
        if (options.resolveThreadActions === undefined) {
          return reply(
            {
              status: "refused",
              reason: "No 1Password actions are available in this thread.",
            } satisfies CredentialRequestStartResult,
            403,
          );
        }
        const resolved = options.resolveThreadActions(input.threadRoute, input.threadId);
        if (!resolved.available) {
          return reply(
            {
              status: "refused",
              reason: resolved.unavailableReason,
            } satisfies CredentialRequestStartResult,
            403,
          );
        }
        const operation = resolved.operations.find(
          (candidate) => candidate.id === input.operationId,
        );
        if (operation === undefined) {
          return reply(
            {
              status: "refused",
              reason: "That action is not available in this thread.",
            } satisfies CredentialRequestStartResult,
            403,
          );
        }
        const card = await service.startPersonRequest({
          windowId: current.scopeId,
          threadId: input.threadId,
          threadRoute: input.threadRoute,
          operation,
          current: () => {
            const recheck = options.resolveThreadActions?.(input.threadRoute, input.threadId);
            return (
              recheck !== undefined &&
              recheck.available &&
              recheck.current() &&
              recheck.operations.some((candidate) => candidate.id === operation.id)
            );
          },
        });
        if (card === undefined) {
          const after = options.resolveThreadActions(input.threadRoute, input.threadId);
          if (
            !after.available ||
            !after.current() ||
            !after.operations.some((candidate) => candidate.id === operation.id)
          ) {
            return reply(
              {
                status: "refused",
                reason: after.available
                  ? "That action is no longer available in this thread."
                  : after.unavailableReason,
              } satisfies CredentialRequestStartResult,
              403,
            );
          }
          return reply(
            {
              status: "refused",
              reason: "Finish or decline the open credential card in this thread first.",
            } satisfies CredentialRequestStartResult,
            409,
          );
        }
        return reply({ status: "started", card } satisfies CredentialRequestStartResult);
      } catch {
        return reply({ status: "invalid" }, 400);
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }

    if (request.method === "GET") {
      const threadId = url.searchParams.get("threadId");
      if (
        !threadId ||
        threadId.length > 256 ||
        [...url.searchParams.keys()].some((key) => key !== "threadId")
      )
        return reply({ status: "invalid" }, 400);
      return reply(await service.viewAsync(auth.scopeId, threadId, { ownerAuthorized: true }));
    }
    if (
      request.method !== "POST" ||
      url.search ||
      request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
    )
      return reply({ status: "invalid" }, 400);
    // Bound the stream, not just Content-Length, before parsing private input.
    const reader = request.body?.getReader();
    if (reader === undefined) return reply({ status: "invalid" }, 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 8192) return reply({ status: "invalid" }, 413);
        chunks.push(part.value);
      }
      const answer = Schema.decodeUnknownSync(CredentialRequestAnswer, {
        onExcessProperty: "error",
      })(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      // Reauthenticate after reading the body. It may have arrived slowly.
      const current = authenticate();
      if (!current.ok) return reply({ status: "refused" }, current.status);
      if (current.scopeId !== auth.scopeId) return reply({ status: "refused" }, 403);
      return reply({
        status: (await service.answer(auth.scopeId, answer, {
          ownerAuthorized: true,
          actor: current.actor,
        }))
          ? "accepted"
          : "refused",
      });
    } catch {
      return reply({ status: "invalid" }, 400);
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  };
}
