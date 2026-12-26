import type { MobileModelOption } from "@octant/client-runtime";
import type { FileToKeep } from "../../outbox/sealedFiles";

export interface PendingAttachment {
  readonly id: string;
  readonly displayName: string;
  /** Absent for a file handed over without one, which shows a plain file mark. */
  readonly mediaType?: string;
  /** The phone's own copy of a picked picture, kept only while it waits here. */
  readonly previewUri?: string;
  /** What it can be uploaded or sealed from, kept only while it waits here. */
  readonly copy?: FileToKeep;
  /**
   * Picked while the computer could not be reached, so it is not there yet:
   * it goes up when the computer is back. Refused, it waits to be removed.
   */
  readonly onPhone?: "waits" | "refused";
}

export type PendingAttachmentEvent =
  | { readonly type: "uploaded"; readonly attachment: PendingAttachment }
  | { readonly type: "staged"; readonly attachments: ReadonlyArray<PendingAttachment> }
  /** The computer holds one that waited on the phone, or would not take it. */
  | { readonly type: "arrived"; readonly id: string }
  | { readonly type: "refused"; readonly id: string }
  | { readonly type: "remove"; readonly id: string }
  | { readonly type: "sent" }
  | { readonly type: "thread-changed" };

/**
 * Attachments leave the composer when removed by the person, when a send
 * succeeds, or when the thread changes. A thread reload or a model-list reload
 * is deliberately not an event: loading the model list used to clear a
 * just-picked attachment.
 */
export function pendingAttachmentsReducer(
  current: ReadonlyArray<PendingAttachment>,
  event: PendingAttachmentEvent,
): ReadonlyArray<PendingAttachment> {
  if (event.type === "uploaded") return [...current, event.attachment];
  if (event.type === "staged") {
    if (event.attachments.length === 0) return current;
    const seen = new Set(current.map((item) => item.id));
    const added = event.attachments.filter((item) => !seen.has(item.id));
    return added.length === 0 ? current : [...current, ...added];
  }
  if (event.type === "arrived" || event.type === "refused") {
    return current.map((item) => {
      if (item.id !== event.id || item.onPhone === undefined) return item;
      if (event.type === "refused") return { ...item, onPhone: "refused" };
      const { onPhone: _onPhone, ...rest } = item;
      return rest;
    });
  }
  if (event.type === "remove") {
    const next = current.filter((item) => item.id !== event.id);
    return next.length === current.length ? current : next;
  }
  return current.length === 0 ? current : [];
}

const copyOf = (item: PendingAttachment): string | undefined => item.copy?.uri ?? item.previewUri;

/** The copies on the phone that no longer belong to a waiting attachment. */
export function releasedCopies(
  before: ReadonlyArray<PendingAttachment>,
  after: ReadonlyArray<PendingAttachment>,
): ReadonlyArray<string> {
  const kept = new Set(after.map(copyOf));
  return before.flatMap((item) => {
    const uri = copyOf(item);
    return uri === undefined || kept.has(uri) ? [] : [uri];
  });
}

export function modelOptionForThread(
  options: ReadonlyArray<MobileModelOption>,
  thread: { readonly providerInstanceId: unknown; readonly modelId: unknown },
): MobileModelOption | undefined {
  return options.find(
    (option) =>
      option.providerInstanceId === String(thread.providerInstanceId) &&
      option.modelId === String(thread.modelId),
  );
}
