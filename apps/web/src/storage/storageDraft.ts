import { useEffect, useReducer } from "react";
import type { StorageHost } from "./storageHost";
import type { StorageTarget } from "./StoragePicker";

interface Choice extends StorageTarget {
  readonly host: Pick<StorageHost, "request" | "changes">;
  readonly choiceId: string;
  readonly choiceExpiresAt: number;
  phase: "pending" | "binding" | "bound" | "cancelled";
}

// Only the actual File chosen in this window carries an unspent selection.
// Draft recovery, fork, move and attachment replay never recreate it from the name.
const choices = new WeakMap<File, Choice>();

export function stageStorageFile(file: File, choice: Omit<Choice, "phase">) {
  choices.set(file, { ...choice, phase: "pending" });
}
export function hasStorageOriginal(files: ReadonlyArray<File>) {
  return files.some((file) => choices.has(file));
}
// Wake the picker or chip at its own deadline. Sending checks the clock again
// because a sleeping or background window can delay the timer.
export function useStorageChoiceExpired(expiresAt: number | undefined) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(refresh, Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expiresAt !== undefined && expiresAt <= Date.now();
}
export function useStorageFileStatus(file: File) {
  const choice = choices.get(file);
  const expired = useStorageChoiceExpired(
    choice?.phase === "pending" ? choice.choiceExpiresAt : undefined,
  );
  return expired ? "expired" : choice?.phase;
}
export function cancelStorageFile(file: File) {
  const choice = choices.get(file);
  if (!choice || choice.phase !== "pending") return;
  choice.phase = "cancelled";
  void choice.host.request({ kind: "cancel-choice", choiceId: choice.choiceId });
}
export class StorageSelectionError extends Error {}
const expiredSelection = "The original selection expired. Remove the file and choose it again.";
type Recipient = {
  readonly modelId?: string | undefined;
  readonly providerInstanceId?: string | undefined;
};
export function storageDraftRefusal(
  files: ReadonlyArray<File>,
  target: StorageTarget,
  multiple = false,
) {
  for (const file of files) {
    const choice = choices.get(file);
    if (!choice) continue;
    if (choice.phase === "pending" && choice.choiceExpiresAt <= Date.now()) return expiredSelection;
    if (multiple) return "Choose one model to work on an original, or attach a copy.";
    if (
      choice.phase !== "pending" ||
      choice.threadId !== target.threadId ||
      choice.model !== target.model ||
      choice.provider !== target.provider ||
      choice.projectId !== target.projectId ||
      target.createsScratchProject ||
      target.remote
    ) {
      cancelStorageFile(file);
      return "The destination changed. Remove the pending original and choose it again.";
    }
  }
  return undefined;
}

type Attempt = { readonly choice: Choice; readonly attachmentId: string };

/** A link belongs to the exact attachment the turn accepted. On refusal only the
 * newly-issued link for that attachment may be retired, never another same-name file. */
async function retire(threadId: string, attempts: ReadonlyArray<Attempt>) {
  for (const { choice, attachmentId } of attempts) {
    choice.phase = "cancelled";
    const { host } = choice;
    const state = await host.request({ kind: "state", threadId });
    if (state.outcome === "state") {
      for (const link of state.links) {
        if (link.threadId === threadId && link.attachmentId === attachmentId)
          await host.request({ kind: "unlink", threadId, linkId: link.linkId });
      }
    }
    await host.request({ kind: "cancel-choice", choiceId: choice.choiceId });
    host.changes.dispatchEvent(new Event(threadId));
  }
}

export async function bindStorageFiles(
  files: ReadonlyArray<File | undefined>,
  threadId: string,
  ids: ReadonlyArray<string>,
  recipient?: Recipient,
) {
  const originals: Attempt[] = [];
  for (const [index, file] of files.entries()) {
    const choice = file && choices.get(file);
    if (!choice) continue;
    if (choice.phase === "pending" && choice.choiceExpiresAt <= Date.now())
      throw new StorageSelectionError(expiredSelection);
    const attachmentId = ids[index];
    if (
      !attachmentId ||
      choice.phase !== "pending" ||
      originals.some((item) => item.choice === choice) ||
      (choice.threadId !== undefined && threadId !== choice.threadId) ||
      (choice.model !== undefined && recipient?.modelId !== choice.model) ||
      (choice.provider !== undefined && recipient?.providerInstanceId !== choice.provider)
    ) {
      throw new StorageSelectionError(
        "The destination changed. Remove the pending original and select it again.",
      );
    }
    originals.push({ choice, attachmentId });
  }
  if (!originals.length) return;
  for (const { choice } of originals) choice.phase = "binding";
  for (const { choice, attachmentId } of originals) {
    const result = await choice.host.request({
      kind: "link",
      choiceId: choice.choiceId,
      threadId,
      attachmentId,
    });
    if (result.outcome !== "ok") {
      await retire(threadId, originals);
      throw new StorageSelectionError(
        "Could not link the original. Choose it again in this thread.",
      );
    }
    choice.phase = "bound";
    choice.host.changes.dispatchEvent(new Event(threadId));
  }
  return () => retire(threadId, originals);
}
export type CancelStorageLinks = Awaited<ReturnType<typeof bindStorageFiles>>;
