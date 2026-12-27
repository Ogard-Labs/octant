import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  holdMobileThreadAttachment,
  type MobileAttachmentMode,
  type MobileAttachmentOffer,
  type MobileAttachmentSource,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../../copy";
import { phoneFiles } from "../../outbox/phoneFiles";
import type { FileToKeep } from "../../outbox/sealedFiles";
import { WAITING_FILES_COPY } from "../../outbox/waitingFilesCopy";
import { defaultAttachmentName, readUriBytes } from "./imageBytes";
import {
  pendingAttachmentsReducer,
  releasedCopies,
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

const UPLOAD_AGAIN_MS = 5_000;
/** An older computer answers a repeat of a file it holds unclearly each time. */
const UNCLEAR_ANSWERS = 3;

/**
 * The attachments a phone has staged for a thread's next turn. Each one is
 * uploaded through the thread's own attachment route the moment it is picked,
 * so the host holds it under that thread's authority; the send carries only
 * the ids. While the computer cannot be reached a picked file stays on the
 * phone under the id it will have there, and goes up when the computer is
 * back or waits with its message. They leave the composer when a send succeeds
 * or the thread changes, and their copies on the phone go with them.
 */
export function useThreadAttachments(
  mode: MobileAttachmentMode,
  input: Pick<ThreadHookInput, "transport" | "target" | "guard" | "ui" | "gate" | "filesWait"> & {
    /** Nothing goes up until the thread itself is read. */
    readonly unread?: boolean;
  },
) {
  const { transport, target, guard, ui, gate, filesWait = false, unread = false } = input;
  const identity = target?.identity;
  const threadId = target?.threadId;
  const enabled = target?.mode === mode;
  const [pending, dispatch] = useReducer(pendingAttachmentsReducer, []);
  const drawn = useRef<ReadonlyArray<PendingAttachment>>([]);
  const left = useRef(false);
  // Being sealed for a message that waits, so their copies are still needed.
  const keeping = useRef(false);

  useEffect(() => {
    for (const uri of releasedCopies(drawn.current, pending)) discardPickedCopy(uri);
    drawn.current = pending;
  }, [pending]);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (keeping.current) return;
      for (const uri of releasedCopies(drawn.current, [])) discardPickedCopy(uri);
      drawn.current = [];
    };
  }, []);

  useEffect(() => {
    dispatch({ type: "thread-changed" });
  }, [identity]);

  // Goes up once the computer is back, under the id chosen when it was picked.
  const next = pending.find((item) => item.onPhone === "waits");
  const reached =
    enabled && !unread && !filesWait && transport !== undefined && gate.allowProductMutations;
  const [retry, setRetry] = useState(0);
  const unclear = useRef({ id: "", count: 0 });
  const uiNow = useRef(ui);
  uiNow.current = ui;
  useEffect(() => {
    if (!reached || transport === undefined || threadId === undefined || next === undefined) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = async () => {
      const read =
        next.copy === undefined
          ? ({ status: "unreadable" } as const)
          : next.copy.uri === undefined
            ? ({ status: "ok", bytes: next.copy.bytes } as const)
            : await readUriBytes(next.copy.uri).catch(() => ({ status: "unreadable" }) as const);
      if (!current) return;
      const mediaType = next.mediaType ?? "";
      const held =
        read.status === "unreadable"
          ? ({ status: "refused", message: MOBILE_COPY.attachFailed } as const)
          : await holdMobileThreadAttachment(mode, {
              transport,
              threadId,
              attachmentId: next.id,
              displayName: next.displayName,
              mediaType,
              bytes: read.bytes,
            });
      if (!current) return;
      if (held.status === "unclear")
        unclear.current = {
          id: next.id,
          count: unclear.current.id === next.id ? unclear.current.count + 1 : 1,
        };
      // The message names the file, so it settles an answer that stays unclear.
      const settled = held.status === "unclear" && unclear.current.count >= UNCLEAR_ANSWERS;
      if (held.status === "held" || settled) dispatch({ type: "arrived", id: next.id });
      else if (held.status === "refused") {
        dispatch({ type: "refused", id: next.id });
        uiNow.current.setError(WAITING_FILES_COPY.heldRefused(next.displayName, held.message));
      } else timer = setTimeout(() => setRetry((count) => count + 1), UPLOAD_AGAIN_MS);
    };
    void send();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [mode, next, reached, retry, threadId, transport]);

  /** Holds a file on the phone, or says before it waits why it could not. */
  const hold = (file: {
    readonly displayName: string;
    readonly mediaType: string;
    readonly copy: FileToKeep;
  }): boolean => {
    const id = globalThis.crypto.randomUUID();
    const displayName = file.displayName || defaultAttachmentName(file.mediaType, id);
    const refused = phoneFiles.refusal(
      { displayName, copy: file.copy },
      pending.flatMap((item) => (item.copy === undefined ? [] : [item.copy])),
    );
    if (refused !== undefined) {
      ui.setError(refused);
      return false;
    }
    ui.setError(undefined);
    dispatch({
      type: "uploaded",
      attachment: {
        id,
        displayName,
        mediaType: file.mediaType,
        copy: file.copy,
        onPhone: "waits",
        ...(file.mediaType.startsWith("image/") && file.copy.uri !== undefined
          ? { previewUri: file.copy.uri }
          : {}),
      },
    });
    return true;
  };

  const usable =
    enabled &&
    identity !== undefined &&
    threadId !== undefined &&
    (filesWait || (transport !== undefined && !unread));

  const attach = async (source: MobileAttachmentSource, offer: MobileAttachmentOffer) => {
    if (!usable || identity === undefined || threadId === undefined) return;
    if (!offer.sources.includes(source)) return;
    if (!filesWait && !gate.allowProductMutations) {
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
    if (filesWait || transport === undefined) {
      const { mediaType, uri } = picked;
      if (!hold({ displayName: picked.fileName ?? "", mediaType, copy: { uri } }))
        discardPickedCopy(uri);
      return;
    }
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
        keepsCopy = !left.current;
        dispatch({
          type: "uploaded",
          attachment: {
            ...uploaded,
            mediaType: picked.mediaType,
            ...(keepsCopy ? { copy: { uri: picked.uri } } : {}),
            ...(keepsCopy && isPicture ? { previewUri: picked.uri } : {}),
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
    if (!usable || identity === undefined || threadId === undefined) return;
    if (!offer.sources.includes("library")) return;
    if (!filesWait && !gate.allowProductMutations) {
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
    if (filesWait || transport === undefined) {
      hold({ ...image, copy: { bytes: image.bytes } });
      return;
    }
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
          attachment: { ...uploaded, mediaType: image.mediaType, copy: { bytes: image.bytes } },
        });
      },
    });
  };

  const remove = useCallback((id: string) => {
    dispatch({ type: "remove", id });
  }, []);

  /** Runs while the files are sealed for a message that waits, and answers it. */
  const whileKept = async (keep: () => Promise<boolean>): Promise<boolean> => {
    keeping.current = true;
    let kept = false;
    try {
      kept = await keep();
      return kept;
    } finally {
      keeping.current = false;
      if (left.current) {
        for (const uri of releasedCopies(drawn.current, [])) discardPickedCopy(uri);
        drawn.current = [];
      } else if (kept) dispatch({ type: "sent" });
    }
  };

  return {
    pending,
    whileKept,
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
