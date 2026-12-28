import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ThreadWithCheckout,
  CheckoutSettings,
  ContextSubjectRef,
  Project,
  ProjectId,
  WindowId,
  FolderThreadAccess,
  FolderSettings,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import { type ThreadId, decodeThreadId } from "@octant/contracts";
import {
  defaultPermissionModeFor,
  levelWithinProjectLimit,
  defaultWorkPermissionModeFor,
  folderAccessOf,
} from "@octant/domain/guardrail-policy";
import type { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import type { TaskAccessSubjectFacts } from "./taskAccessFacts";

export interface TaskAccessSubjectDependencies {
  readonly [THREAD_ROUTE.checkout]: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly [THREAD_ROUTE.folder]: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly project: (id: ProjectId) => Project | undefined;
  readonly checkoutSettings: () =>
    | Pick<CheckoutSettings, "defaultExecutionPolicy" | "defaultAutoApprove">
    | undefined;
  readonly folderSettings: () => Pick<FolderSettings, "defaultAccess"> | undefined;
  readonly canAccessCheckoutProject: (scope: WindowId, project: ProjectId) => boolean;
  readonly session: Pick<CodeSessionAuthorityStore, "effectiveThread">;
  readonly activeCode: (thread: ThreadWithCheckout) => ThreadWithCheckout;
  readonly runningWork: (id: string) => FolderThreadAccess | undefined;
  /** The existing server Work catalog's exact binding predicate, not a local Project grant. */
  readonly holdsServerFolderThread?: (thread: ThreadWithFolderGrant) => boolean;
  readonly workStanding?: (
    thread: ThreadWithFolderGrant,
  ) => "project-unavailable" | "binding-changed" | undefined;
  readonly tainted: (id: string) => boolean;
}

/** Re-read the same existing Project rules synchronously after the route's awaited read gate. */
export function createTaskAccessSubjectReader(deps: TaskAccessSubjectDependencies) {
  return (subject: ContextSubjectRef, windowId: WindowId): TaskAccessSubjectFacts | undefined => {
    const id = String(subject.aggregateId);
    if (subject.aggregateType === "thread.checkout") {
      const thread = deps.code(decodeThreadId(id));
      if (thread === undefined || !deps.canAccessCheckoutProject(windowId, thread.projectId))
        return undefined;
      const effective = deps.activeCode(deps.session.effectiveThread(windowId, thread));
      const project = deps.project(thread.projectId);
      const settings = deps.checkoutSettings();
      return {
        selected: thread,
        standing:
          thread.completedAt !== undefined
            ? "completed"
            : thread.lifecycle === "active"
              ? "active"
              : "inactive",
        effective,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        outsideContent: deps.tainted(id),
        ...(settings === undefined
          ? {}
          : {
              default: {
                mode: defaultPermissionModeFor({
                  project: project?.type === THREAD_ROUTE.checkout ? project : undefined,
                  settings,
                }),
                scope:
                  project?.type === THREAD_ROUTE.checkout &&
                  (project.defaultPermissionMode !== undefined ||
                    project.codeAccessPersistence === "project-default" ||
                    !levelWithinProjectLimit(
                      defaultPermissionModeFor({ settings }),
                      project.accessLimit,
                    ))
                    ? ("project" as const)
                    : ("global" as const),
              },
            }),
      };
    }
    if (subject.aggregateType !== "thread.folder") return undefined;
    const thread = deps.work(decodeThreadId(id));
    if (thread === undefined) return undefined;
    const onServer = deps.holdsServerFolderThread?.(thread) === true;
    const local = onServer ? undefined : deps.project(thread.projectId);
    const project = local?.type === THREAD_ROUTE.folder ? local : undefined;
    if (!onServer && project?.lifecycle !== "active") return undefined;
    const settings = deps.folderSettings();
    const access = deps.runningWork(id) ?? thread.access;
    const turnRefusal = deps.workStanding?.(thread);
    return {
      selected: {
        ...folderAccessOf(thread.access),
        fullAccessSandbox: thread.fullAccessSandbox,
      },
      ...(turnRefusal === undefined ? {} : { turnRefusal }),
      standing: thread.completionConfirmed
        ? "completed"
        : thread.lifecycle === "active"
          ? "active"
          : "inactive",
      effective: folderAccessOf(access),
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      outsideContent: deps.tainted(id),
      ...(settings === undefined
        ? {}
        : {
            default: {
              mode: defaultWorkPermissionModeFor({ project, settings }),
              scope:
                project?.defaultPermissionMode !== undefined ||
                !levelWithinProjectLimit(
                  defaultWorkPermissionModeFor({ settings }),
                  project?.accessLimit,
                )
                  ? ("project" as const)
                  : ("global" as const),
            },
          }),
    };
  };
}
