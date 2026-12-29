import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadWithoutFolder,
  type ThreadWithCheckout,
  type Project,
  type ThreadWithFolderGrant,
  type ThreadId,
} from "@octant/contracts";
import {
  createLocalExtensionActivationPolicy,
  type ExtensionActivationPolicyPort,
} from "./extensionActivationService";

/**
 * The Project and thread records the host's activation policy reads. A thread
 * allows an extension only while it is active and still belongs to the scope's
 * Project; a Project only while it is active and of the scope's mode.
 */
export interface ExtensionActivationRecords {
  readProject(projectId: NonNullable<Project["id"]>): Project | undefined;
  readThreadWithoutFolder(threadId: ThreadId): ThreadWithoutFolder | undefined;
  readThreadWithFolderGrant(threadId: ThreadId): ThreadWithFolderGrant | undefined;
  readThreadWithCheckout(threadId: ThreadId): ThreadWithCheckout | undefined;
}

export function createPersistedExtensionActivationPolicy(
  records: ExtensionActivationRecords,
): ExtensionActivationPolicyPort {
  return createLocalExtensionActivationPolicy({
    project: (scope) => {
      if (scope.projectId === null) return { allowed: true, revision: 0 };
      const project = records.readProject(scope.projectId);
      return {
        allowed:
          project !== undefined && project.lifecycle === "active" && project.type === scope.mode,
        revision: Number(project?.version ?? 0),
      };
    },
    thread: (scope) => {
      if (scope.threadId === null) return { allowed: true, revision: 0 };
      if (scope.mode === THREAD_ROUTE.text) {
        const thread = records.readThreadWithoutFolder(decodeThreadId(scope.threadId));
        return {
          allowed:
            thread?.lifecycle === "active" &&
            thread.toolsOff !== true &&
            (thread.projectId ?? null) === scope.projectId,
          revision: Number(thread?.version ?? 0),
        };
      }
      if (scope.mode === THREAD_ROUTE.folder) {
        const thread = records.readThreadWithFolderGrant(decodeThreadId(scope.threadId));
        return {
          allowed: thread?.lifecycle === "active" && thread.projectId === scope.projectId,
          revision: Number(thread?.version ?? 0),
        };
      }
      const thread = records.readThreadWithCheckout(decodeThreadId(scope.threadId));
      return {
        allowed: thread?.lifecycle === "active" && thread.projectId === scope.projectId,
        revision: Number(thread?.version ?? 0),
      };
    },
  });
}
