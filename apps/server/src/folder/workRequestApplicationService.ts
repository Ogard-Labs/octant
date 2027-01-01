import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeWorkRequestList,
  type PendingRequest,
  type WorkRequest,
  type WorkRequestCommand,
  type WorkRequestCommandResult,
  type WorkRequestList,
  type ThreadId,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import type { EventActor } from "@octant/contracts";
import { cutApprovalText } from "./workRequestRuntime";
import type { WorkRequestService, WorkRequestServiceResult } from "./workRequestService";
import { FolderThreadServiceError } from "./folderThreadService";

const MAX_WORK_REQUEST_LIST_LIMIT = 128;

type WorkProjectBootstrap = {
  readonly active: ReadonlyArray<{ readonly id: ProjectId; readonly type: string }>;
};

export interface WorkRequestApplicationProjectsPort {
  bootstrap(windowId: WindowId): Promise<WorkProjectBootstrap>;
}

export interface RequestApplicationThreadsPort {
  bootstrap(windowId: WindowId): Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly projectId: ProjectId;
      readonly title: string;
    }>;
  }>;
  /**
   * One thread this window may open, archived or not. Bootstrap leaves
   * archived threads out, so a thread-scoped read authorized against it
   * refused every archived thread the Archive page opens.
   */
  thread(
    windowId: WindowId,
    threadId: string,
  ): Promise<{ readonly id: ThreadId; readonly projectId: ProjectId }>;
}

export class WorkRequestApplicationError extends Error {
  readonly failure: { readonly code: "unauthorized" | "not-found"; readonly message: string };

  constructor(code: "unauthorized" | "not-found", message: string) {
    super(message);
    this.name = "WorkRequestApplicationError";
    this.failure = { code, message };
  }
}

export interface WorkRequestApplicationServiceOptions {
  readonly requests: Pick<
    WorkRequestService,
    "lookup" | "listPending" | "listForThread" | "resolve" | "cancel"
  >;
  readonly projects: WorkRequestApplicationProjectsPort;
  readonly threads: RequestApplicationThreadsPort;
}

/**
 * Window-scoped Work request application service. Enforces window, Project,
 * and (for thread-scoped reads) thread access before delegating to the
 * authoritative request service. Never exposes a request outside the exact
 * folder Project (and, when scoped, exact thread) the authenticated window is
 * authorized for.
 */
export class WorkRequestApplicationService {
  readonly #requests: WorkRequestApplicationServiceOptions["requests"];
  readonly #projects: WorkRequestApplicationProjectsPort;
  readonly #threads: RequestApplicationThreadsPort;

  constructor(options: WorkRequestApplicationServiceOptions) {
    this.#requests = options.requests;
    this.#projects = options.projects;
    this.#threads = options.threads;
  }

  async list(
    windowId: WindowId,
    projectId: ProjectId,
    threadId?: ThreadId,
  ): Promise<WorkRequestList> {
    await this.#assertWorkProjectAccess(windowId, projectId);
    let requests: ReadonlyArray<WorkRequest>;
    if (threadId === undefined) {
      requests = this.#requests.listPending(projectId);
    } else {
      const thread = await this.#threads
        .thread(windowId, String(threadId))
        .catch((error: unknown) => {
          if (error instanceof FolderThreadServiceError && error.failure.category === "invalid") {
            return undefined;
          }
          throw error;
        });
      if (thread === undefined || String(thread.projectId) !== String(projectId)) {
        throw new WorkRequestApplicationError(
          "unauthorized",
          "Request list is unauthorized for this thread.",
        );
      }
      requests = this.#requests
        .listForThread(projectId, threadId)
        .filter((request) => request.status === "pending");
    }
    return decodeWorkRequestList({ requests: boundWorkRequestList(requests) });
  }

  /**
   * Every pending request this window could answer through `execute`, across
   * its folder Projects: the same Project access `execute` checks, narrowed to
   * threads the window's thread list holds, so a request on a thread it
   * cannot open is never offered. The caller orders and bounds the result.
   */
  async listPendingForWindow(windowId: WindowId): Promise<ReadonlyArray<PendingRequest>> {
    const [projects, { threads }] = await Promise.all([
      this.#projects.bootstrap(windowId),
      this.#threads.bootstrap(windowId),
    ]);
    const pending: PendingRequest[] = [];
    for (const project of projects.active) {
      if (!isWorkProjectOf(projects, project.id)) continue;
      for (const request of this.#requests.listPending(project.id)) {
        const thread = threads.find(
          (candidate) =>
            String(candidate.id) === String(request.threadId) &&
            String(candidate.projectId) === String(request.projectId),
        );
        if (thread === undefined) continue;
        pending.push(pendingRequestFrom(request, thread.title));
      }
    }
    return pending;
  }

