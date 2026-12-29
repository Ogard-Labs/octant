import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadId,
  decodeCodeRelativePath,
  decodeWindowId,
  type ThreadWithCheckout,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import { OCTANT_CREDENTIAL_TOOL } from "@octant/contracts/credential-request";
import { isToolAllowedByAllowlist } from "@octant/domain";
import type { PersistenceService } from "../persistence/persistenceService";
import type { CodeFileRootAuthorityPort } from "../checkout/checkoutThreadService";
import type { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import type { CodeOperationRuntime } from "../checkout/codeOperationRuntime";
import type { CommandCredentialContext } from "./commandCredentialBindings";
import { sandboxCommandState } from "../process/sandboxRuntimePolicy";

/** Person and provider requests resolve the same effective Code authority. */
export function commandCredentialContext(options: {
  readonly persistence: Pick<
    PersistenceService,
    "readThreadWithCheckout" | "readCodeCheckout" | "readProject"
  >;
  readonly read: (windowId: WindowId, threadId: ThreadId) => Promise<ThreadWithCheckout>;
  readonly roots: CodeFileRootAuthorityPort;
  readonly session: Pick<CodeSessionAuthorityStore, "effectiveThread">;
  readonly runtime: Pick<CodeOperationRuntime, "threadWithActiveTurnPosture"> | undefined;
  readonly providerRevision: (thread: ThreadWithCheckout) => number | undefined;
  readonly windowCurrent: (windowId: WindowId) => boolean;
  readonly canAccess: (windowId: WindowId, projectId: ProjectId) => boolean;
}): (windowId: string, threadId: string) => Promise<CommandCredentialContext | undefined> {
  const effective = (windowId: WindowId, thread: ThreadWithCheckout) => {
    const session = options.session.effectiveThread(windowId, thread);
    return options.runtime?.threadWithActiveTurnPosture?.(session) ?? session;
  };
  const key = (thread: ThreadWithCheckout) =>
    JSON.stringify([
      thread.id,
      thread.projectId,
      thread.bindingRevisionId,
      thread.checkoutId,
      thread.providerInstanceId,
      thread.modelId,
      thread.modelOptionValues,
      thread.profileId,
      thread.toolConstraints,
      thread.executionPolicy,
      thread.strict,
      thread.fullAccessSandbox,
      thread.lifecycle,
    ]);
  return async (window, threadId) => {
    try {
      const windowId = decodeWindowId(window);
      const id = decodeThreadId(threadId);
      if (!options.windowCurrent(windowId)) return undefined;
      const read = await options.read(windowId, id);
      const thread = effective(windowId, read);
      if (
        thread.lifecycle !== "active" ||
        !isToolAllowedByAllowlist(thread.toolConstraints ?? [], OCTANT_CREDENTIAL_TOOL.name) ||
        !options.canAccess(windowId, thread.projectId)
      )
        return undefined;
      const providerRevision = options.providerRevision(thread);
      if (providerRevision === undefined) return undefined;
      const checkout = options.persistence.readCodeCheckout(thread.checkoutId);
      if (checkout === undefined || checkout.kind === "remote-root") return undefined;
      const projectAuthority = () => {
        const project = options.persistence.readProject(thread.projectId);
        return project?.type !== THREAD_ROUTE.checkout
          ? undefined
          : JSON.stringify([
              project.id,
              project.lifecycle,
              project.binding,
              project.bindingHistory.at(-1)?.revisionId,
              project.providerPolicy,
              project.nativeProviders,
              project.codeAccessPersistence,
            ]);
      };
      const checkoutAuthority = () => {
        const current = options.persistence.readCodeCheckout(thread.checkoutId);
        return current === undefined
          ? undefined
          : JSON.stringify([
              current.id,
              current.repositoryId,
              current.kind,
              current.availability,
              current.kind === "managed-worktree" ? current.ownershipReceiptId : undefined,
            ]);
      };
      const projectKey = projectAuthority();
      const checkoutKey = checkoutAuthority();
      const root = await options.roots.resolve(
        windowId,
        thread,
        checkout,
        decodeCodeRelativePath("package.json"),
      );
      if (root === undefined) return undefined;
      const authorityKey = key(thread);
      const sandbox = sandboxCommandState(threadId);
      const sandboxKey = JSON.stringify(sandbox);

      const current = () => {
        try {
          const stored = options.persistence.readThreadWithCheckout(id);
          return (
            stored !== undefined &&
            options.windowCurrent(windowId) &&
            options.providerRevision(stored) === providerRevision &&
            options.canAccess(windowId, thread.projectId) &&
            key(effective(windowId, stored)) === authorityKey &&
            JSON.stringify(sandboxCommandState(threadId)) === sandboxKey &&
            projectKey !== undefined &&
            projectAuthority() === projectKey &&
            checkoutAuthority() === checkoutKey
          );
        } catch {
          return false;
        }
      };
      const revalidate = async () => {
        try {
          if (!current()) return false;
          const fresh = await options.roots.resolve(
            windowId,
            thread,
            checkout,
            decodeCodeRelativePath("package.json"),
          );
          return (
            current() &&
            fresh !== undefined &&
            fresh.rootPath === root.rootPath &&
            JSON.stringify(fresh.rootIdentity) === JSON.stringify(root.rootIdentity) &&
            String(fresh.fileId) === String(root.fileId)
          );
        } catch {
          return false;
        }
      };
      if (!current()) return undefined;
      return {
        windowId: window,
        threadId,
        projectId: String(thread.projectId),
        root: root.rootPath,
        authorityKey,
        executionPolicy: thread.executionPolicy,
        ...(sandbox === undefined ? {} : { strict: sandbox.strict, legacySandbox: sandbox.legacy }),
        current,
        revalidate,
      };
    } catch {
      return undefined;
    }
  };
}
