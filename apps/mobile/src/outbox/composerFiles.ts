import type { PendingAttachment } from "../inbox/thread/pendingAttachments";
import type { WaitingMessage } from "./outbox";
import type { OutboxApi } from "./OutboxContext";
import type { FileToWait } from "./outboxStore";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";

/** The composer's files, as a message that waits takes them along. */
export function filesToWait(pending: ReadonlyArray<PendingAttachment>): ReadonlyArray<FileToWait> {
  return pending.map((file) => ({
    id: file.id,
    displayName: file.displayName,
    mediaType: file.mediaType ?? "application/octet-stream",
    ...(file.copy === undefined ? {} : { copy: file.copy }),
    ...(file.onPhone === undefined ? { onComputer: true } : {}),
  }));
}

/** A waiting message's files, back in the composer they were written in. */
export function filesFromWaiting(
  files: ReadonlyArray<FileToWait>,
): ReadonlyArray<PendingAttachment> {
  return files.map((file) => ({
    id: file.id,
    displayName: file.displayName,
    mediaType: file.mediaType,
    ...(file.copy === undefined ? {} : { copy: file.copy }),
    ...(file.copy?.uri !== undefined && file.mediaType.startsWith("image/")
      ? { previewUri: file.copy.uri }
      : {}),
    ...(file.onComputer === true ? {} : { onPhone: "waits" as const }),
  }));
}

/** Whether the message came back; one that has left meanwhile does not. */
export async function takeFilesBack(
  message: WaitingMessage,
  to: {
    readonly outbox: Pick<OutboxApi, "takeBack">;
    readonly receive: (files: ReadonlyArray<PendingAttachment>) => void;
    readonly words: (text: string) => void;
    readonly say: (text: string) => void;
  },
): Promise<void> {
  const taken = await to.outbox.takeBack(message);
  if (taken === undefined) return;
  to.words(taken.message.text);
  to.receive(filesFromWaiting(taken.files));
  if (taken.gone.length > 0) to.say(WAITING_FILES_COPY.notBack(taken.gone.join(", ")));
}
