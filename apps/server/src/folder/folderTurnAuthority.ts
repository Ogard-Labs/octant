import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadWithFolderGrant } from "@octant/contracts";

/**
 * The authority the host names when it starts a folder turn for a thread as it
 * stands: its Project binding, the working folder and directory it has now, and
 * its provider and model. Admission compares every one of them with the thread,
 * so a host turn that left the working folder out was refused as a changed
 * folder for as long as it was retried.
 */
export function folderTurnAuthorityFor(
  thread: Pick<
    ThreadWithFolderGrant,
    | "projectId"
    | "bindingRevisionId"
    | "workingDirectory"
    | "workingFolderId"
    | "providerInstanceId"
    | "modelId"
  >,
) {
  return {
    hostId: LOCAL_HOST_ID,
    projectId: thread.projectId,
    bindingRevisionId: thread.bindingRevisionId,
    workingDirectory: thread.workingDirectory ?? ".",
    ...(thread.workingFolderId === undefined ? {} : { workingFolderId: thread.workingFolderId }),
    confinementPosture: "project-root-confined" as const,
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
  };
}

/**
 * How long a refused host turn waits. Admission answers `stale` both for a
 * thread that is busy, which ends by itself, and for one whose folder, provider
 * or session does not fit the turn, which no retry changes. Only the first may
 * be called mid-turn: the second keeps the refusal's own words, so what stands
 * in the way can be shown.
 */
export function staleFolderTurnDeferral(input: {
  readonly refusal: string;
  readonly offeredTo: Pick<ThreadWithFolderGrant, "version">;
  readonly now: Pick<ThreadWithFolderGrant, "version"> | undefined;
  readonly busy: boolean;
}): { readonly kind: "deferred"; readonly detail: string; readonly parentRunning?: true } {
  // A thread that changed while the turn was offered is read again next time.
  return input.busy || input.now?.version !== input.offeredTo.version
    ? { kind: "deferred", detail: "The parent thread is mid-turn.", parentRunning: true }
    : { kind: "deferred", detail: input.refusal };
}
