import type { MobileModelOption } from "@octant/client-runtime";

export interface PendingAttachment {
  readonly id: string;
  readonly displayName: string;
  /** Absent for a file handed over without one, which shows a plain file mark. */
  readonly mediaType?: string;
  /** The phone's own copy of a picked picture, kept only while it waits here. */
  readonly previewUri?: string;
}

export type PendingAttachmentEvent =
  | { readonly type: "uploaded"; readonly attachment: PendingAttachment }
  | { readonly type: "staged"; readonly attachments: ReadonlyArray<PendingAttachment> }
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
  if (event.type === "remove") {
    const next = current.filter((item) => item.id !== event.id);
    return next.length === current.length ? current : next;
  }
  return current.length === 0 ? current : [];
}

/** The picture copies that no longer belong to a waiting attachment. */
export function releasedPreviews(
  before: ReadonlyArray<PendingAttachment>,
  after: ReadonlyArray<PendingAttachment>,
): ReadonlyArray<string> {
  const kept = new Set(after.map((item) => item.previewUri));
  return before.flatMap((item) =>
    item.previewUri === undefined || kept.has(item.previewUri) ? [] : [item.previewUri],
  );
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
