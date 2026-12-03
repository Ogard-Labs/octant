import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import {
  decodeAggregateVersion,
  decodeProjectId,
  type Project,
  type ProjectBootstrap,
  type ProjectCommandResult,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderToolDefinition,
  type WindowId,
} from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";

const execFileAsync = promisify(execFile);

export const PROJECTS_TOOL_NAME = "octant_projects";

export const PROJECTS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PROJECTS_TOOL_NAME,
  description:
    "List, read, create, update, archive/delete, or clone Octant Projects. list and read are Plan-safe reads; create, update, delete, and clone are refused in Plan and ask below Full access. Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "list", "read", "create", "update", "delete", "clone"],
      },
      projectId: { type: "string" },
      title: { type: "string", maxLength: 160 },
      type: { type: "string", enum: ["code", "work", "chat"] },
      workspaceRoot: { type: "string", maxLength: 1_024 },
      createWorkspaceRootIfMissing: { type: "boolean" },
      archived: { type: "boolean" },
      defaultThreadEnvMode: { type: "string", enum: ["local", "worktree"] },
      force: { type: "boolean" },
      remoteUrl: { type: "string", maxLength: 512 },
      repository: { type: "string", maxLength: 256 },
      destinationPath: { type: "string", maxLength: 1_024 },
      cursor: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const HELP = [
  "list { cursor?, limit? }: list Projects visible in this window (Plan-safe).",
  "read { projectId }: read one Project's workspace root, settings, and actions (Plan-safe).",
  "create { title, type?, workspaceRoot?, createWorkspaceRootIfMissing? }: register a Project folder (creates folder if requested). Refused in Plan; asks below Full access.",
  "update { projectId, title?, archived?, defaultThreadEnvMode? }: update Project settings (omitted fields stay unchanged). Refused in Plan; asks below Full access.",
  "delete { projectId, force? }: archive/remove a Project from Octant (folder on disk stays; force true required when nonempty). Refused in Plan; asks below Full access.",
  "clone { repository or remoteUrl, destinationPath }: clone a git repository into a new or empty destinationPath, then register with create. Refused in Plan; asks below Full access.",
].join("\n");

