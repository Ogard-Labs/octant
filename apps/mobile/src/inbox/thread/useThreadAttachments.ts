import { useCallback, useEffect, useReducer, useRef } from "react";
import type {
  MobileAttachmentMode,
  MobileAttachmentOffer,
  MobileAttachmentSource,
  MobileRemoteTransport,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../../copy";
import { readUriBytes } from "./imageBytes";
import {
  pendingAttachmentsReducer,
  releasedPreviews,
  type PendingAttachment,
} from "./pendingAttachments";
import {
  discardPickedCopy,
  pasteClipboardImage,
  pickAttachment,
  type PickedAttachment,
} from "./pickAttachment";
import { runMutation } from "./runMutation";
import type { ThreadHookInput, ThreadUi } from "./threadTypes";
import {
  TURN_ATTACHMENT_LIMITS,
  uploadStagedThreadAttachment,
  uploadStagedThreadAttachments,
  type StagedBatchUploadResult,
  type StagedThreadAttachmentUpload,
} from "./uploadThreadAttachment";

export {
  uploadStagedThreadAttachment,
  uploadStagedThreadAttachments,
  type StagedBatchUploadResult,
  type StagedThreadAttachmentUpload,
};

/**
 * The attachments a phone has staged for a thread's next turn. Each one is
 * uploaded through the thread's own attachment route the moment it is picked,
 * so the host holds it under that thread's authority; the send carries only
 * the ids. They leave the composer when a send succeeds or the thread changes,
 * and a picked picture's copy on the phone goes with them.
 */
export function useThreadAttachments(
  mode: MobileAttachmentMode,
  input: Pick<ThreadHookInput, "transport" | "target" | "guard" | "ui" | "gate">,
) {
  const { transport, target, guard, ui, gate } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === mode;
  const [pending, dispatch] = useReducer(pendingAttachmentsReducer, []);
  const drawn = useRef<ReadonlyArray<PendingAttachment>>([]);
  const left = useRef(false);

  useEffect(() => {
    for (const uri of releasedPreviews(drawn.current, pending)) discardPickedCopy(uri);
    drawn.current = pending;
  }, [pending]);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      for (const uri of releasedPreviews(drawn.current, [])) discardPickedCopy(uri);
      drawn.current = [];
    };
  }, []);

  useEffect(() => {
    dispatch({ type: "thread-changed" });
  }, [identity]);

  const attach = async (source: MobileAttachmentSource, offer: MobileAttachmentOffer) => {
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    if (!offer.sources.includes(source)) return;
    if (!gate.allowProductMutations) {
      ui.setError(gate.message);
      return;
    }
    if (pending.length >= TURN_ATTACHMENT_LIMITS[mode]) {
      ui.setError(MOBILE_COPY.attachLimit(TURN_ATTACHMENT_LIMITS[mode]));
      return;
    }
    const picking = await guard.guarded(identity, () => pickAttachment(source, offer.mediaTypes));
    if (picking.status === "stale") return;
    if (picking.status === "failed") {
      ui.setError(MOBILE_COPY.attachFailed);
      return;
    }
    const picked = picking.value;
    if (picked.status === "denied") {
      ui.setError(
        picked.source === "camera"
          ? MOBILE_COPY.attachCameraDenied
          : MOBILE_COPY.attachLibraryDenied,
      );
      return;
    }
    if (picked.status === "unsupported") {
      ui.setError(MOBILE_COPY.attachUnsupported);
      return;
    }
    if (picked.status !== "picked") return;
    const isPicture = picked.mediaType.startsWith("image/");
    let keepsCopy = false;
    await runMutation({
      guard,
      identity,
      gate,
      ui: uploadUi(ui),
      failure: MOBILE_COPY.attachFailed,
      run: () => uploadPicked(mode, transport, threadId, picked),
      onDone: (uploaded) => {
        if (uploaded === undefined) {
          ui.setError(MOBILE_COPY.attachFailed);
          return;
        }
        keepsCopy = isPicture && !left.current;
        dispatch({
          type: "uploaded",
          attachment: {
            ...uploaded,
            mediaType: picked.mediaType,
            ...(keepsCopy ? { previewUri: picked.uri } : {}),
          },
        });
      },
    });
    if (!keepsCopy) discardPickedCopy(picked.uri);
  };

  /** Receives attachments already uploaded for this thread (e.g. from the OS share sheet). */
  const receiveStaged = useCallback((attachments: ReadonlyArray<PendingAttachment>) => {
    dispatch({ type: "staged", attachments });
  }, []);

  /** Uploads validated staged items for this thread and places them in the composer. */
  const attachStaged = async (
    items: ReadonlyArray<StagedThreadAttachmentUpload>,
  ): Promise<boolean> => {
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return false;
    }
    if (!gate.allowProductMutations) {
      ui.setError(gate.message);
      return false;
    }
    const result = await uploadStagedThreadAttachments({
      mode,
      transport,
      threadId,
      items,
      existingCount: pending.length,
    });
    if (!guard.isSelected(identity)) return false;
    if (result.status === "failed") {
      ui.setError(result.message);
      return false;
    }
    dispatch({ type: "staged", attachments: result.uploaded });
    return true;
  };

  /** Pastes an image from the system clipboard on explicit user tap. */
  const pasteImage = async (offer: MobileAttachmentOffer) => {
    if (!enabled || transport === undefined || identity === undefined || threadId === undefined) {
      return;
    }
    if (!offer.sources.includes("library")) return;
    if (!gate.allowProductMutations) {
      ui.setError(gate.message);
      return;
    }
    if (pending.length >= TURN_ATTACHMENT_LIMITS[mode]) {
      ui.setError(MOBILE_COPY.attachLimit(TURN_ATTACHMENT_LIMITS[mode]));
      return;
    }
    const pasted = await guard.guarded(identity, () => pasteClipboardImage());
    if (pasted.status === "stale") return;
    if (pasted.status === "failed" || pasted.value.status === "empty") {
      ui.setError(MOBILE_COPY.attachClipboardEmpty);
      return;
    }
    const image = pasted.value;
    await runMutation({
      guard,
      identity,
      gate,
      ui: uploadUi(ui),
      failure: MOBILE_COPY.attachFailed,
      run: () =>
        uploadStagedThreadAttachment(mode, transport, threadId, {
          displayName: image.displayName,
          mediaType: image.mediaType,
          bytes: image.bytes,
        }),
      onDone: (uploaded) => {
        dispatch({
          type: "uploaded",
          attachment: { ...uploaded, mediaType: image.mediaType },
        });
      },
    });
  };

  const remove = useCallback((id: string) => {
    dispatch({ type: "remove", id });
  }, []);

  return {
    pending,
    attach,
    pasteImage,
    attachStaged,
    receiveStaged,
    remove,
    sent: () => dispatch({ type: "sent" }),
  };
}

/** An upload says so on its own chip: nothing the person wrote is being sent. */
function uploadUi(ui: ThreadUi): ThreadUi {
  return { ...ui, setBusy: (uploading) => ui.setUploading?.(uploading) };
}

async function uploadPicked(
  mode: MobileAttachmentMode,
  transport: MobileRemoteTransport,
  threadId: string,
  picked: Extract<PickedAttachment, { readonly status: "picked" }>,
): Promise<PendingAttachment | undefined> {
  const read = await readUriBytes(picked.uri);
  if (read.status === "unreadable") return undefined;
  return uploadStagedThreadAttachment(mode, transport, threadId, {
    displayName: picked.fileName ?? "",
    mediaType: picked.mediaType,
    bytes: read.bytes,
  });
}
