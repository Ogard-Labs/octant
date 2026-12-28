import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeServerProjectsCommand,
  type ServerProject,
  type ServerProjectCloudMachine,
  type ServerProjectCodeBinding,
  type ServerProjectsCommand,
  type ServerProjectsCommandResult,
  type ServerProjectsRefusalReason,
  type ServerProjectsView,
} from "@octant/contracts/server-projects";
import { serverCodeCheckout } from "./serverProjectThreads";
import { serverWorkBindingRevisionId } from "./serverFolderThreads";
import { principalActsAsHostPerson } from "../clientPrincipal";
import { eventActorForPrincipal } from "../principalEventActor";
import { authenticateRoutePrincipal, boundPrincipalIsRestricted } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ServerAddress } from "./serverConnection";
import type {
  ServerProjectPrincipal,
  ServerProjectsChange,
  ServerProjectStore,
} from "./serverProjectStore";

const ROUTE = "/api/server-projects";
const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface ServerProjectRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly store: Pick<
    ServerProjectStore,
    | "projects"
    | "project"
    | "addressOf"
    | "bind"
    | "rename"
    | "remove"
    | "setActions"
    | "setDeveloperTools"
  >;
  /** The cloud machine behind a Project, when Octant created one for it. */
  readonly cloudMachineOf?: (projectId: string) => ServerProjectCloudMachine | undefined;
  /**
   * Appends pending attachment removal intent inside the same journal
   * transaction as `server-projects.removed@1`, returning a callback that
   * publishes the in-memory pending entries only once the transaction commits.
   */
  readonly stageProjectRemoval?: (input: {
    readonly project: ServerProject;
    readonly server: ServerAddress | undefined;
  }) => () => void;
  /**
   * Removes remote attachment folders for a server Project that was just
   * removed. Returns a notice naming the folder left on the server when the
   * server could not be reached.
   */
  readonly removeProjectAttachments?: (input: {
    readonly project: ServerProject;
    readonly server: ServerAddress | undefined;
  }) => Promise<string | undefined>;
  readonly now?: () => number;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return loopbackCorsHeaders(origin, METHODS, HEADERS);
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function failure(message: string, status: number, origin: string | null): Response {
  return json({ error: message }, status, origin);
}

/**
 * The checkout Projects bound to a folder on a registered server. The principal
 * comes from the authenticated request; only a person at a local window
 * changes the catalog.
 */
