import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { basename, resolve } from "node:path";
import {
  LOCAL_HOST_ID,
  type AgentMcpErrorCategory,
  type ProjectSummary,
  ProjectBootstrap,
  ProjectCommandResult,
  decodeHostAnswer,
} from "@octant/contracts";
import { refusalCategoryFromResponse } from "./agentHost";
import { failureMessage, type OpenedLocalControlSession } from "./localControl";

export type ProjectCliCommand =
  | {
      readonly action: "add";
      readonly path: string;
      readonly projectType: FolderBoundRoute;
      readonly name?: string;
    }
  | { readonly action: "remove"; readonly name: string }
  | { readonly action: "rename"; readonly name: string; readonly newName: string }
  | {
      readonly action: "access";
      readonly name: string;
      readonly access: "full-access" | "approval-gated";
    };

const ALLOWED_FLAGS: Readonly<Record<ProjectCliCommand["action"], readonly string[]>> = {
  add: ["name", "type"],
  remove: [],
  rename: [],
  access: [],
};

export function resolveProjectCliCommand(
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): ProjectCliCommand | undefined {
  const [action, ...rest] = positional;
  if (action !== "add" && action !== "remove" && action !== "rename" && action !== "access")
    return undefined;
  const allowed = ALLOWED_FLAGS[action];
  if (Object.keys(flags).some((flag) => !allowed.includes(flag))) return undefined;
  if (action === "add") {
    const [path] = rest;
    if (path === undefined || rest.length !== 1) return undefined;
    const type = flags.type ?? THREAD_ROUTE.checkout;
    if (type !== THREAD_ROUTE.folder && type !== THREAD_ROUTE.checkout) return undefined;
    const name = flags.name;
    if (name !== undefined && (typeof name !== "string" || name.trim() === "")) return undefined;
    return {
      action: "add",
      path,
      projectType: type,
      ...(typeof name === "string" ? { name: name.trim() } : {}),
    };
  }
  if (action === "remove") {
    const [name] = rest;
    if (name === undefined || rest.length !== 1 || name.trim() === "") return undefined;
    return { action: "remove", name: name.trim() };
  }
  if (action === "access") {
    const [name, access] = rest;
    if (name === undefined || access === undefined || rest.length !== 2) return undefined;
    if (name.trim() === "") return undefined;
    if (access !== "full-access" && access !== "approval-gated") return undefined;
    return { action: "access", name: name.trim(), access };
  }
  const [name, newName] = rest;
  if (name === undefined || newName === undefined || rest.length !== 2) return undefined;
  if (name.trim() === "" || newName.trim() === "") return undefined;
  return { action: "rename", name: name.trim(), newName: newName.trim() };
}

/**
 * Binds a folder and creates the Project on it, the two commands the app's
 * "Add Project" sends: the host checks the folder when it issues the binding
 * receipt, so a folder it refuses never becomes a Project. A folder an active
 * Project of the same type already holds is answered with that Project.
 */
export async function addProject(
  session: OpenedLocalControlSession,
  input: {
    /** An absolute folder path. */
    readonly path: string;
    readonly projectType: FolderBoundRoute;
    readonly name?: string;
    /** Optional pre-generated Project UUID for idempotent creation. */
    readonly projectId?: string;
  },
): Promise<
  | {
      readonly kind: "added" | "already-added";
      readonly projectId: string;
      readonly name: string;
      readonly path: string;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly category?: AgentMcpErrorCategory;
    }
> {
  const receipt = await session.send({
    path: "/api/desktop/project-binding-receipts",
    method: "POST",
    body: { windowId: session.windowId, projectType: input.projectType, path: input.path },
  });
  if (receipt.status !== 201) {
    return {
      kind: "refused",
      message: failureMessage(receipt, "Octant refused this Project root."),
      category: refusalCategoryFromResponse(receipt),
    };
  }
  const receiptId = receiptIdOf(receipt.body);
  if (receiptId === undefined) {
    return {
      kind: "refused",
      message: "Octant returned an unusable Project binding receipt.",
      category: "failed",
    };
  }
  const name = input.name ?? basename(input.path);
  const projectId = input.projectId ?? randomUUID();
  const executed = await session.send({
    path: "/api/projects/commands",
    method: "POST",
    body: {
      kind:
        input.projectType === THREAD_ROUTE.folder
          ? PROJECT_CREATION.createFolder
          : PROJECT_CREATION.createCheckout,
      projectId,
      expectedVersion: 0,
      name,
      receiptId,
      hostId: LOCAL_HOST_ID,
      skipIfAlreadyAProject: true,
    },
  });
  if (executed.status !== 200) {
    return {
      kind: "refused",
      message: failureMessage(executed, "Octant refused this Project."),
      category: refusalCategoryFromResponse(executed),
    };
  }
  const held = alreadyAddedProject(executed.body);
  if (held !== undefined && String(held.id) !== projectId) {
    return {
      kind: "already-added",
      projectId: String(held.id),
      name: held.name,
      path: held.binding.canonicalRoot,
    };
  }
  return { kind: "added", projectId, name, path: input.path };
}