export interface ProjectAgentToolDeps {
  readonly windowId: WindowId;
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  readonly bootstrap: (windowId: WindowId) => Promise<ProjectBootstrap>;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly executeProject: (windowId: WindowId, command: unknown) => Promise<ProjectCommandResult>;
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

function fail(error: string, message?: string) {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

function ok(result: unknown) {
  return { result, isError: false };
}

export function createProjectAgentTools(deps: ProjectAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const tools: AppManagedToolSet = {
    definitions: isToolAllowedByAllowlist(allowlist, PROJECTS_TOOL_NAME)
      ? [PROJECTS_TOOL_DEFINITION]
      : [],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return fail("tool-interrupted");
      if (name !== PROJECTS_TOOL_NAME) return fail("tool-unavailable");
      const profile = decideProfileToolConstraint({
        toolId: PROJECTS_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") return fail("profile-tool-refused", profile.reason);

      let parsed: unknown;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      const fields = parsed as Record<string, unknown>;
      const operation = fields.operation;

      if (operation === "list") {
        const boot = await deps.bootstrap(deps.windowId);
        const all = [...boot.active, ...boot.archived];
        const offset =
          typeof fields.cursor === "number" && Number.isInteger(fields.cursor) && fields.cursor >= 0
            ? fields.cursor
            : 0;
        const limit =
          typeof fields.limit === "number" && Number.isInteger(fields.limit) && fields.limit >= 1
            ? Math.min(100, fields.limit)
            : 50;
        const page = all.slice(offset, offset + limit);
        return ok({
          status: "listed",
          total: all.length,
          projects: page.map((project) => summarizeProject(project)),
          ...(offset + page.length < all.length ? { nextCursor: offset + page.length } : {}),
        });
      }

      if (operation === "read") {
        if (typeof fields.projectId !== "string") {
          return fail("invalid-input", "read requires projectId.");
        }
        let id: ProjectId;
        try {
          id = decodeProjectId(fields.projectId);
        } catch {
          return fail("invalid-input", "projectId must be a valid UUID.");
        }
        const project = deps.readProject(id);
        if (project === undefined) return fail("project-not-found");
        return ok({ status: "read", project: summarizeProject(project, true) });
      }

      const posture = deps.readPosture?.();
      if (posture === "plan") {
        return fail("plan-mode-read-only", `Plan mode cannot run projects.${String(operation)}.`);
      }

      const gate = async (summary: string) => {
        if (posture === "full-access") return undefined;
        if (deps.askConfirm === undefined) {
          return fail(
            "approval-unavailable",
            "Human confirmation is required for this project change.",
          );
        }
        const answer = await deps.askConfirm(summary, signal);
        return answer === "approved"
          ? undefined
          : fail(
              `project-approval-${answer}`,
              answer === "denied" ? "The person declined." : "Not approved.",
            );
      };

      if (operation === "create") {
        if (typeof fields.title !== "string" || fields.title.trim().length === 0) {
          return fail("invalid-input", "create requires a non-empty title.");
        }
        const title = fields.title.trim();
        const type =
          fields.type === "work" || fields.type === "chat" || fields.type === "code"
            ? fields.type
            : "code";
        const workspaceRoot =
          typeof fields.workspaceRoot === "string" && fields.workspaceRoot.trim().length > 0
            ? path.resolve(fields.workspaceRoot.trim())
            : undefined;
        const denied = await gate(
          `Create ${type} Project "${title}"${workspaceRoot === undefined ? "" : ` at ${workspaceRoot}`}?`,
        );
        if (denied !== undefined) return denied;
        if (workspaceRoot !== undefined && fields.createWorkspaceRootIfMissing === true) {
          await mkdir(workspaceRoot, { recursive: true });
        }
        try {
          const result = await deps.executeProject(deps.windowId, {
            kind: "create-project",
            name: title,
            type,
            ...(workspaceRoot === undefined ? {} : { rootPath: workspaceRoot }),
          });
          return ok({ status: "created", result });
        } catch (error) {
          return fail(
            "project-create-failed",
            error instanceof Error ? error.message : "Could not create project.",
          );
        }
      }

      if (operation === "update") {
        if (typeof fields.projectId !== "string") {
          return fail("invalid-input", "update requires projectId.");
        }
        let id: ProjectId;
        try {
          id = decodeProjectId(fields.projectId);
        } catch {
          return fail("invalid-input", "projectId must be a valid UUID.");
        }
        const project = deps.readProject(id);
        if (project === undefined) return fail("project-not-found");
        const denied = await gate(`Update settings for Project "${project.name}"?`);
        if (denied !== undefined) return denied;
        const updated: string[] = [];
        try {
          let expectedVersion = project.version;
          if (typeof fields.title === "string" && fields.title.trim().length > 0) {
            await deps.executeProject(deps.windowId, {
              kind: "rename-project",
              projectId: id,
              expectedVersion,
              name: fields.title.trim(),
            });
            expectedVersion = decodeAggregateVersion(Number(expectedVersion) + 1);
            updated.push("title");
          }
          if (typeof fields.archived === "boolean") {
            await deps.executeProject(deps.windowId, {
              kind: "change-project-lifecycle",
              projectId: id,
              expectedVersion,
              lifecycle: fields.archived ? "archived" : "active",
            });
            expectedVersion = decodeAggregateVersion(Number(expectedVersion) + 1);
            updated.push("archived");
          }
          if (
            project.type === "code" &&
            (fields.defaultThreadEnvMode === "local" || fields.defaultThreadEnvMode === "worktree")
          ) {
            await deps.executeProject(deps.windowId, {
              kind: "change-code-project-new-thread-workspace",
              projectId: id,
              expectedVersion,
              newThreadWorkspace:
                fields.defaultThreadEnvMode === "worktree" ? "new-worktree" : "shared-checkout",
            });
            updated.push("defaultThreadEnvMode");
          }
          if (updated.length === 0) {
            return fail("invalid-input", "update requires at least one setting to change.");
          }
          return ok({ status: "updated", projectId: String(id), updated });
        } catch (error) {
          return fail(
            "project-update-failed",
            error instanceof Error ? error.message : "Could not update project.",
          );
        }
      }

      if (operation === "delete") {
        if (typeof fields.projectId !== "string") {
          return fail("invalid-input", "delete requires projectId.");
        }
        let id: ProjectId;
        try {
          id = decodeProjectId(fields.projectId);
        } catch {
          return fail("invalid-input", "projectId must be a valid UUID.");
        }
        const project = deps.readProject(id);
        if (project === undefined) return fail("project-not-found");
        const threadsCount = deps.countProjectThreads?.(id) ?? 0;
        if (threadsCount > 0 && fields.force !== true) {
          return fail(
            "project-nonempty",
            `Project "${project.name}" has ${threadsCount} thread(s); pass force: true to archive/remove it (folder on disk stays).`,
          );
        }
        const denied = await gate(
          `Archive/remove Project "${project.name}" from Octant? (Files on disk stay untouched.)`,
        );
        if (denied !== undefined) return denied;
        try {
          await deps.executeProject(deps.windowId, {
            kind: "change-project-lifecycle",
            projectId: id,
            expectedVersion: project.version,
            lifecycle: "archived",
          });
          return ok({
            status: "deleted",
            projectId: String(id),
            note: "Project removed from active Projects; folder on disk stays untouched.",
          });
        } catch (error) {
          return fail(
            "project-delete-failed",
            error instanceof Error ? error.message : "Could not remove project.",
          );
        }
      }

      if (operation === "clone") {
        const rawRemote =
          typeof fields.remoteUrl === "string" && fields.remoteUrl.trim().length > 0
            ? fields.remoteUrl.trim()
            : typeof fields.repository === "string" &&
                /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fields.repository.trim())
              ? `https://github.com/${fields.repository.trim()}.git`
              : undefined;
        const destRaw =
          typeof fields.destinationPath === "string" ? fields.destinationPath.trim() : "";
        if (rawRemote === undefined || destRaw.length === 0) {
          return fail(
            "invalid-input",
            "clone requires remoteUrl (or owner/repo) and destinationPath.",
          );
        }
        if (!/^(?:https:\/\/|ssh:\/\/|git@)/i.test(rawRemote)) {
          return fail(
            "invalid-remote-url",
            "Only https://, ssh://, or git@ remotes are permitted.",
          );
        }
        const destinationPath = path.resolve(destRaw);
        try {
          const existing = await readdir(destinationPath);
          if (existing.length > 0) {
            return fail("destination-not-empty", `Destination "${destinationPath}" is not empty.`);
          }
        } catch {
          // Directory does not exist yet — fine.
        }
        const denied = await gate(`Clone ${rawRemote} into ${destinationPath}?`);
        if (denied !== undefined) return denied;
        if (deps.cloneRepository !== undefined) {
          const res = await deps.cloneRepository({
            remoteUrl: rawRemote,
            destinationPath,
            ...(signal === undefined ? {} : { signal }),
          });
          return res.status === "cloned"
            ? ok({ status: "cloned", destinationPath: res.path })
            : fail("clone-failed", res.message);
        }
        try {
          await mkdir(path.dirname(destinationPath), { recursive: true });
          await execFileAsync("git", ["clone", "--", rawRemote, destinationPath]);
          return ok({ status: "cloned", destinationPath });
        } catch (error) {
          return fail("clone-failed", error instanceof Error ? error.message : "git clone failed.");
        }
      }

      return fail("invalid-input", "Unknown projects operation.");
    },
  };
  return withToolFamilyHelp(tools, { [PROJECTS_TOOL_NAME]: HELP });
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
          ...(project.type === "code" && "actions" in project ? { actions: project.actions } : {}),
        }
      : {}),
  };
}
