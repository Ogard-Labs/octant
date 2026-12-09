import type { WindowId } from "@octant/contracts";
import {
  decodePlaybookPersonCommand,
  type PlaybookCommandResult,
  type PlaybookPersonCommand,
} from "@octant/contracts/playbook";
import type { PlatformPlaybookOutcome } from "@octant/plugin-api/platform-tools";
import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { PlaybookService } from "./playbookService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
/** A command with a reason at its longest, JSON-escaped, with room to spare. */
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
  /** The window holds this Code thread on its Project; the same rule as a thread's plan. */
  readonly authorizeThread: (input: {
    readonly threadId: string;
    readonly windowId: WindowId;
  }) => boolean;
  /** The Project a Code thread belongs to, read from the host, never from the request. */
  readonly projectOfThread: (threadId: string) => string | undefined;
  readonly now?: () => number;
}

/**
 * The person's side of coordinator playbooks: a coordinator's runs and its
 * Project's playbooks, and the limits in Settings. Only the host's own person
 * (a window on this host, or a device that person paired) stops a run,
 * deletes a playbook, answers or withdraws a waiting step, or changes a
 * limit. An agent grant's session reads nothing: agents reach playbooks only
 * through their own tool.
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
      return json({ error: "Playbook requests must use loopback." }, 400, null);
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
        return json({ error: error.message }, error.category === "invalid" ? 400 : 401, origin);
      }
      throw error;
    }
    const { principal, scopeId: windowId } = context;
    if (isAgentGrantSession(principal)) {
      return json(notThePerson(), 403, origin);
    }

    if (request.method === "GET" && url.pathname === PLAYBOOKS_PATH) {
      const threadId = url.searchParams.get("threadId") ?? "";
      const projectId = dependencies.projectOfThread(threadId);
      if (projectId === undefined || !dependencies.authorizeThread({ threadId, windowId })) {
        return json({ error: "This window does not hold that thread." }, 403, origin);
      }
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
      let command: PlaybookPersonCommand;
      try {
        const text = await request.text();
        if (text.length > BODY_LIMIT) return json({ error: "Request is too large." }, 413, origin);
        command = decodePlaybookPersonCommand(JSON.parse(text) as unknown);
      } catch {
        return json(refused("malformed", "That is not a playbook command."), 400, origin);
      }
      if (!principalActsAsHostPerson(principal)) {
        return json(notThePerson(), 403, origin);
      }
      const outcome = run(dependencies, command, windowId);
      if (outcome === "not-held") {
        return json({ error: "This window does not hold that thread." }, 403, origin);
      }
      return json(
        outcome.status === "ok" ? { status: "ok" } : refused(outcome.error, outcome.message),
        outcome.status === "ok" ? 200 : outcome.error === "conflict" ? 409 : 400,
        origin,
      );
    }
    return json({ error: "Playbook route is not found." }, 404, origin);
  };
}

function run(
  dependencies: PlaybookRouteDependencies,
  command: PlaybookPersonCommand,
  windowId: WindowId,
): PlatformPlaybookOutcome | "not-held" {
  if (command.kind === "set-playbook-limits") {
    return dependencies.service.setLimits(command.limits, command.expectedVersion);
  }
  const threadId = String(command.threadId);
  const projectId = dependencies.projectOfThread(threadId);
  if (projectId === undefined || !dependencies.authorizeThread({ threadId, windowId })) {
    return "not-held";
  }
  switch (command.kind) {
    case "delete-playbook":
      return dependencies.service.deletePlaybook(projectId, command.name);
    case "stop-playbook-run":
      return dependencies.service.actAsPerson(threadId, String(command.playbookRunId), {
        kind: "stop",
      });
    case "answer-step":
      return dependencies.service.actAsPerson(threadId, String(command.playbookRunId), {
        kind: "answer",
        step: command.step,
        choice: command.choice,
        ...(command.reason === undefined ? {} : { reason: command.reason }),
      });
    case "withdraw-step":
      return dependencies.service.actAsPerson(threadId, String(command.playbookRunId), {
        kind: "withdraw",
        step: command.step,
      });
  }
}

function refused(error: string, message: string): PlaybookCommandResult {
  return { status: "refused", error, message };
}

function notThePerson(): PlaybookCommandResult {
  return refused(
    "not-the-person",
    "Only you, from a window or a device you paired, can change playbooks.",
  );
}
