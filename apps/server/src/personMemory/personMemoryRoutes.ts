import { principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import {
  decodePersonMemoryCommand,
  decodePersonMemoryResult,
  type PersonMemoryCommand,
  type PersonMemoryView,
} from "@octant/contracts/person-memory";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { PersonMemoryStore } from "./personMemoryStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 8_192;
export const PERSON_MEMORY_PATH = "/api/person-memory";
export const PERSON_MEMORY_COMMAND_PATH = "/api/person-memory/commands";

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...corsHeaders(origin),
    },
  });
}

export interface PersonMemoryRouteDependencies {
  readonly store: Pick<PersonMemoryStore, "view" | "change"> &
    Partial<Pick<PersonMemoryStore, "editSharedEntry">>;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

/**
 * Settings › Memory admits the host's own person. Enrollment requires
 * consent from a local window on each computer.
 */
export function createPersonMemoryRouteHandler(dependencies: PersonMemoryRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== PERSON_MEMORY_PATH && url.pathname !== PERSON_MEMORY_COMMAND_PATH) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Memory requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let principal;
    try {
      principal = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      }).principal;
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: error.message }, error.category === "invalid" ? 400 : 401, origin);
      }
      throw error;
    }
    if (!principalActsAsHostPerson(principal)) {
      return json(
        decodePersonMemoryResult({
          kind: "person-memory-refused",
          reason: "unauthorized",
          message: "Memory can be seen and changed only from a window on this computer.",
        }),
        403,
        origin,
      );
    }
    const isLocal = principal.kind === "local-window";
    const forPrincipal = (view: PersonMemoryView): PersonMemoryView =>
      view.sync === undefined || isLocal
        ? view
        : { ...view, sync: { ...view.sync, canConfigure: false } };
    if (url.pathname === PERSON_MEMORY_PATH && request.method === "GET") {
      return json(forPrincipal(dependencies.store.view()), 200, origin);
    }
    if (url.pathname === PERSON_MEMORY_COMMAND_PATH && request.method === "POST") {
      let command: PersonMemoryCommand;
      try {
        const text = await request.text();
        if (text.length > BODY_LIMIT) return json({ error: "Request is too large." }, 413, origin);
        command = decodePersonMemoryCommand(JSON.parse(text) as unknown);
      } catch {
        return json(
          decodePersonMemoryResult({
            kind: "person-memory-refused",
            reason: "malformed",
            message: "That change is not valid.",
          }),
          400,
          origin,
        );
      }
      if (command.kind === "configure-person-memory-sync" && !isLocal) {
        return json(
          decodePersonMemoryResult({
            kind: "person-memory-refused",
            reason: "unauthorized",
            message: "Change sync enrollment from a window on this computer.",
          }),
          403,
          origin,
        );
      }
      const result =
        command.kind === "edit-person-memory-entry" &&
        command.syncRevision !== undefined &&
        dependencies.store.editSharedEntry !== undefined
          ? await dependencies.store.editSharedEntry(command)
          : dependencies.store.change(command, eventActorForPrincipal(principal));
      return result.kind === "person-memory-refused"
        ? json(result, 409, origin)
        : json(forPrincipal(result), 200, origin);
    }
    return json({ error: "Memory route is not found." }, 404, origin);
  };
}
