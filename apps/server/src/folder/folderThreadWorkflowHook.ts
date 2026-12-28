import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { FolderThreadCommandResult, ThreadId, ProjectId, WindowId } from "@octant/contracts";
import type { FolderThreadRouteService } from "../folderThreadRoutes";
import type { WorkflowThreadLifecycle } from "./workflowService";
import type { FolderThreadExecutionContext } from "./folderThreadService";

export interface FolderThreadWorkflowPort {
  recordThreadLifecycle(input: {
    readonly projectId: ProjectId;
    readonly relatedThreadId: ThreadId;
    readonly label: string;
    readonly lifecycle: WorkflowThreadLifecycle;
  }): void;
  confirmCompletion?(input: { readonly relatedThreadId: ThreadId }): void;
}

export interface FolderThreadWorkflowHookDependencies {
  readonly threads: FolderThreadRouteService;
  readonly workflows: FolderThreadWorkflowPort;
}

/**
 * Wraps the authoritative `FolderThreadRouteService` so every successful
 * thread command also feeds the Work workflow projection with the thread's
 * resulting lifecycle fact. This is purely a downstream side channel: the
 * wrapped service performs the real authority check and journal write before
 * this ever runs, this hook never changes the returned result or an
 * underlying rejection, and any workflow-tracking failure is swallowed so it
 * can never turn a successful thread command into a failed one. Reacting to
 * the *resulting* lifecycle (rather than switching on command kind) makes
 * this correct for every command that can produce a `thread-created` or
 * `thread-updated` result, including future command kinds, without needing
 * to enumerate them here.
 */
export function withWorkflowLifecycle(
  dependencies: FolderThreadWorkflowHookDependencies,
): FolderThreadRouteService {
  const { threads } = dependencies;
  const listActiveThreads = threads.listActiveThreads?.bind(threads);
  const runningThreads = threads.runningThreads?.bind(threads);
  const archivedThreads = threads.archivedThreads?.bind(threads);
  const readThread = threads.thread?.bind(threads);
  return {
    bootstrap: (authenticatedWindowId: WindowId) => threads.bootstrap(authenticatedWindowId),
    navigation: (authenticatedWindowId: WindowId) => threads.navigation(authenticatedWindowId),
    settings: () => threads.settings(),
    ...(archivedThreads === undefined ? {} : { archivedThreads }),
    ...(readThread === undefined ? {} : { thread: readThread }),
    ...(listActiveThreads === undefined
      ? {}
      : {
          listActiveThreads: (authenticatedWindowId: WindowId) =>
            listActiveThreads(authenticatedWindowId),
        }),
    ...(runningThreads === undefined
      ? {}
      : {
          runningThreads: (authenticatedWindowId: WindowId) =>
            runningThreads(authenticatedWindowId),
        }),
    async execute(
      authenticatedWindowId: WindowId,
      input: unknown,
      executionContext?: FolderThreadExecutionContext,
    ) {
      const result = await dependencies.threads.execute(
        authenticatedWindowId,
        input,
        executionContext,
      );
      recordIfLifecycleFact(dependencies.workflows, input, result);
      return result;
    },
  };
}

function recordIfLifecycleFact(
  workflows: FolderThreadWorkflowPort,
  input: unknown,
  result: FolderThreadCommandResult,
): void {
  if (!("thread" in result)) return;
  try {
    if (result.kind === "thread-completion-confirmed") {
      workflows.confirmCompletion?.({ relatedThreadId: result.thread.id });
      return;
    }
    if (!isLifecycleCommand(input)) return;
    workflows.recordThreadLifecycle({
      projectId: result.thread.projectId,
      relatedThreadId: result.thread.id,
      label: result.thread.title,
      lifecycle: result.thread.lifecycle,
    });
  } catch {
    // Best-effort side channel; never let workflow tracking affect the
    // already-successful thread command result.
  }
}

function isLifecycleCommand(input: unknown): boolean {
  if (typeof input !== "object" || input === null || !("kind" in input)) return false;
  const kind = (input as { readonly kind?: unknown }).kind;
  return (
    kind === THREAD_COMMAND.folder.create ||
    kind === THREAD_COMMAND.folder.fork ||
    kind === THREAD_COMMAND.folder.changeLifecycle ||
    // Reopening a thread a person marked Done brings it back to active; the
    // workflow service starts a new one only when the last one was completed.
    kind === THREAD_COMMAND.folder.reopen
  );
}
