import {
  decodeCodeTerminalId,
  decodeProjectId,
  decodeWorkFileListingResult,
  decodeWorkFilePrintedPathResult,
  decodeWorkThreadId,
  type CodeTerminalId,
  type ProjectId,
  type WorkFileListingResult,
  type WorkThreadId,
  type WindowId,
} from "@octant/contracts";
import { homedir } from "node:os";
import { projectExtraFolderRoots } from "@octant/domain";
import type { PersistenceService } from "./persistence/persistenceService";
import type { ProjectService } from "./projectService";
import { principalActsAsHostPerson } from "./clientPrincipal";
import { isLoopbackHostname } from "./shellRoutes";
import { authenticateRouteWindowId, authenticateRoutePrincipal } from "./principalRouteContext";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { WorkFileListingService } from "./work/workFileListingService";
import type { ServerWorkFileListing } from "./serverProjects/serverWorkFiles";
import type { ProjectTerminalService } from "./code/projectTerminalService";

const METHODS = "GET, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

class WorkFileListingRouteRejected extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface WorkFileListingRouteDependencies {
  readonly service: Pick<WorkFileListingService, "list" | "resolvePrinted">;
  readonly persistence: Pick<PersistenceService, "readProject">;
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly server?: ServerWorkFileListing;
  readonly now?: () => number;
  readonly homeDirectory?: string;
  /** Where a Project terminal the window reaches started, for its relative paths. */
  readonly projectTerminals?: Pick<ProjectTerminalService, "startedIn">;
}

/**
 * Read-only listing of the folder a Work thread's Project is bound to.
 *
 * The route grants nothing: the canonical root comes from the Project the
 * window can already reach, never from the query, so a client cannot name a
 * folder and have it listed. Everything below that root is bounded and
 * confined by the listing service itself.
 */
