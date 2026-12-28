import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  decodeCodeCheckoutIdentity,
  decodeThreadWithCheckout,
  decodeProject,
  decodeWindowId,
  decodeWorkspaceTab,
  decodeThreadWithFolderGrant,
  type BoundProject,
  type WindowWorkspace,
} from "@octant/contracts";
import type { CloudDocumentContext } from "@octant/contracts/cloud-documents";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { plainFolderCheckoutIdentity } from "../code/codeCheckoutRootResolver";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

export const now = "2026-12-23T12:00:00.000Z";
const root = realpathSync.native(import.meta.dirname);
export const windowId = decodeWindowId(randomUUID());

const actor = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID };
const metadata = { version: 1, createdAt: now, updatedAt: now, lifecycle: "active" };

function project(mode: "work" | "code", revisionId: string, canonicalRoot: string): BoundProject {
  const binding = { canonicalRoot };
  const result = decodeProject({
    ...metadata,
    id: randomUUID(),
    type: mode,
    name: "Drafts",
    pinned: false,
    rank: "0/1",
    binding,
    bindingHistory: [{ revisionId, revision: 1, currentBinding: binding, actor, changedAt: now }],
    extraFolders:
      canonicalRoot === root
        ? [
            {
              canonicalRoot: realpathSync.native(join(root, "..", "work")),
              addedRevision: 1,
              addedBy: actor,
              addedAt: now,
            },
          ]
        : [],
    ...(mode === "code" ? { codeAccessPersistence: "current-session" } : {}),
  });
  if (result.type === "chat") throw new Error("Expected a bound Project");
  return result;
}

export function workspaceFor(
  context: CloudDocumentContext,
  id = windowId,
  canonicalRoot = root,
): WindowWorkspace {
  const { mode, threadId, projectId } = context;
  const workspace = defaultWindowWorkspace(id);
  const pane = workspace.layouts[mode];
  if (pane.kind !== "pane") throw new Error("Expected a single pane");
  return {
    ...workspace,
    activeMode: mode,
    layouts: {
      ...workspace.layouts,
      [mode]: {
        ...pane,
        surface: decodeWorkspaceTab({
          id: pane.surface.id,
          title: mode,
          mode,
          threadId,
          kind: mode === "code" ? "code-overview" : "work-thread",
        }),
      },
    },
    contextByMode: {
      ...workspace.contextByMode,
      [mode]: contextKeyForProject(mode, LOCAL_HOST_ID, projectId, canonicalRoot),
    },
  };
}

export function documentTask(
  mode: "work" | "code",
  canonicalRoot = root,
  worktree?: "existing-worktree" | "managed-worktree",
) {
  const revisionId = randomUUID();
  const owner = project(mode, revisionId, canonicalRoot);
  const common = {
    ...metadata,
    id: randomUUID(),
    providerInstanceId: randomUUID(),
    modelId: "model",
    title: "Open",
    projectId: owner.id,
    bindingRevisionId: revisionId,
  };
  const work = decodeThreadWithFolderGrant(common);
  const code = decodeThreadWithCheckout({
    ...common,
    ...plainFolderCheckoutIdentity({
      projectId: owner.id,
      bindingRevisionId: revisionId,
      canonicalRoot,
    }),
    ...(worktree && { checkoutId: randomUUID() }),
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "main",
      remoteName: "origin",
      proposedBaseRepository: "org/repo",
      proposedBaseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    },
  });
  const checkout = decodeCodeCheckoutIdentity({
    id: code.checkoutId,
    repositoryId: code.repositoryId,
    kind: worktree ?? "plain-folder",
    head: worktree ? { kind: "branch", name: "feature", oid: "a".repeat(40) } : { kind: "none" },
    ...(worktree === "managed-worktree" && { ownershipReceiptId: randomUUID() }),
    availability: "available",
    observedAt: now,
  });
  const context: CloudDocumentContext =
    mode === "work"
      ? { mode, threadId: work.id, projectId: owner.id }
      : { mode, threadId: code.id, projectId: owner.id, checkoutId: code.checkoutId };
  return { work, code, checkout, context, owner };
}
