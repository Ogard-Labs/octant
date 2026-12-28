import type {
  ThreadWithCheckout,
  CodeSettings,
  ContextSubjectRef,
  Project,
  ProjectId,
  WindowId,
  WorkAccess,
  WorkSettings,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import { type ThreadId, decodeThreadId } from "@octant/contracts";
import {
  defaultPermissionModeFor,
  levelWithinProjectLimit,
  defaultWorkPermissionModeFor,
  workThreadAccessOf,
} from "@octant/domain/guardrail-policy";
import type { CodeSessionAuthorityStore } from "../code/codeSessionAuthorityStore";
import type { TaskAccessSubjectFacts } from "./taskAccessFacts";

export interface TaskAccessSubjectDependencies {
  readonly code: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly work: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly project: (id: ProjectId) => Project | undefined;
  readonly codeSettings: () =>
    | Pick<CodeSettings, "defaultExecutionPolicy" | "defaultAutoApprove">
    | undefined;
  readonly workSettings: () => Pick<WorkSettings, "defaultAccess"> | undefined;
  readonly canAccessCodeProject: (scope: WindowId, project: ProjectId) => boolean;
  readonly session: Pick<CodeSessionAuthorityStore, "effectiveThread">;
  readonly activeCode: (thread: ThreadWithCheckout) => ThreadWithCheckout;
  readonly runningWork: (id: string) => WorkAccess | undefined;
  /** The existing server Work catalog's exact binding predicate, not a local Project grant. */
  readonly holdsServerWorkThread?: (thread: ThreadWithFolderGrant) => boolean;
  readonly workStanding?: (
    thread: ThreadWithFolderGrant,
  ) => "project-unavailable" | "binding-changed" | undefined;
  readonly tainted: (id: string) => boolean;
}

/** Re-read the same existing Project rules synchronously after the route's awaited read gate. */
export function createTaskAccessSubjectReader(deps: TaskAccessSubjectDependencies) {
  return (subject: ContextSubjectRef, windowId: WindowId): TaskAccessSubjectFacts | undefined => {
    const id = String(subject.aggregateId);
    if (subject.aggregateType === "code-thread") {
      const thread = deps.code(decodeThreadId(id));
      if (thread === undefined || !deps.canAccessCodeProject(windowId, thread.projectId))
        return undefined;
      const effective = deps.activeCode(deps.session.effectiveThread(windowId, thread));
      const project = deps.project(thread.projectId);
      const settings = deps.codeSettings();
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
                  project: project?.type === "code" ? project : undefined,
                  settings,
                }),
                scope:
                  project?.type === "code" &&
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
    if (subject.aggregateType !== "work-thread") return undefined;
    const thread = deps.work(decodeThreadId(id));
    if (thread === undefined) return undefined;
    const onServer = deps.holdsServerWorkThread?.(thread) === true;
    const local = onServer ? undefined : deps.project(thread.projectId);
    const project = local?.type === "work" ? local : undefined;
    if (!onServer && project?.lifecycle !== "active") return undefined;
    const settings = deps.workSettings();
    const access = deps.runningWork(id) ?? thread.access;
    const turnRefusal = deps.workStanding?.(thread);
    return {
      selected: {
        ...workThreadAccessOf(thread.access),
        fullAccessSandbox: thread.fullAccessSandbox,
      },
      ...(turnRefusal === undefined ? {} : { turnRefusal }),
      standing: thread.completionConfirmed
        ? "completed"
        : thread.lifecycle === "active"
          ? "active"
          : "inactive",
      effective: workThreadAccessOf(access),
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
