import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeEvidenceContentId,
  decodeCodeTerminalId,
  decodeProjectId,
  decodeWorkCitedFileResultEnvelope,
  decodeWorkFileListingResult,
  decodeWorkFilePrintedPathResult,
  decodeThreadId,
  type ThreadId,
  MAX_CODE_CITED_FILE_PATH_LENGTH,
  type CodeTerminalId,
  type ProjectId,
  type ProjectWorkingFolderId,
  type WorkCitedFileResult,
  type WorkFileListingResult,
  type WindowId,
} from "@octant/contracts";
import { constants } from "node:fs/promises";
import { homedir } from "node:os";
import { projectExtraFolderRoots } from "@octant/domain";
import { approvedWorkingFolderRoot } from "./approvedWorkingFolders";
import { locateWorkCitedFile, readCitedHostFile } from "./checkout/citedFile";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./checkout/codeFileService";
import { openConfinedPath } from "./confinedPathOpen";
import { CitedHostContentStore } from "./fileImagePreview";
import { secretGuardRefusal } from "./process/secretGuard";
import type { PersistenceService } from "./persistence/persistenceService";
import type { ProjectService } from "./projectService";
import { principalActsAsHostPerson } from "./clientPrincipal";
import { isLoopbackHostname } from "./shellRoutes";
import { authenticateRouteWindowId, authenticateRoutePrincipal } from "./principalRouteContext";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import type { WorkFileListingService } from "./folder/workFileListingService";
import type { WorkFilePreviewRefs } from "./folder/workFilePreviewRefs";
import type { ServerWorkFileListing } from "./serverProjects/serverWorkFiles";
import type { ProjectTerminalService } from "./checkout/projectTerminalService";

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
  /** Reads the folder thread a cited-file request names, to confirm Project ownership and working folder. */
  readonly readThread?: (threadId: ThreadId) =>
    | {
        readonly projectId: ProjectId;
        readonly workingFolderId?: ProjectWorkingFolderId | undefined;
        readonly workingDirectory?: string | undefined;
      }
    | undefined;
  /** Mints path-free preview tokens for cited files inside the Project's main or extra folders. */
  readonly previewRefs?: Pick<WorkFilePreviewRefs, "hostId" | "mint">;
  /** Strict for the folder thread now; absent fails closed as Strict. */
  readonly resolveStrict?: (threadId: string) => boolean;
  /** Protected-files refusal policy; defaults to the host's configured secret guard. */
  readonly protectedRefusal?: (path: string) => string | undefined;
  /** Window-scoped process-local staging for read-only cited host files outside the Project. */
  readonly citedHostContent?: CitedHostContentStore;
}

/**
 * Read-only listing of the folder a folder thread's Project is bound to.
 *
 * The route grants nothing: the canonical root comes from the Project the
 * window can already reach, never from the query, so a client cannot name a
 * folder and have it listed. Everything below that root is bounded and
 * confined by the listing service itself.
 */
