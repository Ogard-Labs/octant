import { Schema } from "effect";
import type { EventActor } from "@octant/contracts";
import { CredentialRequestAnswer } from "@octant/contracts/credential-request";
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

export interface CredentialRequestRouteOptions {
  /** Re-checks that a paired device's session still stands at Full access. */
  readonly sessionCurrent?: (principal: RemotePrincipal, sessionNow?: () => number) => boolean;
}

export function createCredentialRequestRoutes(
  service: CredentialRequests,
  store: WindowAuthorityStore,
  options: CredentialRequestRouteOptions = {},
) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/credential-requests") return undefined;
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
