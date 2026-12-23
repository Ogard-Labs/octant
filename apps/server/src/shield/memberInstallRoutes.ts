import {
  decodeMemberInstallCommand,
  type MemberInstallCommand,
  type MemberInstallResult,
} from "@octant/contracts/shield-servers";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import {
  authenticateRoutePrincipal,
  retainRouteAdmissionCurrent,
  type PrincipalRouteContext,
} from "../principalRouteContext";
import {
  isAllowedRendererOrigin,
  isLocalRendererOrigin,
  isLoopbackHostname,
  loopbackCorsHeaders,
} from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { MemberInstallRequester, MemberInstallService } from "./memberInstall";
import type { MemberUpkeepService } from "./memberUpkeep";
import type { SshHostSessionService } from "./sshHostSessionService";

export const MEMBER_INSTALL_PATH = "/api/shield/servers/member-install";
const METHODS = "POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 4_096;

export interface MemberInstallRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly allowedRendererHttpOrigin?: string | null;
  readonly service: Pick<
    MemberInstallService,
    "prepare" | "confirm" | "progress" | "downloadProgress" | "leaveDownload"
  >;
  readonly upkeep: Pick<
    MemberUpkeepService,
    | "members"
    | "prepareUpdate"
    | "confirmUpdate"
    | "updateProgress"
    | "prepareRemoval"
    | "confirmRemoval"
    | "removalProgress"
  >;
  readonly sshSessions?: Pick<
    SshHostSessionService,
    "inspect" | "open" | "read" | "launch" | "disconnect"
  >;
  readonly now?: () => number;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...corsHeaders(origin),
    },
  });
}

/**
 * Who a request comes from, as the install judges it: the host's own person
 * at a window or on a device they paired, journaled as that window's person
 * or that device, or someone the install refuses.
 */
function memberInstallRequesterFor(principal: ClientPrincipal): MemberInstallRequester {
  if (isAgentGrantSession(principal)) return { kind: "agent-grant" };
  return principalActsAsHostPerson(principal)
    ? { kind: "person", actor: eventActorForPrincipal(principal) }
    : { kind: "restricted-device" };
}