function alreadyAddedProject(body: unknown) {
  const kind = typeof body === "object" && body !== null && "kind" in body ? body.kind : undefined;
  if (
    kind !== PROJECT_CREATION.folderAlreadyAdded &&
    kind !== PROJECT_CREATION.checkoutAlreadyAdded
  ) {
    return undefined;
  }
  const result = decodeHostAnswer(ProjectCommandResult)(body);
  return result.kind === PROJECT_CREATION.folderAlreadyAdded ||
    result.kind === PROJECT_CREATION.checkoutAlreadyAdded
    ? result.project
    : undefined;
}

export interface RunProjectCliCommandInput {
  readonly command: ProjectCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly cwd: string;
  readonly stdout: { readonly write: (chunk: string) => unknown };
  readonly stderr: { readonly write: (chunk: string) => unknown };
}

export async function runProjectCliCommand(input: RunProjectCliCommandInput): Promise<number> {
  const { command, session } = input;
  if (command.action === "add") {
    const added = await addProject(session, {
      path: resolve(input.cwd, command.path),
      projectType: command.projectType,
      ...(command.name === undefined ? {} : { name: command.name }),
    });
    if (added.kind === "refused") {
      input.stderr.write(`${added.message}\n`);
      return 1;
    }
    input.stdout.write(
      added.kind === "already-added"
        ? `This folder is already Project ${added.name}. Nothing was added.\n`
        : `Project ${added.name}\n`,
    );
    input.stdout.write(`${added.path}\n`);
    return 0;
  }

  const projects = await readProjects(session);
  if (projects.kind === "refuses") {
    input.stderr.write(`${projects.reason}\n`);
    return 1;
  }
  const matches = projects.active.filter((project) => project.name === command.name);
  if (matches.length === 0) {
    input.stderr.write(`No active Project is named ${command.name}.\n`);
    return 1;
  }
  const [project] = matches;
  if (matches.length > 1 || project === undefined) {
    input.stderr.write(
      `More than one active Project is named ${command.name}. Rename them in Octant first.\n`,
    );
    return 1;
  }
  if (command.action === "access") {
    if (project.type !== THREAD_ROUTE.checkout) {
      input.stderr.write(
        `Project ${project.name} cannot remember Full access. Set access for each thread instead.\n`,
      );
      return 1;
    }
    const remembered = project.codeAccessPersistence === "project-default";
    if (remembered === (command.access === "full-access")) {
      input.stdout.write(
        remembered
          ? `Project ${project.name} already remembers Full access.\n`
          : `Project ${project.name} does not remember Full access.\n`,
      );
      return 0;
    }
    const executed = await session.send({
      path: "/api/projects/commands",
      method: "POST",
      body: {
        kind: "change-code-project-access",
        projectId: project.id,
        expectedVersion: project.version,
        codeAccessPersistence:
          command.access === "full-access" ? "project-default" : "current-session",
      },
    });
    if (executed.status !== 200) {
      input.stderr.write(`${failureMessage(executed, "Octant refused this Project change.")}\n`);
      return 1;
    }
    input.stdout.write(
      command.access === "full-access"
        ? `Project ${project.name} remembers Full access. New threads that ask for it start without a per-thread confirmation.\n`
        : `Project ${project.name} no longer remembers Full access. It needs a per-thread confirmation again.\n`,
    );
    return 0;
  }

  const executed = await session.send({
    path: "/api/projects/commands",
    method: "POST",
    body:
      command.action === "remove"
        ? {
            kind: "change-project-lifecycle",
            projectId: project.id,
            expectedVersion: project.version,
            lifecycle: "archived",
          }
        : {
            kind: "rename-project",
            projectId: project.id,
            expectedVersion: project.version,
            name: command.newName,
          },
  });
  if (executed.status !== 200) {
    input.stderr.write(`${failureMessage(executed, "Octant refused this Project change.")}\n`);
    return 1;
  }
  input.stdout.write(
    command.action === "remove"
      ? `Archived Project ${project.name}. Its threads and memory are kept.\n`
      : `Renamed Project ${project.name} to ${command.newName}.\n`,
  );
  return 0;
}

async function readProjects(
  session: OpenedLocalControlSession,
): Promise<
  | { readonly kind: "read"; readonly active: ReadonlyArray<ProjectSummary> }
  | { readonly kind: "refuses"; readonly reason: string }
> {
  const response = await session.send({ path: "/api/projects/bootstrap", method: "GET" });
  if (response.status !== 200) {
    return {
      kind: "refuses",
      reason: failureMessage(response, "Octant refused to list Projects."),
    };
  }
  try {
    return { kind: "read", active: decodeHostAnswer(ProjectBootstrap)(response.body).active };
  } catch {
    return { kind: "refuses", reason: "Octant returned an unreadable Project list." };
  }
}

function receiptIdOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const receiptId = (body as Record<string, unknown>).receiptId;
  return typeof receiptId === "string" && receiptId !== "" ? receiptId : undefined;
}
