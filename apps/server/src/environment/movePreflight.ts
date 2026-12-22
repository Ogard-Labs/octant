import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import type { MovePreflightIssue, MoveRuleFile } from "@octant/contracts/thread-move-requests";
import { redactSecretsAndPrivateKeys } from "@octant/domain/secret-shaped-text-policy";
import { redactHostSecrets } from "../process/secretRedaction";

export const portableText = (text: string) =>
  !/(?:^|[\s"'(`])(?:\/(?:Users|home|private|var|root|tmp)\/|[a-z]:[\\/]|file:\/\/)/i.test(text) &&
  redactHostSecrets(text) === text &&
  redactSecretsAndPrivateKeys(text) === text;

export function shareableProjectName(name: string) {
  return (
    name.length <= 256 &&
    !name.includes("/") &&
    !name.includes("\\") &&
    redactHostSecrets(name) === name &&
    redactSecretsAndPrivateKeys(name) === name
  );
}

// Space may change after any check. Reserve room for journal metadata and
// the transaction log, and still require the existing durable receipts.
export function journalEstimate(bytes: number) {
  return 1024 * 1024 + 3 * bytes;
}

export async function moveSpaceAvailable(directory: string, required: number, mayCreate = false) {
  let cursor = directory;
  for (;;) {
    try {
      const volume = await statfs(cursor);
      return volume.bavail * volume.bsize >= required;
    } catch (error) {
      if (
        !mayCreate ||
        !(error instanceof Error && "code" in error && error.code === "ENOENT") ||
        dirname(cursor) === cursor
      )
        return false;
      cursor = dirname(cursor);
    }
  }
}

export function movePreflightMessage(
  reason: MovePreflightIssue,
  destination = false,
  upstream?: { readonly ahead: boolean; readonly behind: boolean },
  rule?: MoveRuleFile,
) {
  const where = destination ? "On the destination, " : "On this computer, ";
  switch (reason) {
    case "size":
      return "This move exceeds the 64 MiB limit for conversation and files together. Your changes stay here. Continue remotely or bring both checkouts to the same commit before retrying.";
    case "storage":
      return (
        where + "check available disk space for Octant and the new conversation, then try again."
      );
    case "location":
      return (
        where +
        "check that the configured worktree folder is available and has enough space for another checkout."
      );
    case "origin":
      return where + "use a checkout with one matching HTTPS or SSH origin without credentials.";
    case "detached":
      return where + "choose a named branch. A detached HEAD cannot move.";
    case "dirty":
      return (
        where +
        (destination
          ? rule
            ? `commit or stash changes to ${rule} first. Other working files stay as they are.`
            : "commit or stash changes to .gitignore or .gitattributes first."
          : "only ordinary text edits and selected new text files can move. Review your working files and leave unsupported files here.")
      );
    case "nested":
      return (
        where + "use a clean checkout without nested repositories. Their working files cannot move."
      );
    case "submodule":
      return (
        where + "choose a repository without submodules. A move cannot recreate their checkouts."
      );
    case "lfs":
      return where + "use a checkout without Git LFS. A move cannot bring over its large files.";
    case "filter":
      return (
        where +
        "use a checkout without repository-defined file filters. Octant cannot check it without running them."
      );
    case "revision":
      return upstream?.ahead
        ? upstream.behind
          ? "The branch has diverged from its upstream. Reconcile the histories and use the same commit on both computers."
          : "The source has commits ahead of its upstream. Make that commit available on the destination before moving. Octant does not push commits."
        : "The computers are on different commits. Check for unpushed work or diverging branches and open the same commit on both. Octant does not fetch or push.";
    case "checkout":
      return (
        where +
        "check the worktree and finish any Git operation in progress. Use a complete checkout on a named branch."
      );
  }
}
