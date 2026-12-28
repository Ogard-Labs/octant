import type { EventActor, WindowId } from "@octant/contracts";
import {
  decodePlaybookPersonCommand,
  type PlaybookCommandResult,
  type PlaybookPersonCommand,
} from "@octant/contracts/playbook";
import type { PlatformPlaybookOutcome } from "@octant/plugin-host/ports/platform-tools";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { PlaybookService } from "./playbookService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
/** Bytes of a command with a reason at its longest, JSON-escaped, with room to spare. */
const BODY_LIMIT = 65_536;
export const PLAYBOOKS_PATH = "/api/playbooks";
export const PLAYBOOK_LIMITS_PATH = "/api/playbooks/limits";
export const PLAYBOOK_COMMANDS_PATH = "/api/playbooks/commands";

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...loopbackCorsHeaders(origin, METHODS, HEADERS),
    },
  });
}

export interface PlaybookRouteDependencies {
  readonly service: Pick<
    PlaybookService,
    "runsOf" | "playbooksOf" | "deletePlaybook" | "actAsPerson" | "limits" | "setLimits"
  >;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** A checkout thread as the host holds it, read once per request and never from the request. */
  readonly readThreadWithCheckout: (
    threadId: string,
  ) => { readonly projectId: string; readonly lifecycle: string } | undefined;
  /** Whether the window's Code workspace holds this Project, the same rule as a thread's plan. */
  readonly windowHoldsCodeProject: (windowId: WindowId, projectId: string) => boolean;
  readonly now?: () => number;
}

/**
 * The person's side of coordinator playbooks: a coordinator's runs and its
 * Project's playbooks, and the limits in Settings. Only the host's own person
 * reads them and stops a run, deletes a playbook, answers or withdraws a
 * waiting step, or changes a limit: at a window on this host, or on a device
 * that person paired, as a local window does, each change journaled with the
 * device that sent it. An agent grant's session and a device anyone else
 * paired are refused: agents reach playbooks only through their own tool.
 */
export function createPlaybookRouteHandler(dependencies: PlaybookRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== PLAYBOOKS_PATH && !url.pathname.startsWith(`${PLAYBOOKS_PATH}/`)) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json(refused("not-loopback", "Playbook requests must use loopback."), 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: loopbackCorsHeaders(origin, METHODS, HEADERS),
      });
    }
    let context;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json(
          refused("unauthorized", error.message),
          error.category === "invalid" ? 400 : 401,
          origin,
        );
      }
      throw error;
    }
    const { principal, scopeId: windowId } = context;
    if (isAgentGrantSession(principal) || !principalActsAsHostPerson(principal)) {
      return json(notThePerson(), 403, origin);
    }
    const projectOf = (threadId: string): string | undefined =>
      checkoutThreadProject(dependencies, threadId, windowId, principal);

    if (request.method === "GET" && url.pathname === PLAYBOOKS_PATH) {
      const threadId = url.searchParams.get("threadId") ?? "";
      const projectId = projectOf(threadId);
      if (projectId === undefined) return json(notHeld(), 403, origin);
      return json(
        {
          runs: dependencies.service.runsOf(threadId),
          playbooks: dependencies.service.playbooksOf(projectId),
        },
        200,
        origin,
      );
    }
    if (request.method === "GET" && url.pathname === PLAYBOOK_LIMITS_PATH) {
      return json(dependencies.service.limits(), 200, origin);
    }
    if (request.method === "POST" && url.pathname === PLAYBOOK_COMMANDS_PATH) {
      // Refused before reading when the sender declares too much; the byte
      // check after reading covers a body sent without a length.
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > BODY_LIMIT) {
        return json(refused("too-large", "That command is too large."), 413, origin);
      }
      const raw = await request.arrayBuffer();
      if (raw.byteLength > BODY_LIMIT) {
        return json(refused("too-large", "That command is too large."), 413, origin);
      }
      let command: PlaybookPersonCommand;
      try {
        command = decodePlaybookPersonCommand(JSON.parse(new TextDecoder().decode(raw)) as unknown);
      } catch {
        return json(refused("malformed", "That is not a playbook command."), 400, origin);
      }
      const outcome = run(
        dependencies.service,
        command,
        projectOf,
        eventActorForPrincipal(principal),
      );
      if (outcome === "not-held") return json(notHeld(), 403, origin);
      return json(
        outcome.status === "ok" ? { status: "ok" } : refused(outcome.error, outcome.message),
        outcome.status === "ok" ? 200 : outcome.error === "conflict" ? 409 : 400,
        origin,
      );
    }
    return json(refused("not-found", "Playbook route is not found."), 404, origin);
  };
}

/**
 * The Project of an active checkout thread the caller may act on. A window reaches
 * a thread on the Project its Code workspace holds; a device the host's person
 * paired has no workspace on the host, so it reaches any active checkout thread.
 */
function checkoutThreadProject(
  dependencies: PlaybookRouteDependencies,
  threadId: string,
  windowId: WindowId,
  principal: ClientPrincipal,
): string | undefined {
  const thread = dependencies.readThreadWithCheckout(threadId);
  if (thread === undefined || thread.lifecycle !== "active") return undefined;
  if (principal.kind === "remote-device") return thread.projectId;
  return dependencies.windowHoldsCodeProject(windowId, thread.projectId)
    ? thread.projectId
    : undefined;
}

function run(
  service: PlaybookRouteDependencies["service"],
  command: PlaybookPersonCommand,
  projectOf: (threadId: string) => string | undefined,
  actor: EventActor,
): PlatformPlaybookOutcome | "not-held" {
  if (command.kind === "set-playbook-limits") {
    return service.setLimits(command.limits, command.expectedVersion, actor);
  }
  const threadId = String(command.threadId);
  const projectId = projectOf(threadId);
  if (projectId === undefined) return "not-held";
  switch (command.kind) {
    case "delete-playbook":
      return service.deletePlaybook(projectId, command.name, actor);
    case "stop-playbook-run":
      return service.actAsPerson(threadId, String(command.playbookRunId), { kind: "stop" }, actor);
    case "answer-step":
      return service.actAsPerson(
        threadId,
        String(command.playbookRunId),
        {
          kind: "answer",
          step: command.step,
          choice: command.choice,
          ...(command.reason === undefined ? {} : { reason: command.reason }),
        },
        actor,
      );
    case "withdraw-step":
      return service.actAsPerson(
        threadId,
        String(command.playbookRunId),
        { kind: "withdraw", step: command.step },
        actor,
      );
    case "retry-step":
      return service.actAsPerson(
        threadId,
        String(command.playbookRunId),
        { kind: "retry", step: command.step },
        actor,
      );
  }
}

function refused(error: string, message: string): PlaybookCommandResult {
  return { status: "refused", error, message };
}

function notHeld(): PlaybookCommandResult {
  return refused("not-held", "You cannot reach that thread's playbooks from here.");
}

function notThePerson(): PlaybookCommandResult {
  return refused(
    "not-the-person",
    "Only you, from a window or a device you paired, can change playbooks.",
  );
}