export function createServerProjectRouteHandler(dependencies: ServerProjectRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== ROUTE) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return failure("Server Project requests must use loopback.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET" && request.method !== "POST") {
      return failure("Method not allowed.", 405, origin);
    }
    let body: unknown;
    if (request.method === "POST") {
      try {
        body = await request.json();
      } catch {
        return failure("Server Project body must be valid JSON.", 400, origin);
      }
    }
    let principal: ServerProjectPrincipal;
    let signal = request.signal;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
        ...(body === undefined ? {} : { body }),
      });
      if (context.abortSignal !== undefined) {
        signal = AbortSignal.any([signal, context.abortSignal]);
      }
      principal =
        context.principal.kind === "local-window"
          ? "local-window"
          : principalActsAsHostPerson(context.principal)
            ? {
                kind: "person-paired-device",
                credentialGeneration: context.principal.credentialGeneration,
                actor: eventActorForPrincipal(context.principal),
              }
            : "remote-device";
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("Server Project request is unauthorized.", 401, origin);
      }
      return failure("Server Project request is invalid.", 400, origin);
    }

    if (request.method === "GET") {
      // The private listener forwards the catalog read for a device the host's
      // own person paired; every other device session is refused here too.
      if (boundPrincipalIsRestricted(request))
        return failure("Server Projects are read only by the host's own person.", 403, origin);
      return json(
        { view: catalogView(dependencies.store.projects(), dependencies.cloudMachineOf) },
        200,
        origin,
      );
    }
    if (boundPrincipalIsRestricted(request)) {
      return json(
        {
          kind: "server-projects-refused",
          reason: "needs-person",
          message: MESSAGES["needs-person"],
        } satisfies ServerProjectsCommandResult,
        403,
        origin,
      );
    }
    let command: ServerProjectsCommand;
    try {
      command = decodeServerProjectsCommand(body);
    } catch {
      return failure("Server Project command is invalid.", 400, origin);
    }
    let notice: string | undefined;
    let change: ServerProjectsChange;
    if (command.kind === "remove-server-project") {
      const projectId = String(command.projectId);
      const existing = dependencies.store.project(projectId);
      const address = existing === undefined ? undefined : dependencies.store.addressOf(projectId);
      const server = address?.kind === "address" ? address.server : undefined;
      const stage = dependencies.stageProjectRemoval;
      change = dependencies.store.remove({
        projectId,
        principal,
        ...(stage === undefined
          ? {}
          : { withinTransaction: (project) => stage({ project, server }) }),
      });
      if (change.kind === "changed" && existing !== undefined) {
        notice = await dependencies.removeProjectAttachments?.({
          project: existing,
          server,
        });
      }
    } else {
      change =
        command.kind === "set-server-work-developer-tools"
          ? dependencies.store.setDeveloperTools({
              projectId: String(command.projectId),
              enabled: command.enabled,
              principal,
            })
          : command.kind === "set-server-project-actions"
            ? dependencies.store.setActions({
                projectId: String(command.projectId),
                actions: command.actions,
                expectedVersion: command.expectedVersion,
                principal,
              })
            : command.kind === "bind-server-project"
              ? await dependencies.store.bind({
                  name: command.name,
                  serverId: String(command.serverId),
                  folder: command.folder,
                  mode: command.mode,
                  principal,
                  signal,
                })
              : dependencies.store.rename({
                  projectId: String(command.projectId),
                  name: command.name,
                  principal,
                });
    }
    const result: ServerProjectsCommandResult =
      change.kind === "changed"
        ? {
            kind: "server-projects-updated",
            view: catalogView(dependencies.store.projects(), dependencies.cloudMachineOf),
            ...(notice === undefined ? {} : { notice }),
          }
        : {
            kind: "server-projects-refused",
            reason: change.reason,
            message: change.message ?? MESSAGES[change.reason],
          };
    return json(
      result,
      result.kind === "server-projects-updated"
        ? 200
        : result.reason === "needs-person"
          ? 403
          : 409,
      origin,
    );
  };
}

/**
 * The catalog as a window reads it: each folder Project with the binding its
 * threads are made against, and each Project on a cloud machine with that
 * machine's last reported state.
 */
function catalogView(
  projects: ReadonlyArray<ServerProject>,
  cloudMachineOf: ServerProjectRouteDependencies["cloudMachineOf"],
): ServerProjectsView {
  return {
    projects: projects.map((project) => {
      const cloudMachine = cloudMachineOf?.(String(project.id));
      return {
        ...project,
        ...(project.mode === THREAD_ROUTE.folder
          ? { workBindingRevisionId: serverWorkBindingRevisionId(project) }
          : { codeBinding: codeBindingOf(project) }),
        ...(cloudMachine === undefined ? {} : { cloudMachine }),
      };
    }),
  };
}

function codeBindingOf(project: ServerProject): ServerProjectCodeBinding {
  const derived = serverCodeCheckout(project);
  return {
    bindingRevisionId: derived.bindingRevisionId,
    repositoryId: derived.checkout.repositoryId,
    checkoutId: derived.checkout.id,
  };
}

const MESSAGES: Readonly<Record<ServerProjectsRefusalReason, string>> = {
  "needs-person": "Only this host's own person can change server Projects.",
  "needs-local-window": "Server Projects can be changed only at this computer.",
  "server-not-registered":
    "That server is not registered in Settings › Computers & devices › Your servers.",
  "kept-key-unsupported":
    "Server Projects connect through this computer's SSH agent and cannot bind a server that signs in with a key Octant keeps. Switch its sign-in method in Settings › Computers & devices › Your servers, then bind again.",
  "server-unreachable": "The server could not be reached, so nothing was bound.",
  "folder-not-found": "That folder does not exist on the server, or is not a folder.",
  "project-not-found": "That server Project does not exist.",
  "too-many-projects": "No more server Projects can be bound.",
  "actions-changed": "This Project's actions changed. Review the current list before saving again.",
  unavailable: "The change could not be recorded, so nothing changed.",
};
