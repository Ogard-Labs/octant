import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderTurnAuthority, FolderTurnState } from "@octant/contracts/folder-turns";

/**
 * Whether a folder turn has ended. One stopped at a usage limit has: it stays
 * `waiting`, so that Resume at reset still finds it, but nothing of it runs and
 * it asks the person nothing. Such a stop keeps that status for good, also once
 * later turns have followed it.
 */
export function folderTurnEnded(turn: {
  readonly status: FolderTurnState["status"];
  readonly failure?: { readonly usageLimit?: unknown } | undefined;
}): boolean {
  if (turn.status === "waiting") return turn.failure?.usageLimit !== undefined;
  return turn.status !== "accepted" && turn.status !== "running";
}

/**
 * The turns a Stop on the thread ends, of all its turns with the oldest first:
 * those under way, and the latest when it waits. An earlier wait holds nothing
 * any more, so it keeps how it ended.
 */
export function folderTurnsToStop<Turn extends { readonly status: FolderTurnState["status"] }>(
  turns: ReadonlyArray<Turn>,
): ReadonlyArray<Turn> {
  return turns.filter(
    (turn, index) =>
      turn.status === "accepted" ||
      turn.status === "running" ||
      (turn.status === "waiting" && index === turns.length - 1),
  );
}

export type FolderTurnAuthorityDecision =
  | { readonly kind: "allow" }
  | {
      readonly kind: "deny";
      readonly category: "invalid" | "unauthorized" | "stale" | "unsupported";
      readonly message: string;
    };

/**
 * Pure authority check for a Project-backed Work provider turn. The server
 * re-validates these facts before journaling acceptance or launching a
 * provider. Shell, Git, worktree, PR, and Code authority are never granted
 * here — those fields cannot appear on `FolderTurnAuthority`.
 */
export function decideFolderTurnAuthority(input: {
  readonly authority: FolderTurnAuthority;
  readonly expectedHostId: string;
  readonly project:
    | {
        readonly type: string;
        readonly lifecycle: string;
        readonly bindingHistory: ReadonlyArray<{ readonly revisionId: string }>;
        readonly binding: { readonly canonicalRoot: string };
      }
    | undefined;
  readonly thread:
    | {
        readonly projectId: string;
        readonly lifecycle: string;
        readonly providerInstanceId: string;
        readonly modelId: string;
        readonly bindingRevisionId: string | undefined;
        readonly workingDirectory: string | undefined;
        readonly workingFolderId?: string;
      }
    | undefined;
}): FolderTurnAuthorityDecision {
  if (input.authority.hostId !== input.expectedHostId) {
    return {
      kind: "deny",
      category: "unauthorized",
      message: "This computer cannot start this turn.",
    };
  }
  if (input.authority.confinementPosture !== "project-root-confined") {
    return {
      kind: "deny",
      category: "unsupported",
      message: "This turn requires confinement to the Project folder.",
    };
  }
  if (input.project === undefined || input.project.type !== THREAD_ROUTE.folder) {
    return {
      kind: "deny",
      category: "unauthorized",
      message: "The Project is unavailable for this turn.",
    };
  }
  if (input.project.lifecycle !== "active") {
    return {
      kind: "deny",
      category: "unauthorized",
      message: "The Project is not active.",
    };
  }
  if (input.project.binding.canonicalRoot.trim() === "") {
    return {
      kind: "deny",
      category: "invalid",
      message: "The Project folder is unavailable.",
    };
  }
  const latestBinding = input.project.bindingHistory.at(-1);
  if (
    latestBinding === undefined ||
    String(latestBinding.revisionId) !== String(input.authority.bindingRevisionId)
  ) {
    return {
      kind: "deny",
      category: "stale",
      message: "The Project folder changed. Reload and try again.",
    };
  }
  if (input.thread === undefined || input.thread.lifecycle !== "active") {
    return {
      kind: "deny",
      category: "invalid",
      message: "Thread was not found.",
    };
  }
  if (String(input.thread.projectId) !== String(input.authority.projectId)) {
    return {
      kind: "deny",
      category: "unauthorized",
      message: "This turn belongs to a different Project than the thread.",
    };
  }
  if (
    input.thread.bindingRevisionId !== undefined &&
    String(input.thread.bindingRevisionId) !== String(input.authority.bindingRevisionId)
  ) {
    return {
      kind: "deny",
      category: "stale",
      message: "The thread’s folder changed. Reload and try again.",
    };
  }
  if (input.thread.workingFolderId !== input.authority.workingFolderId) {
    return {
      kind: "deny",
      category: "stale",
      message: "The working folder changed. Reload and try again.",
    };
  }
  if (
    input.thread.workingDirectory !== undefined &&
    String(input.thread.workingDirectory) !== String(input.authority.workingDirectory)
  ) {
    return {
      kind: "deny",
      category: "stale",
      message: "The working directory changed. Reload and try again.",
    };
  }
  if (
    String(input.thread.providerInstanceId) !== String(input.authority.providerInstanceId) ||
    String(input.thread.modelId) !== String(input.authority.modelId)
  ) {
    return {
      kind: "deny",
      category: "stale",
      message: "The provider or model changed. Reload and try again.",
    };
  }
  return { kind: "allow" };
}
