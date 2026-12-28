import type { ThreadWithFolderGrant } from "@octant/contracts";

/**
 * Whether a shell started for a folder thread may keep running: the thread is
 * still there and active, has not been marked Done or reopened since, and
 * still decides the same folder, level and protections the shell was started
 * under, with the same provider (a provider task's terminal runs it).
 *
 * Comparing the whole record ended the person's Work Terminal on a rename, a
 * model switch, or a usage-resume opt-in, none of which changes what the
 * shell may reach.
 */
export function folderThreadStillHoldsShell(
  started: ThreadWithFolderGrant,
  now: ThreadWithFolderGrant | undefined,
): boolean {
  return (
    now !== undefined &&
    now.lifecycle === "active" &&
    JSON.stringify(shellHold(now)) === JSON.stringify(shellHold(started))
  );
}

function shellHold(thread: ThreadWithFolderGrant) {
  return {
    id: thread.id,
    projectId: thread.projectId,
    completionConfirmed: thread.completionConfirmed,
    providerInstanceId: thread.providerInstanceId,
    bindingRevisionId: thread.bindingRevisionId,
    workingFolderId: thread.workingFolderId,
    workingDirectory: thread.workingDirectory,
    access: thread.access,
    fullAccessSandbox: thread.fullAccessSandbox,
    fullAccessRunFlag: thread.fullAccessRunFlag,
    strict: thread.strict,
  };
}