/** What the person asked for, decided by the install or the upkeep service. */
async function answer(
  dependencies: MemberInstallRouteDependencies,
  command: MemberInstallCommand,
  context: PrincipalRouteContext,
  request: Request,
  now: () => number,
): Promise<MemberInstallResult> {
  const { service, upkeep } = dependencies;
  const { signal } = request;
  const requester = memberInstallRequesterFor(context.principal);
  switch (command.kind) {
    case "prepare-member-install":
      return await service.prepare(String(command.serverId), requester, signal);
    case "confirm-member-install":
      return await service.confirm(
        { planId: String(command.planId), listenAddress: command.listenAddress },
        requester,
      );
    case "read-member-install":
      return service.progress(String(command.installId), requester);
    case "list-member-computers":
      return upkeep.members(requester);
    case "prepare-member-update":
      return await upkeep.prepareUpdate(String(command.serverId), requester, signal);
    case "confirm-member-update":
      return await upkeep.confirmUpdate(
        { planId: String(command.planId), drain: command.drain },
        requester,
      );
    case "read-member-update":
      return upkeep.updateProgress(String(command.updateId), requester);
    case "prepare-member-removal":
      return await upkeep.prepareRemoval(String(command.serverId), requester);
    case "confirm-member-removal":
      return upkeep.confirmRemoval(
        { planId: String(command.planId), deleteData: command.deleteData },
        requester,
      );
    case "read-member-removal":
      return upkeep.removalProgress(String(command.removalId), requester);
    case "read-member-build-download":
      return service.downloadProgress(String(command.downloadId), requester);
    case "leave-member-build-download":
      return service.leaveDownload(String(command.downloadId), requester);
    case "inspect-ssh-host-session":
      return dependencies.sshSessions === undefined
        ? {
            kind: "member-install-refused",
            reason: "unavailable",
            message: "SSH-only devbox sessions are not enabled on this host.",
          }
        : await dependencies.sshSessions.inspect(String(command.serverId), requester, signal);
    case "open-ssh-host-session":
      return dependencies.sshSessions === undefined
        ? {
            kind: "member-install-refused",
            reason: "unavailable",
            message: "SSH-only devbox sessions are not enabled on this host.",
          }
        : await dependencies.sshSessions.open(
            {
              planId: String(command.planId),
              mode: command.mode,
              ...(context.principal.kind === "local-window" ? { windowId: context.scopeId } : {}),
              ...(command.renewableAttachment === undefined
                ? {}
                : { renewableAttachment: command.renewableAttachment }),
              ...(command.expectedHostId === undefined
                ? {}
                : { expectedHostId: command.expectedHostId }),
              ...(command.expectedFingerprint === undefined
                ? {}
                : { expectedFingerprint: command.expectedFingerprint }),
              ...(command.idleTimeoutMinutes === undefined
                ? {}
                : { idleTimeoutMinutes: command.idleTimeoutMinutes }),
            },
            requester,
            signal,
          );
    case "launch-ssh-host-session": {
      if (context.principal.kind !== "local-window") {
        return {
          kind: "member-install-refused",
          reason: "not-the-person",
          message: "Only a local window can open Octant over SSH.",
        };
      }
      if (dependencies.sshSessions === undefined) {
        return {
          kind: "member-install-refused",
          reason: "unavailable",
          message: "SSH-only devbox sessions are not enabled on this host.",
        };
      }
      const current = retainRouteAdmissionCurrent({
        request,
        context,
        store: dependencies.windowAuthorityStore,
        now,
      });
      return await dependencies.sshSessions.launch(command, {
        windowId: context.scopeId,
        current,
        signal,
      });
    }
    case "read-ssh-host-session":
      return dependencies.sshSessions === undefined
        ? {
            kind: "member-install-refused",
            reason: "unavailable",
            message: "SSH-only devbox sessions are not enabled on this host.",
          }
        : dependencies.sshSessions.read(
            String(command.sshSessionId),
            requester,
            command.attachmentId,
          );
    case "disconnect-ssh-host-session":
      return dependencies.sshSessions === undefined
        ? {
            kind: "member-install-refused",
            reason: "unavailable",
            message: "SSH-only devbox sessions are not enabled on this host.",
          }
        : await dependencies.sshSessions.disconnect(
            String(command.sshSessionId),
            requester,
            command.attachmentId,
          );
    case "adopt-ssh-host-session":
      // Explicit consent verified by schema literal `confirmAdopt: true`;
      // delegate directly to the persistent private-listener install flow.
      return await service.prepare(String(command.serverId), requester, signal);
  }
}

/**
 * Settings › Servers › Make this an Octant computer, Update, and Remove
 * Octant. The route resolves the principal from the authenticated request;
 * the services decide.
 */
export function createMemberInstallRouteHandler(dependencies: MemberInstallRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== MEMBER_INSTALL_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return json({ error: "Server requests must use loopback." }, 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
    const raw = await request.arrayBuffer();
    if (raw.byteLength > BODY_LIMIT) {
      return json({ error: "Request body is too large." }, 413, origin);
    }
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return json({ error: "Server body must be valid JSON." }, 400, origin);
    }
    let context: PrincipalRouteContext;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
        body,
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json({ error: "Server request is unauthorized." }, 401, origin);
      }
      return json({ error: "Server request is invalid." }, 400, origin);
    }
    let command: MemberInstallCommand;
    try {
      command = decodeMemberInstallCommand(body);
    } catch {
      return json({ error: "Server command is invalid." }, 400, origin);
    }
    if (
      command.kind === "launch-ssh-host-session" &&
      (url.search !== "" ||
        (origin !== null &&
          !isLocalRendererOrigin(origin, url, dependencies.allowedRendererHttpOrigin)))
    ) {
      return json({ error: "Invalid local SSH launch request." }, 400, null);
    }
    const result = await answer(dependencies, command, context, request, now);
    return json(
      result,
      result.kind !== "member-install-refused"
        ? 200
        : result.reason === "not-the-person"
          ? 403
          : 409,
      origin,
    );
  };
}
