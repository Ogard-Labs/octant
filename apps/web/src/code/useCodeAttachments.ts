import {
  CODE_ATTACHMENT_MEDIA_TYPES,
  MAX_CODE_ATTACHMENT_BYTES,
  MAX_CODE_TURN_ATTACHMENTS,
  decodeCodeAttachmentId,
  type CodeAttachmentId,
  type CodeAttachmentReference,
  type CodeThreadId,
} from "@octant/contracts";
import type { CodeClient } from "@octant/client-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../composer/attachmentImageFit";
import { attachmentMediaType, isImageAttachment } from "../composer/attachmentMediaType";
import { prepareComposerStashFiles } from "../composer/prepareComposerStashFiles";
import type { PreparedComposerStash } from "../composer/useComposerStash";

export interface StagedCodeAttachment {
  readonly file: File;
  /** Exactly what the host answered with, so the turn sends what it accepted. */
  readonly reference: CodeAttachmentReference;
  /**
   * A local object URL for an image's thumbnail, revoked when the chip goes
   * away; empty for any other file, whose chip shows its name alone.
   */
  readonly previewUrl: string;
}

interface DetachedCodeAttachment {
  readonly attachment: StagedCodeAttachment;
  readonly client: Pick<CodeClient, "discardAttachment">;
  readonly inFlight: boolean;
  readonly threadId: CodeThreadId | undefined;
}

export interface CodeAttachments {
  readonly claimForQueue: () => ReadonlyArray<StagedCodeAttachment>;
  readonly releaseQueueClaim: (entries: ReadonlyArray<StagedCodeAttachment>) => void;
  readonly acceptQueueClaim: (entries: ReadonlyArray<StagedCodeAttachment>) => void;
  readonly staged: ReadonlyArray<StagedCodeAttachment>;
  readonly message: string | undefined;
  /** Whether an upload is still in flight. Sending waits for it. */
  readonly busy: boolean;
  /** Answers the reason nothing was attached, or undefined when an image was. */
  readonly attach: (files: ReadonlyArray<File>) => Promise<string | undefined>;
  readonly prepareDraftFiles: (files: ReadonlyArray<File>) => Promise<PreparedComposerStash>;
  /** Refuse an attachment the composer itself knows this turn cannot carry; undefined puts the reason away. */
  readonly refuse: (message: string | undefined) => void;
  readonly remove: (attachmentId: CodeAttachmentId) => void;
  /** Detach the current images for a message that is waiting to start. */
  readonly detachForSend: () => ReadonlyArray<StagedCodeAttachment>;
  /** Put detached images back after the host refuses their message. */
  readonly restoreDetached: (attachments: ReadonlyArray<StagedCodeAttachment>) => void;
  /** Keep detached images out of the composer after the host accepts them. */
  readonly commitDetached: (attachments: ReadonlyArray<StagedCodeAttachment>) => void;
  /** Mark detached images as owned by an in-flight host request. */
  readonly markDetachedInFlight: (attachments: ReadonlyArray<StagedCodeAttachment>) => void;
  /** Discard detached host attachments when a refused message is superseded. */
  readonly discardDetached: (attachments: ReadonlyArray<StagedCodeAttachment>) => void;
  /** The references a send would carry right now, without clearing the chips. */
  readonly peekForSend: () => ReadonlyArray<CodeAttachmentReference>;
  /**
   * Whether this composer is still holding, or still uploading, images that
   * would be lost if the thread were left now.
   */
  readonly peekAbandoned: () => boolean;
  /** Hand this turn's images over and clear the chips. */
  readonly takeForSend: () => ReadonlyArray<CodeAttachmentReference>;
}

const IMAGES = new Set<string>(CODE_ATTACHMENT_MEDIA_TYPES);

export { attachmentMediaType, isImageAttachment };