  async execute(
    windowId: WindowId,
    command: WorkRequestCommand,
    // Who answered, resolved from the authenticated principal; absent means
    // the person at this host.
    actor?: EventActor,
    // `user` when the person sent it, from a window on this host or a device
    // they paired. Only the person answers a secret question; absent refuses.
    initiator?: "user" | "agent",
  ): Promise<WorkRequestCommandResult> {
    const entry = this.#requests.lookup(command.requestId);
    if (entry === undefined) {
      throw new WorkRequestApplicationError("not-found", "Request was not found.");
    }
    await this.#assertWorkProjectAccess(windowId, entry.projectId);
    if (
      command.kind === "cancel-work-request" &&
      entry.detail.kind === "user-input" &&
      entry.detail.questionnaire?.personOnly === true &&
      initiator !== "user"
    )
      throw new WorkRequestApplicationError(
        "unauthorized",
        "Only you can dismiss this permission request.",
      );
    if (
      command.kind === "resolve-work-request" &&
      command.secretAnswer !== undefined &&
      initiator !== "user"
    ) {
      throw new WorkRequestApplicationError(
        "unauthorized",
        "Only you, from a window or a device you paired, can answer a secret question.",
      );
    }
    const result: WorkRequestServiceResult =
      command.kind === "resolve-work-request"
        ? await this.#requests.resolve(command, actor, initiator)
        : await this.#requests.cancel(command, actor, initiator);
    return unwrap(result, command.kind);
  }

  async #assertWorkProjectAccess(windowId: WindowId, projectId: ProjectId): Promise<void> {
    if (!isWorkProjectOf(await this.#projects.bootstrap(windowId), projectId)) {
      throw new WorkRequestApplicationError(
        "unauthorized",
        "Request access is unauthorized for this Project.",
      );
    }
  }
}

function isWorkProjectOf(bootstrap: WorkProjectBootstrap, projectId: ProjectId): boolean {
  const project = bootstrap.active.find((candidate) => String(candidate.id) === String(projectId));
  return project !== undefined && project.type === THREAD_ROUTE.folder;
}

function pendingRequestFrom(request: WorkRequest, threadTitle: string): PendingRequest {
  const shared = {
    mode: THREAD_ROUTE.folder,
    projectId: request.projectId,
    threadId: request.threadId,
    threadTitle,
    requestedAt: request.requestedAt,
    answer: { requestId: request.requestId, expectedVersion: request.version },
  } as const;
  return request.detail.kind === "approval"
    ? {
        ...shared,
        kind: "approval",
        text: approvalText(request.detail),
        approves: request.detail.levelChange === undefined ? "tool-call" : "level-change",
        ...(request.detail.answers === undefined ? {} : { answers: request.detail.answers }),
      }
    : {
        ...shared,
        kind: "question",
        text: request.detail.prompt,
        options: request.detail.options.map((label) => ({ label })),
        ...(request.detail.questionnaire === undefined
          ? {}
          : { questionnaire: request.detail.questionnaire }),
        ...(request.detail.secret === true ? { secret: true } : {}),
      };
}

/**
 * What an approval asks, in its card's words: the act first, unless the text
 * already starts with it. An agent may title its call with a file's name alone,
 * and the act is then what the person allows.
 */
function approvalText(detail: Extract<WorkRequest["detail"], { kind: "approval" }>): string {
  const { action, description } = detail;
  const named = description.toLowerCase().startsWith(`${action.toLowerCase()} `);
  return named || detail.levelChange !== undefined
    ? description
    : cutApprovalText(`${action}: ${description}`);
}

function unwrap(
  result: WorkRequestServiceResult,
  kind: WorkRequestCommand["kind"],
): WorkRequestCommandResult {
  if (result.status === "ok") {
    return {
      kind: kind === "resolve-work-request" ? "work-request-resolved" : "work-request-cancelled",
      request: result.request,
      ...(result.declineReason === undefined ? {} : { declineReason: result.declineReason }),
    } as WorkRequestCommandResult;
  }
  const error = new Error(result.failure.message) as Error & {
    failure: typeof result.failure;
  };
  error.failure = result.failure;
  throw error;
}

/**
 * Bound the request list to the contract's `WorkRequestList` limit before
 * decoding, most recently requested first, so a runaway pending backlog can
 * never make the list decode fail and surface as a service outage.
 */
function boundWorkRequestList(requests: ReadonlyArray<WorkRequest>): ReadonlyArray<WorkRequest> {
  return [...requests]
    .sort(
      (left, right) =>
        right.requestedAt.localeCompare(left.requestedAt) ||
        String(right.requestId).localeCompare(String(left.requestId)),
    )
    .slice(0, MAX_WORK_REQUEST_LIST_LIMIT);
}
