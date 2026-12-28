import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  LOCAL_HOST_ID,
  decodeAggregateVersion,
  decodeProjectId,
  type BindingReceiptId,
  type HostId,
  type Project,
  type ProjectBootstrap,
  type ProjectCommand,
  type ProjectCommandResult,
  type ProjectId,
  type ProviderExecutionPolicy,
  type WindowId,
} from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import type {
  PlatformProjectsHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  PROJECTS_TOOL_DEFINITION,
  PROJECTS_TOOL_NAME,
  builtinProjectsToolPlugin,
  composeBuiltinPlatformToolSet,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

const execFileAsync = promisify(execFile);

export { PROJECTS_TOOL_DEFINITION, PROJECTS_TOOL_NAME };

export interface ProjectAgentToolDeps {
  readonly windowId: WindowId;
  readonly hostId?: HostId;
  readonly uuid?: () => string;
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  /** Whether the turn's thread runs under Strict; absent reads as Strict. */
  readonly readStrict?: () => boolean;
  readonly bootstrap: (windowId: WindowId) => Promise<ProjectBootstrap>;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly executeProject: (
    windowId: WindowId,
    command: ProjectCommand,
  ) => Promise<ProjectCommandResult>;
  readonly prepareFolderBinding?: (input: {
    readonly windowId: WindowId;
    readonly projectType: FolderBoundRoute;
    readonly path: string;
  }) => Promise<BindingReceiptId>;
  readonly countProjectThreads?: (projectId: ProjectId) => number;
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly cloneRepository?: (input: {
    readonly remoteUrl: string;
    readonly destinationPath: string;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly status: "cloned"; readonly path: string }
    | { readonly status: "failed"; readonly message: string }
  >;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/**
 * Host-side capability adapter for `PlatformProjectsHostPort`. Keeps window
 * authority, persistence, filesystem creation, and git clone inside the host.
 */
export function createProjectsHostPort(deps: ProjectAgentToolDeps): PlatformProjectsHostPort {
  return {
    list: async ({ cursor, limit }) => {
      const boot = await deps.bootstrap(deps.windowId);
      const all = [...boot.active, ...boot.archived];
      const offset = cursor ?? 0;
      const pageSize = limit ?? 50;
      const page = all.slice(offset, offset + pageSize).map((project) => summarizeProject(project));
      return {
        status: "listed",
        total: all.length,
        projects: page,
        ...(offset + page.length < all.length ? { nextCursor: offset + page.length } : {}),
      };
    },
    read: async (rawProjectId) => {
      let id: ProjectId;
      try {
        id = decodeProjectId(rawProjectId);
      } catch {
        return {
          status: "refused",
          error: "invalid-input",
          message: "projectId must be a valid UUID.",
        };
      }
      const project = deps.readProject(id);
      if (project === undefined) return { status: "refused", error: "project-not-found" };
      return { status: "read", project: summarizeProject(project, true) };
    },
    create: async ({ title, type, workspaceRoot, createWorkspaceRootIfMissing }) => {
      const trimmedTitle = title.trim();
      if (trimmedTitle.length === 0) {
        return {
          status: "refused",
          error: "invalid-input",
          message: "title must be a non-empty string.",
        };
      }
      const resolvedRoot =
        workspaceRoot !== undefined && workspaceRoot.trim().length > 0
          ? path.resolve(workspaceRoot.trim())
          : undefined;
      const projectId = decodeProjectId((deps.uuid ?? randomUUID)());
      const expectedVersion = decodeAggregateVersion(0);
      const hostId = deps.hostId ?? LOCAL_HOST_ID;
      if (type === THREAD_ROUTE.text) {
        if (resolvedRoot !== undefined) {
          return {
            status: "refused",
            error: "invalid-input",
            message: "A Project without a folder cannot use workspaceRoot.",
          };
        }
        try {
          const result = await deps.executeProject(deps.windowId, {
            kind: PROJECT_CREATION.createMemory,
            projectId,
            expectedVersion,
            name: trimmedTitle,
            hostId,
          });
          return { status: "created", result };
        } catch (error) {
          return {
            status: "refused",
            error: "project-create-failed",
            message: error instanceof Error ? error.message : "Could not create project.",
          };
        }
      }
      if (resolvedRoot === undefined) {
        return {
          status: "refused",
          error: "invalid-input",
          message: `${type} projects require workspaceRoot.`,
        };
      }
      if (deps.prepareFolderBinding === undefined) {
        return {
          status: "refused",
          error: "project-binding-unavailable",
          message: "Folder binding preparation is unavailable on this host.",
        };
      }
      try {
        if (createWorkspaceRootIfMissing === true) {
          await mkdir(resolvedRoot, { recursive: true });
        }
        const receiptId = await deps.prepareFolderBinding({
          windowId: deps.windowId,
          projectType: type,
          path: resolvedRoot,
        });
        const command: ProjectCommand =
          type === THREAD_ROUTE.folder
            ? {
                kind: PROJECT_CREATION.createFolder,
                projectId,
                expectedVersion,
                name: trimmedTitle,
                receiptId,
                hostId,
              }
            : {
                kind: PROJECT_CREATION.createCheckout,
                projectId,
                expectedVersion,
                name: trimmedTitle,
                receiptId,
                hostId,
              };
        const result = await deps.executeProject(deps.windowId, command);
        return { status: "created", result };
      } catch (error) {
        return {
          status: "refused",
          error: "project-create-failed",
          message: error instanceof Error ? error.message : "Could not create project.",
        };
      }
    },
    update: async ({ projectId, title, archived, defaultThreadEnvMode }) => {
      let id: ProjectId;
      try {
        id = decodeProjectId(projectId);
      } catch {
        return {
          status: "refused",
          error: "invalid-input",
          message: "projectId must be a valid UUID.",
        };
      }
      const project = deps.readProject(id);
      if (project === undefined) return { status: "refused", error: "project-not-found" };
      if (defaultThreadEnvMode !== undefined && project.type !== THREAD_ROUTE.checkout) {
        return {
          status: "refused",
          error: "invalid-input",
          message: "defaultThreadEnvMode requires a Project that supports checkouts.",
        };
      }
      const trimmedTitle = title?.trim();
      const hasTitle = trimmedTitle !== undefined && trimmedTitle.length > 0;
      const requestedWorkspace =
        project.type === THREAD_ROUTE.checkout && defaultThreadEnvMode !== undefined
          ? defaultThreadEnvMode === "worktree"
            ? "managed-worktree"
            : "current-checkout"
          : undefined;
      const currentWorkspace =
        project.type === THREAD_ROUTE.checkout
          ? (project.newThreadWorkspace ?? "current-checkout")
          : undefined;
      const needsEnvMode =
        requestedWorkspace !== undefined && requestedWorkspace !== currentWorkspace;
      const hasOtherChanges = hasTitle || requestedWorkspace !== undefined;
      if (!hasOtherChanges && archived === undefined) {
        return {
          status: "refused",
          error: "invalid-input",
          message: "update requires at least one setting to change.",
        };
      }
      const needsRestore = archived === false && project.lifecycle === "archived";
      const needsArchive = archived === true && project.lifecycle !== "archived";
      if (project.lifecycle === "archived" && hasOtherChanges && !needsRestore) {
        return {
          status: "refused",
          error: "invalid-input",
          message:
            "Archived Projects are read-only. Pass archived: false to restore this Project before updating it.",
        };
      }
      const updated: string[] = [];
      try {
        let expectedVersion = project.version;
        // Restore an archived Project before applying title/workspace changes,
        // and archive an active Project after applying them so ProjectService
        // never rejects setting updates against a read-only archived Project.
        if (needsRestore) {
          await deps.executeProject(deps.windowId, {
            kind: "change-project-lifecycle",
            projectId: id,
            expectedVersion,
            lifecycle: "active",
          });
          expectedVersion = decodeAggregateVersion(Number(expectedVersion) + 1);
          updated.push("archived");
        }
        if (hasTitle) {
          await deps.executeProject(deps.windowId, {
            kind: "rename-project",
            projectId: id,
            expectedVersion,
            name: trimmedTitle,
          });
          expectedVersion = decodeAggregateVersion(Number(expectedVersion) + 1);
          updated.push("title");
        }
        if (needsEnvMode) {
          await deps.executeProject(deps.windowId, {
            kind: "change-code-project-new-thread-workspace",
            projectId: id,
            expectedVersion,
            newThreadWorkspace: requestedWorkspace,
          });
          expectedVersion = decodeAggregateVersion(Number(expectedVersion) + 1);
          updated.push("defaultThreadEnvMode");
        }
        if (needsArchive) {
          await deps.executeProject(deps.windowId, {
            kind: "change-project-lifecycle",
            projectId: id,
            expectedVersion,
            lifecycle: "archived",
          });
          updated.push("archived");
        }
        return { status: "updated", result: { status: "updated", projectId: String(id), updated } };
      } catch (error) {
        return {
          status: "refused",
          error: "project-update-failed",
          message: error instanceof Error ? error.message : "Could not update project.",
        };
      }
    },
    delete: async ({ projectId, force }) => {
      let id: ProjectId;
      try {
        id = decodeProjectId(projectId);
      } catch {
        return {
          status: "refused",
          error: "invalid-input",
          message: "projectId must be a valid UUID.",
        };
      }
      const project = deps.readProject(id);
      if (project === undefined) return { status: "refused", error: "project-not-found" };
      const threadsCount = deps.countProjectThreads?.(id) ?? 0;
      if (threadsCount > 0 && force !== true) {
        return {
          status: "refused",
          error: "project-nonempty",
          message: `Project "${project.name}" has ${threadsCount} thread(s); pass force: true to archive/remove it (folder on disk stays).`,
        };
      }
      try {
        await deps.executeProject(deps.windowId, {
          kind: "change-project-lifecycle",
          projectId: id,
          expectedVersion: project.version,
          lifecycle: "archived",
        });
        return {
          status: "deleted",
          projectId: String(id),
          result: {
            note: "Project removed from active Projects; folder on disk stays untouched.",
          },
        };
      } catch (error) {
        return {
          status: "refused",
          error: "project-delete-failed",
          message: error instanceof Error ? error.message : "Could not remove project.",
        };
      }
    },
    clone: async ({ remoteUrl, destinationPath }, signal) => {
      if (!/^(?:https:\/\/|ssh:\/\/|git@)/i.test(remoteUrl)) {
        return {
          status: "refused",
          error: "invalid-remote-url",
          message: "Only https://, ssh://, or git@ remotes are permitted.",
        };
      }
      const resolvedDest = path.resolve(destinationPath);
      try {
        const existing = await readdir(resolvedDest);
        if (existing.length > 0) {
          return {
            status: "refused",
            error: "destination-not-empty",
            message: `Destination "${resolvedDest}" is not empty.`,
          };
        }
      } catch {
        // Directory does not exist yet — fine.
      }
      if (deps.cloneRepository !== undefined) {
        const res = await deps.cloneRepository({
          remoteUrl,
          destinationPath: resolvedDest,
          ...(signal === undefined ? {} : { signal }),
        });
        return res.status === "cloned"
          ? { status: "cloned", path: res.path, remoteUrl }
          : { status: "refused", error: "clone-failed", message: res.message };
      }
      try {
        await mkdir(path.dirname(resolvedDest), { recursive: true });
        await execFileAsync("git", ["clone", "--", remoteUrl, resolvedDest]);
        return { status: "cloned", path: resolvedDest, remoteUrl };
      } catch (error) {
        return {
          status: "refused",
          error: "clone-failed",
          message: error instanceof Error ? error.message : "git clone failed.",
        };
      }
    },
  };
}

export function createProjectAgentTools(deps: ProjectAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: THREAD_ROUTE.checkout,
      inPlan: () => deps.readPosture?.() === "plan",
      fullAccess: () => deps.readPosture?.() === "full-access",
      ...(deps.readStrict === undefined ? {} : { strict: deps.readStrict }),
      allowed: () => true,
    },
    ...(deps.askConfirm === undefined ? {} : { confirm: deps.askConfirm }),
    projects: createProjectsHostPort(deps),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinProjectsToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: PROJECTS_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
      };
    },
  };
}

function summarizeProject(
  project: Project | ProjectBootstrap["active"][number],
  detailed = false,
): Record<string, unknown> {
  return {
    id: String(project.id),
    name: project.name,
    type: project.type,
    lifecycle: project.lifecycle,
    ...("binding" in project && project.binding !== undefined
      ? { workspaceRoot: project.binding.canonicalRoot }
      : {}),
    ...(detailed
      ? {
          version: project.version,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          ...(project.type === THREAD_ROUTE.checkout && "actions" in project
            ? { actions: project.actions }
            : {}),
        }
      : {}),
  };
}