/**
 * The images a Code composer is holding for its next turn.
 *
 * Each pasted or dropped picture is uploaded to the host immediately, so by
 * the time the user presses send the turn names ids the host already accepted
 * rather than bytes it still has to be talked into taking. A chip the user
 * removes is discarded on the host too — the composer never leaves an image
 * behind that the user believes they took back.
 */
export function useCodeAttachments(input: {
  readonly client: Pick<CodeClient, "putAttachment" | "discardAttachment">;
  readonly threadId: CodeThreadId | undefined;
}): CodeAttachments {
  const { client, threadId } = input;
  const [staged, setStaged] = useState<ReadonlyArray<StagedCodeAttachment>>([]);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const previews = useRef(new Set<string>());
  // Uploads land one after another, so the list has to be readable between
  // awaits — not only at the next render.
  const current = useRef<ReadonlyArray<StagedCodeAttachment>>([]);
  const detached = useRef<ReadonlyArray<DetachedCodeAttachment>>([]);
  const inFlight = useRef(0);
  // A place and the scaled size of each file still on its way, by attempt. A
  // paste or drop can start while another is uploading, and each must count
  // the other's file before either reaches the list.
  const reserved = useRef(new Map<symbol, number>());
  const queueClaims = useRef(new Set<string>());
  const mounted = useRef(true);
  const activeThread = useRef(threadId);
  activeThread.current = threadId;

  const apply = useCallback(
    (next: (list: ReadonlyArray<StagedCodeAttachment>) => ReadonlyArray<StagedCodeAttachment>) => {
      current.current = next(current.current);
      setStaged(current.current);
    },
    [],
  );

  const forget = useCallback((previewUrl: string) => {
    if (!previews.current.delete(previewUrl)) return;
    URL.revokeObjectURL(previewUrl);
  }, []);

  // Switching threads leaves the previous thread's chips behind: an image is
  // staged against the thread it was pasted into, not against the composer.
  useEffect(() => {
    apply((list) => {
      for (const attachment of list) forget(attachment.previewUrl);
      return [];
    });
    setMessage(undefined);
  }, [apply, forget, threadId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const previewUrl of previews.current) URL.revokeObjectURL(previewUrl);
      previews.current.clear();
      const inFlight = detached.current.filter((entry) => entry.inFlight);
      for (const entry of detached.current) {
        // An accepted host request may still be using these ids after the
        // surface unmounts; its completion owns the eventual commit/discard.
        if (entry.inFlight) continue;
        if (entry.threadId === undefined) continue;
        void entry.client
          .discardAttachment(entry.threadId, entry.attachment.reference.attachmentId)
          .catch(() => undefined);
      }
      detached.current = inFlight;
    };
  }, []);

  const stageFile = useCallback(
    async (file: File, owner: CodeThreadId): Promise<StagedCodeAttachment> => {
      const mediaType = attachmentMediaType(file);
      const image = IMAGES.has(mediaType);
      const attachmentId = decodeCodeAttachmentId(globalThis.crypto.randomUUID());
      const displayName =
        file.name.trim() === "" ? (image ? "Pasted image" : "Pasted file") : file.name;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const reference = await client.putAttachment({
        threadId: owner,
        attachmentId,
        displayName,
        mediaType,
        bytes,
      });
      const previewUrl = image ? URL.createObjectURL(file) : "";
      if (image) previews.current.add(previewUrl);
      return { file, reference, previewUrl };
    },
    [client],
  );

  const attach = useCallback(
    async (files: ReadonlyArray<File>): Promise<string | undefined> => {
      if (threadId === undefined || files.length === 0) return "Attachments are unavailable.";
      let attached = false;
      let refusal: string | undefined;
      setBusy(true);
      inFlight.current += 1;
      try {
        for (const chosen of files) {
          if (chosen.size === 0) {
            refusal = `${chosen.name || "The file"} is empty.`;
            setMessage(refusal);
            continue;
          }
          if (current.current.length + reserved.current.size >= MAX_CODE_TURN_ATTACHMENTS) {
            refusal = attachmentCountRefusal(MAX_CODE_TURN_ATTACHMENTS);
            setMessage(refusal);
            break;
          }
          const slot = Symbol(chosen.name);
          reserved.current.set(slot, 0);
          try {
            // A large picture is scaled down first, so the limits below are on
            // what is sent, not on what the screen happened to capture.
            const file = await fitAttachmentImage(chosen);
            if (!mounted.current || String(activeThread.current ?? "") !== String(threadId)) {
              break;
            }
            if (file.size > MAX_CODE_ATTACHMENT_BYTES) {
              refusal = `${file.name || "The file"} is too large to attach.`;
              setMessage(refusal);
              continue;
            }
            const held =
              current.current.reduce((bytes, entry) => bytes + entry.file.size, 0) +
              [...reserved.current.values()].reduce((bytes, size) => bytes + size, 0);
            const past = attachmentTotalRefusal(held, file);
            if (past !== undefined) {
              refusal = past;
              setMessage(refusal);
              continue;
            }
            reserved.current.set(slot, file.size);
            const entry = await stageFile(file, threadId);
            if (!mounted.current || String(activeThread.current ?? "") !== String(threadId)) {
              forget(entry.previewUrl);
              void client
                .discardAttachment(threadId, entry.reference.attachmentId)
                .catch(() => undefined);
              break;
            }
            apply((list) => [...list, entry]);
            attached = true;
            setMessage(undefined);
          } finally {
            // The file is in the list by now, or was never added.
            reserved.current.delete(slot);
          }
        }
      } catch {
        if (mounted.current && String(activeThread.current ?? "") === String(threadId)) {
          refusal = "The file could not be attached.";
          setMessage(refusal);
        }
      } finally {
        inFlight.current = Math.max(0, inFlight.current - 1);
        if (mounted.current) setBusy(inFlight.current > 0);
      }
      return attached ? undefined : refusal;
    },
    [apply, client, forget, stageFile, threadId],
  );

  const remove = useCallback(
    (attachmentId: CodeAttachmentId) => {
      if (queueClaims.current.has(String(attachmentId))) return;
      apply((list) => {
        const removed = list.find((entry) => entry.reference.attachmentId === attachmentId);
        if (removed !== undefined) forget(removed.previewUrl);
        return list.filter((entry) => entry.reference.attachmentId !== attachmentId);
      });
      if (threadId === undefined) return;
      void client.discardAttachment(threadId, attachmentId).catch(() => {
        // The chip is gone either way; a host that kept the bytes drops them
        // when the thread is next recovered.
      });
    },
    [apply, client, forget, threadId],
  );

  function releaseDetached(attachments: ReadonlyArray<StagedCodeAttachment>): void {
    const ids = new Set(attachments.map((entry) => String(entry.reference.attachmentId)));
    detached.current = detached.current.filter(
      (entry) => !ids.has(String(entry.attachment.reference.attachmentId)),
    );
  }

  const detachForSend = useCallback((): ReadonlyArray<StagedCodeAttachment> => {
    const entries = current.current;
    current.current = [];
    setStaged([]);
    setMessage(undefined);
    detached.current = entries.map((attachment) => ({
      attachment,
      client,
      inFlight: false,
      threadId,
    }));
    return entries;
  }, [client, threadId]);

  const restoreDetached = useCallback(
    (attachments: ReadonlyArray<StagedCodeAttachment>): void => {
      if (attachments.length === 0) return;
      releaseDetached(attachments);
      apply((list) => {
        const existing = new Set(list.map((entry) => String(entry.reference.attachmentId)));
        return [
          ...attachments.filter((entry) => !existing.has(String(entry.reference.attachmentId))),
          ...list,
        ];
      });
    },
    [apply],
  );

  const commitDetached = useCallback(
    (attachments: ReadonlyArray<StagedCodeAttachment>): void => {
      releaseDetached(attachments);
      for (const attachment of attachments) forget(attachment.previewUrl);
    },
    [forget],
  );

  const markDetachedInFlight = useCallback((attachments: ReadonlyArray<StagedCodeAttachment>) => {
    const ids = new Set(attachments.map((entry) => String(entry.reference.attachmentId)));
    detached.current = detached.current.map((entry) =>
      ids.has(String(entry.attachment.reference.attachmentId))
        ? { ...entry, inFlight: true }
        : entry,
    );
  }, []);

  const discardDetached = useCallback(
    (attachments: ReadonlyArray<StagedCodeAttachment>): void => {
      const ids = new Set(attachments.map((entry) => String(entry.reference.attachmentId)));
      const owned = detached.current.filter((entry) =>
        ids.has(String(entry.attachment.reference.attachmentId)),
      );
      releaseDetached(attachments);
      for (const attachment of attachments) {
        forget(attachment.previewUrl);
        const owner = owned.find(
          (entry) =>
            String(entry.attachment.reference.attachmentId) ===
            String(attachment.reference.attachmentId),
        );
        if (owner?.threadId === undefined) continue;
        void owner.client
          .discardAttachment(owner.threadId, attachment.reference.attachmentId)
          .catch(() => {
            // A refused message that was superseded must not keep its bytes in the
            // composer; a later host recovery can clean up a failed discard.
          });
      }
    },
    [client, forget, threadId],
  );

  const peekForSend = useCallback(
    (): ReadonlyArray<CodeAttachmentReference> => current.current.map((entry) => entry.reference),
    [],
  );

  const peekAbandoned = useCallback(
    (): boolean => current.current.length > 0 || inFlight.current > 0,
    [],
  );

  const takeForSend = useCallback((): ReadonlyArray<CodeAttachmentReference> => {
    const taken = current.current.map((entry) => entry.reference);
    apply((list) => {
      for (const attachment of list) forget(attachment.previewUrl);
      return [];
    });
    setMessage(undefined);
    return taken;
  }, [apply, forget]);

  return {
    claimForQueue: () => {
      const entries = current.current;
      for (const entry of entries) queueClaims.current.add(String(entry.reference.attachmentId));
      return entries;
    },
    releaseQueueClaim: (entries) => {
      for (const entry of entries) {
        if (!queueClaims.current.delete(String(entry.reference.attachmentId))) continue;
        if (
          threadId === undefined ||
          (mounted.current && String(activeThread.current) === String(threadId))
        )
          continue;
        void client
          .discardAttachment(threadId, entry.reference.attachmentId)
          .catch(() => undefined);
      }
    },
    acceptQueueClaim: (entries) => {
      const ids = new Set(entries.map((entry) => String(entry.reference.attachmentId)));
      for (const entry of entries) {
        queueClaims.current.delete(String(entry.reference.attachmentId));
        forget(entry.previewUrl);
      }
      apply((list) => list.filter((entry) => !ids.has(String(entry.reference.attachmentId))));
    },
    staged,
    message,
    busy,
    attach,
    prepareDraftFiles: async (files) => {
      if (threadId === undefined) {
        return files.length === 0
          ? { kind: "ready", apply: () => {} }
          : { kind: "refused", reason: "Attachments are unavailable in this thread." };
      }
      if (inFlight.current > 0 || queueClaims.current.size > 0) {
        return { kind: "refused", reason: "Wait for the current attachment action to finish." };
      }
      return prepareComposerStashFiles({
        current: current.current,
        files,
        stage: async (file) => ({ kind: "staged", entry: await stageFile(file, threadId) }),
        discard: (entry) => {
          forget(entry.previewUrl);
          void client
            .discardAttachment(threadId, entry.reference.attachmentId)
            .catch(() => undefined);
        },
        apply: (entries) => apply(() => entries),
      });
    },
    refuse: setMessage,
    remove,
    detachForSend,
    restoreDetached,
    commitDetached,
    markDetachedInFlight,
    discardDetached,
    peekForSend,
    peekAbandoned,
    takeForSend,
  };
}