export function createWorkFileListingRouteHandler(dependencies: WorkFileListingRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const printed = url.pathname === "/api/work/files/printed-path";
    if (url.pathname !== "/api/work/files/listing" && !printed) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse(
        { category: "invalid", message: "Work file listing requests must use loopback." },
        400,
        null,
      );
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse(
        { category: "invalid", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") {
      return failureResponse(
        { category: "invalid", message: "Work file listing request is invalid." },
        400,
        origin,
      );
    }

    let authenticatedWindowId: WindowId;
    try {
      if (url.searchParams.has("windowId")) {
        throw new WorkFileListingRouteRejected(
          "Work file listing requests cannot supply window identity.",
          400,
        );
      }
      authenticatedWindowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse(
          { category: "unauthorized", message: "Work file listing is unauthorized." },
          401,
          origin,
        );
      }
      return failureResponse(
        {
          category: "invalid",
          message:
            error instanceof WorkFileListingRouteRejected
              ? error.message
              : "Work file listing request is invalid.",
        },
        error instanceof WorkFileListingRouteRejected ? error.status : 400,
        origin,
      );
    }

    if (printed) {
      try {
        const { projectId, path, terminalId } = decodePrintedPathParams(url);
        // A server Project's files have no preview here yet, so a click on a
        // path its terminal printed has nowhere to open. Only the host's own
        // person is told so, as only they may list its files.
        if (dependencies.server?.holds(projectId)) {
          const context = authenticateRoutePrincipal({
            request,
            store: dependencies.windowAuthorityStore,
            now: now(),
          });
          if (!principalActsAsHostPerson(context.principal))
            return failureResponse(
              {
                category: "unauthorized",
                message: "Server Work files are read only by the host's own person.",
              },
              403,
              origin,
            );
          return jsonResponse({ status: "refused", reason: "no-preview" }, 200, origin);
        }
        const project = await loadAccessibleWorkProject(
          dependencies.projects,
          dependencies.persistence,
          authenticatedWindowId,
          projectId,
        );
        // A relative path is read from the folder its shell started in, which
        // only a shell this window reaches answers for.
        const startedIn =
          terminalId === undefined
            ? undefined
            : dependencies.projectTerminals?.startedIn(
                authenticatedWindowId,
                projectId,
                terminalId,
              );
        const result = await dependencies.service.resolvePrinted({
          projectId,
          rootPath: project.binding.canonicalRoot,
          ...(startedIn === undefined ? {} : { startedIn }),
          homeDirectory: dependencies.homeDirectory ?? homedir(),
          path,
        });
        return jsonResponse(decodeWorkFilePrintedPathResult(result), 200, origin);
      } catch (error) {
        if (error instanceof WorkFileListingRouteRejected) {
          return failureResponse(
            { category: error.status === 404 ? "not-found" : "invalid", message: error.message },
            error.status,
            origin,
          );
        }
        return failureResponse(
          { category: "unavailable", message: "Work file listing is unavailable." },
          503,
          origin,
        );
      }
    }

    try {
      const { projectId, threadId, directory } = decodeListingParams(url);
      if (dependencies.server?.holds(projectId)) {
        const context = authenticateRoutePrincipal({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
        // A server Project's files are read by the host's own person: at a
        // window, or on a device that person paired (maintainer decision,
        // 2026-11-13).
        if (!principalActsAsHostPerson(context.principal))
          return failureResponse(
            {
              category: "unauthorized",
              message: "Server Work files are read only by the host's own person.",
            },
            403,
            origin,
          );
        const capability = request.headers.get("x-octant-window-capability");
        const nativeSignal =
          capability === null
            ? undefined
            : dependencies.windowAuthorityStore.nativeRequestSignal(capability, now());
        // The native request signal belongs to a window. A device's request
        // carries its session's lifetime instead, which a revoke aborts.
        const lifetimes = [nativeSignal, context.abortSignal].filter(
          (lifetime) => lifetime !== undefined,
        );
        const signal =
          lifetimes.length === 0 ? request.signal : AbortSignal.any([request.signal, ...lifetimes]);
        const current = () => {
          if (signal.aborted) return false;
          try {
            const fresh = authenticateRoutePrincipal({
              request,
              store: dependencies.windowAuthorityStore,
              now: now(),
            });
            return (
              principalActsAsHostPerson(fresh.principal) &&
              String(fresh.scopeId) === String(authenticatedWindowId)
            );
          } catch {
            return false;
          }
        };
        const result = await dependencies.server.list({
          windowId: authenticatedWindowId,
          projectId,
          threadId,
          directory,
          signal,
          current,
        });
        if (!current())
          return failureResponse(
            { category: "unauthorized", message: "Work file listing authority changed." },
            403,
            origin,
          );
        return jsonResponse(decodeWorkFileListingResult(result), 200, origin);
      }
      const project = await loadAccessibleWorkProject(
        dependencies.projects,
        dependencies.persistence,
        authenticatedWindowId,
        projectId,
      );
      const result = await dependencies.service.list({
        threadId,
        projectId,
        rootPath: project.binding.canonicalRoot,
        extraFolders: projectExtraFolderRoots(project),
        ...(directory === undefined ? {} : { directory }),
        signal: request.signal,
      });
      return jsonResponse(decodeWorkFileListingResult(result), 200, origin);
    } catch (error) {
      if (error instanceof WorkFileListingRouteRejected) {
        return failureResponse(
          { category: error.status === 404 ? "not-found" : "invalid", message: error.message },
          error.status,
          origin,
        );
      }
      return failureResponse(
        { category: "unavailable", message: "Work file listing is unavailable." },
        503,
        origin,
      );
    }
  };
}

async function loadAccessibleWorkProject(
  projects: Pick<ProjectService, "bootstrap">,
  persistence: Pick<PersistenceService, "readProject">,
  authenticatedWindowId: WindowId,
  projectId: ProjectId,
) {
  const bootstrap = await projects.bootstrap(authenticatedWindowId);
  const accessible = bootstrap.active.find((candidate) => candidate.id === projectId);
  if (accessible === undefined || accessible.type !== "work" || accessible.lifecycle !== "active") {
    throw new WorkFileListingRouteRejected("Work Project is unavailable for this window.", 404);
  }
  const project = persistence.readProject(projectId);
  if (project === undefined || project.type !== "work" || project.lifecycle !== "active") {
    throw new WorkFileListingRouteRejected("Work Project is unavailable for this window.", 404);
  }
  return project;
}

function decodeListingParams(url: URL): {
  readonly projectId: ProjectId;
  readonly threadId: WorkThreadId;
  readonly directory: string | undefined;
} {
  for (const key of url.searchParams.keys()) {
    if (key !== "projectId" && key !== "threadId" && key !== "directory") {
      throw new WorkFileListingRouteRejected("Work file listing request is invalid.", 400);
    }
  }
  const projectIdRaw = url.searchParams.get("projectId");
  const threadIdRaw = url.searchParams.get("threadId");
  if (projectIdRaw === null || threadIdRaw === null) {
    throw new WorkFileListingRouteRejected(
      "Work file listing requires projectId and threadId.",
      400,
    );
  }
  let projectId: ProjectId;
  let threadId: WorkThreadId;
  try {
    projectId = decodeProjectId(projectIdRaw);
    threadId = decodeWorkThreadId(threadIdRaw);
  } catch {
    throw new WorkFileListingRouteRejected("Work file listing identity is invalid.", 400);
  }
  const directoryRaw = url.searchParams.get("directory");
  const directory =
    directoryRaw === null || directoryRaw.trim() === "" ? undefined : directoryRaw.trim();
  return { projectId, threadId, directory };
}

function decodePrintedPathParams(url: URL): {
  readonly projectId: ProjectId;
  readonly path: string;
  readonly terminalId: CodeTerminalId | undefined;
} {
  for (const key of url.searchParams.keys()) {
    if (key !== "projectId" && key !== "path" && key !== "terminalId") {
      throw new WorkFileListingRouteRejected("Printed path request is invalid.", 400);
    }
  }
  const projectIdRaw = url.searchParams.get("projectId");
  const path = url.searchParams.get("path");
  if (projectIdRaw === null || path === null || path === "" || path.length > 4_096) {
    throw new WorkFileListingRouteRejected("Printed path request is invalid.", 400);
  }
  const terminalIdRaw = url.searchParams.get("terminalId");
  try {
    return {
      projectId: decodeProjectId(projectIdRaw),
      path,
      terminalId: terminalIdRaw === null ? undefined : decodeCodeTerminalId(terminalIdRaw),
    };
  } catch {
    throw new WorkFileListingRouteRejected("Printed path identity is invalid.", 400);
  }
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function failureResponse(
  failure: { readonly category: string; readonly message: string },
  status: number,
  origin: string | null,
): Response {
  return jsonResponse({ status: "failed", failure }, status, origin);
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const parsed = new URL(origin);
    return (
      origin === parsed.origin &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  if (origin === null) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "origin",
  };
}

export type { WorkFileListingResult };
