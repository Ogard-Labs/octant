import type { EventActor } from "@octant/contracts";
import {
  decodeCommandCredentialCommand,
  type CommandCredentialResult,
} from "@octant/contracts/command-credentials";
import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { readPrincipalRouteContext, resolvePrincipalRouteContext } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "../shellRoutes";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { CommandCredentialBindings } from "./commandCredentialBindings";

type RemotePrincipal = Extract<
  NonNullable<ReturnType<typeof readPrincipalRouteContext>>["principal"],
  { readonly kind: "remote-device" }
>;

export interface CommandCredentialRouteOptions {
  /** Re-checks that a paired device's session still stands at Full access. */
  readonly sessionCurrent?: (principal: RemotePrincipal, sessionNow?: () => number) => boolean;
}

export function commandCredentialRoutes(
  service: CommandCredentialBindings,
  store: WindowAuthorityStore,
  allowedOrigin?: string | null,
  options: CommandCredentialRouteOptions = {},
) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/secret-stores/command-bindings") return undefined;
    const bound = readPrincipalRouteContext(request);
    const boundRemote = bound?.principal.kind === "remote-device";
    const origin = request.headers.get("origin");
    const allowed = origin !== null && isAllowedRendererOrigin(origin, allowedOrigin);
    const headers = {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(!boundRemote && allowed ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    };
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers });
    const refusal = (
      reason: "unauthorized" | "invalid" | "unavailable",
      message: string,
    ): CommandCredentialResult => ({ kind: "command-credential-refused", reason, message });
    if (!boundRemote && (!isLoopbackHostname(url.hostname) || (origin !== null && !allowed)))
      return reply(refusal("unauthorized", "Credential commands are local-window only."), 403);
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
      | {
          readonly ok: true;
          readonly scopeId: string;
          readonly isLocalWindow: boolean;
          readonly actor: EventActor;
        }
      | { readonly ok: false; readonly status: 401 | 403; readonly message: string } => {
      let context;
      try {
        context = resolvePrincipalRouteContext({ request, store, now: Date.now() });
      } catch {
        return { ok: false, status: 401, message: "A current local window is required." };
      }
      if (context.principal.kind === "local-window") {
        return {
          ok: true,
          scopeId: String(context.scopeId),
          isLocalWindow: true,
          actor: eventActorForPrincipal(context.principal),
        };
      }
      if (!principalActsAsHostPerson(context.principal) || isAgentGrantSession(context.principal)) {
        return {
          ok: false,
          status: 403,
          message:
            "Credential commands are available only from a window on this computer or a device its person paired at Full.",
        };
      }
      if (
        context.abortSignal?.aborted === true ||
        (options.sessionCurrent !== undefined &&
          !options.sessionCurrent(context.principal, context.sessionNow))
      ) {
        return {
          ok: false,
          status: 401,
          message: "The paired device session is no longer current.",
        };
      }
      return {
        ok: true,
        scopeId: String(context.scopeId),
        isLocalWindow: false,
        actor: eventActorForPrincipal(context.principal),
      };
    };
    const auth = authenticate();
    if (!auth.ok) return reply(refusal("unauthorized", auth.message), auth.status);
    if (request.method === "GET") {
      if ([...url.searchParams.keys()].some((key) => key !== "projectId" && key !== "threadId"))
        return reply(refusal("invalid", "Invalid view scope."), 400);
      return reply(
        service.view(
          auth.scopeId,
          url.searchParams.get("projectId") ?? undefined,
          url.searchParams.get("threadId") ?? undefined,
        ),
      );
    }
    if (
      request.method !== "POST" ||
      url.search ||
      request.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
    )
      return reply(refusal("invalid", "Invalid command."), 400);
    const reader = request.body?.getReader();
    if (reader === undefined) return reply(refusal("invalid", "A command is required."), 400);
    try {
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 16384) return reply(refusal("invalid", "Command exceeds the input bound."), 413);
        chunks.push(next.value);
      }
      const command = decodeCommandCredentialCommand(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      const current = authenticate();
      if (!current.ok) return reply(refusal("unauthorized", current.message), current.status);
      if (current.scopeId !== auth.scopeId || current.isLocalWindow !== auth.isLocalWindow)
        return reply(refusal("unauthorized", "Window authority changed."), 403);
      if ((command.kind === "save" || command.kind === "remove") && !auth.isLocalWindow) {
        return reply(
          refusal(
            "unauthorized",
            "Saving or removing credential command bindings requires a window on this computer.",
          ),
          403,
        );
      }
      switch (command.kind) {
        case "save":
          return reply(
            await service.save(
              auth.scopeId,
              command.definition,
              command.bindingId,
              command.expectedRevision,
            ),
          );
        case "remove":
          return reply(service.remove(auth.scopeId, command.bindingId, command.expectedRevision));
        case "review":
          return reply(
            await service.review(
              auth.scopeId,
              command.threadId,
              command.bindingId,
              command.operationId,
            ),
          );
        case "approve":
          return reply(await service.approve(auth.scopeId, command.requestId, auth.actor));
        case "deny":
          return reply(service.cancel(auth.scopeId, command.requestId, true, auth.actor));
        case "cancel":
          return reply(service.cancel(auth.scopeId, command.requestId, false, auth.actor));
      }
    } catch {
      return reply(refusal("invalid", "The command could not be accepted."), 400);
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  };
}
