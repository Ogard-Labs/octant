import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  LOCAL_HOST_ID,
  ProviderExecutionPolicy,
  FolderThreadAccess,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type PaneId,
  type WindowId,
  type WorkspaceLayoutNode,
  type WorkspaceTab,
  type ThreadWithFolderGrant,
  type ThreadId,
} from "@octant/contracts";
import type { CloudDocumentContext } from "@octant/contracts/cloud-documents";
import { activePaneContext } from "@octant/domain/shell-policy";
import { Schema } from "effect";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { CodeFileRootResolution } from "../checkout/checkoutThreadService";
import type { PersistenceService } from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { physicalDirectoryIdentity } from "../threadWorkingDirectoryAuthority";
import type { CloudDocumentScope } from "./cloudDocumentTypes";

function surfaceOf(layout: WorkspaceLayoutNode, pane: PaneId): WorkspaceTab | undefined {
  if (layout.kind === "split")
    return surfaceOf(layout.first, pane) ?? surfaceOf(layout.second, pane);
  return layout.paneId === pane ? layout.surface : undefined;
}

const validAccess = Schema.is(FolderThreadAccess);
const validPolicy = Schema.is(ProviderExecutionPolicy);

export function createCloudDocumentScopeResolver(input: {
  readonly persistence: Pick<
    PersistenceService,
    "readWindowWorkspace" | "readProject" | "readThreadWithCheckout" | "readCodeCheckout"
  >;
  readonly canUseWindow: (id: WindowId) => boolean;
  readonly canOpen: (id: WindowId, mode: FolderBoundRoute, threadId: string) => boolean;
  readonly modeEnabled: (mode: FolderBoundRoute) => boolean;
  readonly readWork: (id: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly runningWork: (id: string) => FolderThreadAccess | undefined;
  readonly effectiveCode: (id: WindowId, thread: ThreadWithCheckout) => ProviderExecutionPolicy;
  readonly verifyCheckout: (
    id: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    signal: AbortSignal,
  ) => Promise<Pick<CodeFileRootResolution, "rootPath" | "rootIdentity" | "current"> | undefined>;
}) {
  const { persistence } = input;
  function read(windowId: WindowId, context: CloudDocumentContext) {
    try {
      const { mode, projectId, threadId } = context;
      if (
        !input.canUseWindow(windowId) ||
        !input.modeEnabled(mode) ||
        !input.canOpen(windowId, mode, threadId)
      )
        return undefined;
      const workspace = persistence.readWindowWorkspace(windowId)?.workspace;
      if (workspace?.windowId !== windowId || workspace.activeMode !== mode) return undefined;
      const active = activePaneContext(workspace, mode);
      const surface = surfaceOf(workspace.layouts[mode], workspace.activePaneIds[mode]);
      if (
        active.mode !== mode ||
        active.host !== LOCAL_HOST_ID ||
        active.projectId !== projectId ||
        surface === undefined ||
        !("threadId" in surface) ||
        surface.mode !== mode ||
        surface.threadId !== threadId ||
        ("hostId" in surface && surface.hostId !== undefined && surface.hostId !== LOCAL_HOST_ID)
      )
        return undefined;
      const project = persistence.readProject(projectId);
      if (
        project?.type !== mode ||
        project.lifecycle !== "active" ||
        project.id !== projectId ||
        project.binding.canonicalRoot !== active.boundRoot
      )
        return undefined;
      const revision = project.bindingHistory.at(-1);
      const thread =
        context.mode === THREAD_ROUTE.folder
          ? input.readWork(context.threadId)
          : persistence.readThreadWithCheckout(context.threadId);
      if (
        revision === undefined ||
        revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot ||
        thread?.lifecycle !== "active" ||
        thread.id !== threadId ||
        thread.markedDoneAt !== undefined ||
        thread.completedAt !== undefined ||
        thread.projectId !== projectId ||
        thread.bindingRevisionId !== revision.revisionId
      )
        return undefined;

      // The same path can be removed and rebound. Include both the approved
      // folder addition and its physical identity without retaining a path in the grant.
      const main = project.binding.canonicalRoot;
      const root = approvedWorkingFolderRoot(project, thread.workingFolderId);
      if (root === undefined) return undefined;
      const mainIdentity = physicalDirectoryIdentity(main);
      const selectedIdentity = root === main ? mainIdentity : physicalDirectoryIdentity(root);
      if (mainIdentity === undefined || selectedIdentity === undefined) return undefined;
      const binding = createHash("sha256").update(
        JSON.stringify([
          revision.revisionId,
          main,
          mainIdentity,
          root,
          selectedIdentity,
          thread.workingFolderId,
          thread.workingDirectory ?? ".",
        ]),
      );
      let plan: boolean;
      let code:
        | { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity }
        | undefined;
      if ("checkoutId" in thread) {
        if (context.mode !== THREAD_ROUTE.checkout || thread.checkoutId !== context.checkoutId)
          return undefined;
        const checkout = persistence.readCodeCheckout(thread.checkoutId);
        if (
          checkout?.availability !== "available" ||
          checkout.id !== thread.checkoutId ||
          checkout.kind === "remote-root" ||
          checkout.repositoryId !== thread.repositoryId
        )
          return undefined;
        code = { thread, checkout };
        binding.update(
          JSON.stringify([
            checkout.id,
            checkout.repositoryId,
            checkout.kind,
            checkout.kind === "managed-worktree" ? checkout.ownershipReceiptId : undefined,
          ]),
        );
        const effective = input.effectiveCode(windowId, thread);
        if (!validPolicy(effective) || !validPolicy(thread.executionPolicy)) return undefined;
        plan = thread.executionPolicy === "plan" || effective === "plan";
      } else {
        if (context.mode !== THREAD_ROUTE.folder || thread.completionConfirmed === true)
          return undefined;
        const running = input.runningWork(thread.id);
        if (!validAccess(thread.access) || (running !== undefined && !validAccess(running)))
          return undefined;
        plan = thread.access === "plan" || running === "plan";
      }
      const scope: CloudDocumentScope & { readonly plan: boolean } = {
        mode,
        projectId,
        threadId,
        bindingId: binding.digest("hex"),
        actor: "person",
        principalId: OCTANT_LOCAL_ACTOR_ID,
        plan,
      };
      return { scope, code };
    } catch {
      return undefined;
    }
  }

  // Only an admitted pane may probe a checkout. Code resolves the live Git
  // worktree and its ownership receipt, then supplies a synchronous physical
  // proof for each service check during this request.
  return async (windowId: WindowId, context: CloudDocumentContext, signal: AbortSignal) => {
    const initial = read(windowId, context);
    if (!initial || signal.aborted) return;
    const { scope, code } = initial;
    const checkout = code
      ? await input
          .verifyCheckout(windowId, code.thread, code.checkout, signal)
          .catch(() => undefined)
      : undefined;
    if (code && !checkout) return;
    const bindingId = checkout
      ? createHash("sha256")
          .update(
            JSON.stringify([
              scope.bindingId,
              checkout.rootPath,
              checkout.rootIdentity.device,
              checkout.rootIdentity.inode,
            ]),
          )
          .digest("hex")
      : scope.bindingId;
    return () => {
      if (signal.aborted || (checkout && checkout.current?.() !== true)) return;
      const live = read(windowId, context)?.scope;
      if (live?.bindingId !== scope.bindingId || live.plan !== scope.plan) return;
      return { ...live, bindingId };
    };
  };
}