export function createWorkFileListingRouteHandler(dependencies: WorkFileListingRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const citedHostContent = dependencies.citedHostContent ?? new CitedHostContentStore();
  const protectedRefusal =
    dependencies.protectedRefusal ?? ((path: string) => secretGuardRefusal(path));
  const citedAnswer = (result: WorkCitedFileResult, origin: string | null) =>
    jsonResponse(
      decodeWorkCitedFileResultEnvelope({ kind: THREAD_PROTOCOL.folderCitedFileResult, result }),
      200,
      origin,
    );
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const printed = url.pathname === "/api/work/files/printed-path";
    const cited = url.pathname === "/api/work/files/cited";
    const citedContentMatch = /^\/api\/work\/files\/cited-content\/([^/]+)$/.exec(url.pathname);
    if (
      url.pathname !== "/api/work/files/listing" &&
      !printed &&
      !cited &&
      citedContentMatch === null
    ) {
      return undefined;
    }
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
          { category: "unauthorized", message: "File listing is unauthorized." },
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

    if (citedContentMatch !== null) {
      if (url.search !== "") {
        return failureResponse(
          { category: "invalid", message: "Thread cited file content request is invalid." },
          400,
          origin,
        );
      }
      const context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
      if (!principalActsAsHostPerson(context.principal)) {
        return failureResponse(
          {
            category: "unauthorized",
            message: "Only this computer's own person can read a cited host file.",
          },
          403,
          origin,
        );
      }
      let contentId: string;
      try {
        contentId = String(
          decodeCodeEvidenceContentId(decodeURIComponent(citedContentMatch[1] ?? "")),
        );
      } catch {
        return failureResponse(
          { category: "invalid", message: "Thread cited file content identity is invalid." },
          400,
          origin,
        );
      }
      const content = citedHostContent.read(authenticatedWindowId, contentId);
      if (content.status === "unauthorized") {
        return failureResponse(
          { category: "unauthorized", message: "Cited file content is unauthorized." },
          403,
          origin,
        );
      }
      if (content.status === "unavailable") {
        return failureResponse(
          { category: "not-found", message: "The cited file is unavailable." },
          404,
          origin,
        );
      }
      return new Response(Buffer.from(content.bytes), {
        status: 200,
        headers: {
          ...corsHeaders(origin),
          "content-type": "application/octet-stream",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-octant-content-digest": content.digest,
        },
      });
    }

    if (cited) {
      try {
        const { projectId, threadId, path } = decodeWorkCitedFileParams(url);
        const context = authenticateRoutePrincipal({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        });
        const actsAsHostPerson = principalActsAsHostPerson(context.principal);
        if (dependencies.server?.holds(projectId)) {
          if (!actsAsHostPerson) {
            return failureResponse(
              {
                category: "unauthorized",
                message: "Only the owner can read files on this server.",
              },
              403,
              origin,
            );
          }
          return citedAnswer(
            {
              status: "refused",
              reason: "on-server",
              message: "This thread works on a server, so file previews are unavailable here.",
            },
            origin,
          );
        }
        const project = await loadAccessibleWorkProject(
          dependencies.projects,
          dependencies.persistence,
          authenticatedWindowId,
          projectId,
        );
        const thread = dependencies.readThread?.(threadId);
        if (
          dependencies.readThread !== undefined &&
          (thread === undefined || String(thread.projectId) !== String(projectId))
        ) {
          throw new WorkFileListingRouteRejected("Thread is unavailable for this window.", 404);
        }
        const workingRoot =
          thread?.workingFolderId === undefined
            ? undefined
            : approvedWorkingFolderRoot(project, thread.workingFolderId);
        const extraFolders = projectExtraFolderRoots(project);
        const located = await locateWorkCitedFile({
          mainRoot: project.binding.canonicalRoot,
          ...(workingRoot === undefined ? {} : { workingRoot }),
          ...(thread?.workingDirectory === undefined
            ? {}
            : { workingDirectory: String(thread.workingDirectory) }),
          extraFolders,
          written: path,
          homeDirectory: dependencies.homeDirectory ?? homedir(),
        });
        if (located.kind === "missing") {
          return citedAnswer(
            { status: "refused", reason: "not-found", message: "No file is at that path." },
            origin,
          );
        }
        if (located.kind === "project") {
          const isRegular = await isRegularConfinedFile(located.canonicalPath);
          if (!isRegular) {
            return citedAnswer(
              { status: "refused", reason: "not-a-file", message: "That path is not a file." },
              origin,
            );
          }
          if (dependencies.previewRefs === undefined) {
            return citedAnswer(
              {
                status: "refused",
                reason: "no-preview",
                message: "File preview is unavailable on this host.",
              },
              origin,
            );
          }
          const preview = dependencies.previewRefs.mint(projectId, located.workPath, project);
          return citedAnswer(
            {
              status: "project-file",
              path: located.workPath,
              preview: { targetId: preview.targetId, opaqueRef: preview.opaqueRef },
              previewHostId: dependencies.previewRefs.hostId,
            },
            origin,
          );
        }
        if (!actsAsHostPerson) {
          return citedAnswer(
            {
              status: "refused",
              reason: "person-only",
              message:
                "Only this computer's own person can open a file outside the thread's folder.",
            },
            origin,
          );
        }
        // Fail closed as Strict when no Strict resolver was supplied.
        const strict = dependencies.resolveStrict?.(String(threadId)) ?? true;
        if (strict) {
          return citedAnswer(
            {
              status: "refused",
              reason: "strict",
              message: "Strict is on, and this file is outside the thread's folders.",
            },
            origin,
          );
        }
        const read = await readCitedHostFile(located.path, {
          maximumBytes: MAX_EDITABLE_CODE_FILE_BYTES,
          protectedRefusal,
        });
        switch (read.status) {
          case "refused":
            return citedAnswer(
              { status: "refused", reason: read.reason, message: read.message },
              origin,
            );
          case "read-only":
            return citedAnswer(
              {
                status: "host-read-only",
                path: located.path,
                byteLength: read.byteLength,
                reason: read.reason,
              },
              origin,
            );
          case "text": {
            const content = citedHostContent.put(authenticatedWindowId, read.bytes);
            if (content === undefined) {
              return failureResponse(
                { category: "unavailable", message: "The cited file is unavailable." },
                503,
                origin,
              );
            }
            return citedAnswer(
              {
                status: "host-file",
                path: located.path,
                content: {
                  contentId: decodeCodeEvidenceContentId(content.contentId),
                  digest: content.digest,
                  byteLength: content.byteLength,
                },
              },
              origin,
            );
          }
          case "image": {
            const content = citedHostContent.put(authenticatedWindowId, read.bytes);
            if (content === undefined) {
              return failureResponse(
                { category: "unavailable", message: "The cited file is unavailable." },
                503,
                origin,
              );
            }
            return citedAnswer(
              {
                status: "host-image",
                path: located.path,
                mediaType: read.mediaType,
                content: {
                  contentId: decodeCodeEvidenceContentId(content.contentId),
                  digest: content.digest,
                  byteLength: content.byteLength,
                },
              },
              origin,
            );
          }
        }
      } catch (error) {
        if (error instanceof WorkFileListingRouteRejected) {
          return failureResponse(
            { category: error.status === 404 ? "not-found" : "invalid", message: error.message },
            error.status,
            origin,
          );
        }
        return failureResponse(
          { category: "unavailable", message: "Cited file resolution is unavailable." },
          503,
          origin,
        );
      }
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
                message: "Only the owner can read files on this server.",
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
          project,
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
          { category: "unavailable", message: "File listing is unavailable." },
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
              message: "Only the owner can read files on this server.",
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
            { category: "unauthorized", message: "File listing authority changed." },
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
        project,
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
        { category: "unavailable", message: "File listing is unavailable." },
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
  if (
    accessible === undefined ||
    accessible.type !== THREAD_ROUTE.folder ||
    accessible.lifecycle !== "active"
  ) {
    throw new WorkFileListingRouteRejected("Project is unavailable for this window.", 404);
  }
  const project = persistence.readProject(projectId);
  if (
    project === undefined ||
    project.type !== THREAD_ROUTE.folder ||
    project.lifecycle !== "active"
  ) {
    throw new WorkFileListingRouteRejected("Project is unavailable for this window.", 404);
  }
  return project;
}

function decodeListingParams(url: URL): {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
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
  let threadId: ThreadId;
  try {
    projectId = decodeProjectId(projectIdRaw);
    threadId = decodeThreadId(threadIdRaw);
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

function decodeWorkCitedFileParams(url: URL): {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly path: string;
} {
  for (const key of url.searchParams.keys()) {
    if (key !== "projectId" && key !== "threadId" && key !== "path") {
      throw new WorkFileListingRouteRejected("Thread cited file request is invalid.", 400);
    }
  }
  const projectIdRaw = url.searchParams.get("projectId");
  const threadIdRaw = url.searchParams.get("threadId");
  const path = url.searchParams.get("path");
  if (
    projectIdRaw === null ||
    threadIdRaw === null ||
    path === null ||
    path.trim() === "" ||
    path.includes("\u0000") ||
    path.length > MAX_CODE_CITED_FILE_PATH_LENGTH
  ) {
    throw new WorkFileListingRouteRejected("Thread cited file request is invalid.", 400);
  }
  try {
    return {
      projectId: decodeProjectId(projectIdRaw),
      threadId: decodeThreadId(threadIdRaw),
      path,
    };
  } catch {
    throw new WorkFileListingRouteRejected("Thread cited file identity is invalid.", 400);
  }
}

async function isRegularConfinedFile(canonicalPath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof openConfinedPath>> | undefined;
  try {
    handle = await openConfinedPath(canonicalPath, constants.O_RDONLY | constants.O_NONBLOCK);
    const stats = await handle.stat();
    return stats.isFile();
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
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
