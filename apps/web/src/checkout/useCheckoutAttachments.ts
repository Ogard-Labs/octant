import {
  CHECKOUT_ATTACHMENT_MEDIA_TYPES,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  MAX_CHECKOUT_TURN_ATTACHMENTS,
  decodeCheckoutAttachmentId,
  type CheckoutAttachmentId,
  type CheckoutAttachmentReference,
  type ThreadId,
} from "@octant/contracts";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
} from "../composer/attachmentImageFit";
import { attachmentMediaType, isImageAttachment } from "../composer/attachmentMediaType";
import { prepareComposerStashFiles } from "../composer/prepareComposerStashFiles";
import type { PreparedComposerStash } from "../composer/useComposerStash";

export interface StagedCheckoutAttachment {
  readonly file: File;
  /** Exactly what the host answered with, so the turn sends what it accepted. */
  readonly reference: CheckoutAttachmentReference;
  /**
   * A local object URL for an image's thumbnail, revoked when the chip goes
   * away; empty for any other file, whose chip shows its name alone.
   */
  readonly previewUrl: string;
}

interface DetachedCheckoutAttachment {
  readonly attachment: StagedCheckoutAttachment;
  readonly client: Pick<CheckoutThreadClient, "discardAttachment">;
  readonly inFlight: boolean;
  readonly threadId: ThreadId | undefined;
}

interface ReservedUpload {
  readonly scope: string;
  readonly size: number;
}

interface QueueAttachmentClaim {
  readonly client: Pick<CheckoutThreadClient, "discardAttachment">;
  readonly scope: string;
  readonly threadId: ThreadId;
}

export interface CheckoutAttachments {
  readonly claimForQueue: () => ReadonlyArray<StagedCheckoutAttachment>;
  readonly releaseQueueClaim: (entries: ReadonlyArray<StagedCheckoutAttachment>) => void;
  readonly acceptQueueClaim: (entries: ReadonlyArray<StagedCheckoutAttachment>) => void;
  readonly staged: ReadonlyArray<StagedCheckoutAttachment>;
  readonly message: string | undefined;
  /** Whether an upload is still in flight. Sending waits for it. */
  readonly busy: boolean;
  /** Answers the reason nothing was attached, or undefined when an image was. */
  readonly attach: (files: ReadonlyArray<File>) => Promise<string | undefined>;
  readonly prepareDraftFiles: (files: ReadonlyArray<File>) => Promise<PreparedComposerStash>;
  /** Refuse an attachment the composer itself knows this turn cannot carry; undefined puts the reason away. */
  readonly refuse: (message: string | undefined) => void;
  readonly remove: (attachmentId: CheckoutAttachmentId) => void;
  /** Detach the current images for a message that is waiting to start. */
  readonly detachForSend: () => ReadonlyArray<StagedCheckoutAttachment>;
  /** Put detached images back after the host refuses their message. */
  readonly restoreDetached: (attachments: ReadonlyArray<StagedCheckoutAttachment>) => void;
  /** Keep detached images out of the composer after the host accepts them. */
  readonly commitDetached: (attachments: ReadonlyArray<StagedCheckoutAttachment>) => void;
  /** Mark detached images as owned by an in-flight host request. */
  readonly markDetachedInFlight: (attachments: ReadonlyArray<StagedCheckoutAttachment>) => void;
  /** Discard detached host attachments when a refused message is superseded. */
  readonly discardDetached: (attachments: ReadonlyArray<StagedCheckoutAttachment>) => void;
  /** The references a send would carry right now, without clearing the chips. */
  readonly peekForSend: () => ReadonlyArray<CheckoutAttachmentReference>;
  /**
   * Whether this composer is still holding, or still uploading, images that
   * would be lost if the thread were left now.
   */
  readonly peekAbandoned: () => boolean;
  /** Hand this turn's images over and clear the chips. */
  readonly takeForSend: () => ReadonlyArray<CheckoutAttachmentReference>;
}

const IMAGES = new Set<string>(CHECKOUT_ATTACHMENT_MEDIA_TYPES);

export { attachmentMediaType, isImageAttachment };

/**
 * The images a checkout composer is holding for its next turn.
 *
 * Each pasted or dropped picture is uploaded to the host immediately, so by
 * the time the user presses send the turn names ids the host already accepted
 * rather than bytes it still has to be talked into taking. A chip the user
 * removes is discarded on the host too — the composer never leaves an image
 * behind that the user believes they took back.
 */
export function useCheckoutAttachments(input: {
  readonly client: Pick<CheckoutThreadClient, "putAttachment" | "discardAttachment">;
  readonly hostId?: string | undefined;
  readonly threadId: ThreadId | undefined;
}): CheckoutAttachments {
  const { client, hostId, threadId } = input;
  const attachmentScope = threadId === undefined ? undefined : `${hostId ?? "local"}:${threadId}`;
  const [staged, setStaged] = useState<ReadonlyArray<StagedCheckoutAttachment>>([]);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const previews = useRef(new Set<string>());
  // Uploads land one after another, so the list has to be readable between
  // awaits — not only at the next render.
  const current = useRef<ReadonlyArray<StagedCheckoutAttachment>>([]);
  const detached = useRef<ReadonlyArray<DetachedCheckoutAttachment>>([]);
  const inFlightByScope = useRef(new Map<string, number>());
  // A place and the scaled size of each file still on its way, by attempt. A
  // paste or drop can start while another is uploading, and each must count
  // the other's file before either reaches the list.
  const reserved = useRef(new Map<symbol, ReservedUpload>());
  const queueClaims = useRef(new Map<string, QueueAttachmentClaim>());
  const mounted = useRef(true);
  const activeScope = useRef(attachmentScope);
  activeScope.current = attachmentScope;

  const isScopeBusy = useCallback((scope: string | undefined): boolean => {
    return scope !== undefined && (inFlightByScope.current.get(scope) ?? 0) > 0;
  }, []);

  const apply = useCallback(
    (
      next: (
        list: ReadonlyArray<StagedCheckoutAttachment>,
      ) => ReadonlyArray<StagedCheckoutAttachment>,
    ) => {
      current.current = next(current.current);
      setStaged(current.current);
    },
    [],
  );

  const forget = useCallback((previewUrl: string) => {
    if (!previews.current.delete(previewUrl)) return;
    URL.revokeObjectURL(previewUrl);
  }, []);

  // Switching threads or hosts leaves the previous thread's chips behind: an
  // image is staged against the host and thread it was pasted into, not
  // against the composer.
  useEffect(() => {
    apply((list) => {
      for (const attachment of list) forget(attachment.previewUrl);
      return [];
    });
    setMessage(undefined);
    setBusy(isScopeBusy(attachmentScope));
  }, [apply, attachmentScope, forget, isScopeBusy]);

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
    async (
      file: File,
      owner: ThreadId,
      ownerClient: Pick<CheckoutThreadClient, "putAttachment">,
    ): Promise<StagedCheckoutAttachment> => {
      const mediaType = attachmentMediaType(file);
      const image = IMAGES.has(mediaType);
      const attachmentId = decodeCheckoutAttachmentId(globalThis.crypto.randomUUID());
      const displayName =
        file.name.trim() === "" ? (image ? "Pasted image" : "Pasted file") : file.name;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const reference = await ownerClient.putAttachment({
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
    [],
  );

  const attach = useCallback(
    async (files: ReadonlyArray<File>): Promise<string | undefined> => {
      if (threadId === undefined || attachmentScope === undefined || files.length === 0) {
        return "Attachments are unavailable.";
      }
      const capturedScope = attachmentScope;
      const capturedThreadId = threadId;
      const capturedClient = client;
      let attached = false;
      let refusal: string | undefined;
      const nextInFlight = (inFlightByScope.current.get(capturedScope) ?? 0) + 1;
      inFlightByScope.current.set(capturedScope, nextInFlight);
      if (mounted.current && activeScope.current === capturedScope) setBusy(true);
      try {
        for (const chosen of files) {
          if (!mounted.current || activeScope.current !== capturedScope) break;
          if (chosen.size === 0) {
            refusal = `${chosen.name || "The file"} is empty.`;
            setMessage(refusal);
            continue;
          }
          let reservedCount = 0;
          for (const entry of reserved.current.values()) {
            if (entry.scope === capturedScope) reservedCount += 1;
          }
          if (current.current.length + reservedCount >= MAX_CHECKOUT_TURN_ATTACHMENTS) {
            refusal = attachmentCountRefusal(MAX_CHECKOUT_TURN_ATTACHMENTS);
            setMessage(refusal);
            break;
          }
          const slot = Symbol(chosen.name);
          reserved.current.set(slot, { scope: capturedScope, size: 0 });
          try {
            // A large picture is scaled down first, so the limits below are on
            // what is sent, not on what the screen happened to capture.
            const file = await fitAttachmentImage(chosen);
            if (!mounted.current || activeScope.current !== capturedScope) {
              break;
            }
            if (file.size > MAX_CHECKOUT_ATTACHMENT_BYTES) {
              refusal = `${file.name || "The file"} is too large to attach.`;
              setMessage(refusal);
              continue;
            }
            let reservedBytes = 0;
            for (const entry of reserved.current.values()) {
              if (entry.scope === capturedScope) reservedBytes += entry.size;
            }
            const held =
              current.current.reduce((bytes, entry) => bytes + entry.file.size, 0) + reservedBytes;
            const past = attachmentTotalRefusal(held, file);
            if (past !== undefined) {
              refusal = past;
              setMessage(refusal);
              continue;
            }
            reserved.current.set(slot, { scope: capturedScope, size: file.size });
            const entry = await stageFile(file, capturedThreadId, capturedClient);
            if (!mounted.current || activeScope.current !== capturedScope) {
              forget(entry.previewUrl);
              void capturedClient
                .discardAttachment(capturedThreadId, entry.reference.attachmentId)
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
        if (mounted.current && activeScope.current === capturedScope) {
          refusal = "The file could not be attached.";
          setMessage(refusal);
        }
      } finally {
        const remaining = (inFlightByScope.current.get(capturedScope) ?? 1) - 1;
        if (remaining <= 0) inFlightByScope.current.delete(capturedScope);
        else inFlightByScope.current.set(capturedScope, remaining);
        if (mounted.current) setBusy(isScopeBusy(activeScope.current));
      }
      return attached ? undefined : refusal;
    },
    [apply, attachmentScope, client, forget, isScopeBusy, stageFile, threadId],
  );

  const remove = useCallback(
    (attachmentId: CheckoutAttachmentId) => {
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

  function releaseDetached(attachments: ReadonlyArray<StagedCheckoutAttachment>): void {
    const ids = new Set(attachments.map((entry) => String(entry.reference.attachmentId)));
    detached.current = detached.current.filter(
      (entry) => !ids.has(String(entry.attachment.reference.attachmentId)),
    );
  }

  const detachForSend = useCallback((): ReadonlyArray<StagedCheckoutAttachment> => {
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
    (attachments: ReadonlyArray<StagedCheckoutAttachment>): void => {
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
    (attachments: ReadonlyArray<StagedCheckoutAttachment>): void => {
      releaseDetached(attachments);
      for (const attachment of attachments) forget(attachment.previewUrl);
    },
    [forget],
  );

  const markDetachedInFlight = useCallback(
    (attachments: ReadonlyArray<StagedCheckoutAttachment>) => {
      const ids = new Set(attachments.map((entry) => String(entry.reference.attachmentId)));
      detached.current = detached.current.map((entry) =>
        ids.has(String(entry.attachment.reference.attachmentId))
          ? { ...entry, inFlight: true }
          : entry,
      );
    },
    [],
  );

  const discardDetached = useCallback(
    (attachments: ReadonlyArray<StagedCheckoutAttachment>): void => {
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
    (): ReadonlyArray<CheckoutAttachmentReference> =>
      current.current.map((entry) => entry.reference),
    [],
  );

  const peekAbandoned = useCallback(
    (): boolean => current.current.length > 0 || isScopeBusy(activeScope.current),
    [isScopeBusy],
  );

  const takeForSend = useCallback((): ReadonlyArray<CheckoutAttachmentReference> => {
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
      if (threadId === undefined || attachmentScope === undefined) return [];
      const entries = [...current.current];
      for (const entry of entries) {
        queueClaims.current.set(String(entry.reference.attachmentId), {
          client,
          scope: attachmentScope,
          threadId,
        });
      }
      return entries;
    },
    releaseQueueClaim: (entries) => {
      for (const entry of entries) {
        const key = String(entry.reference.attachmentId);
        const claim = queueClaims.current.get(key);
        if (claim === undefined) continue;
        queueClaims.current.delete(key);
        if (mounted.current && activeScope.current === claim.scope) continue;
        void claim.client
          .discardAttachment(claim.threadId, entry.reference.attachmentId)
          .catch(() => undefined);
      }
    },
    acceptQueueClaim: (entries) => {
      const ids = new Set<string>();
      for (const entry of entries) {
        const key = String(entry.reference.attachmentId);
        const claim = queueClaims.current.get(key);
        queueClaims.current.delete(key);
        forget(entry.previewUrl);
        if (claim === undefined || activeScope.current === claim.scope) ids.add(key);
      }
      if (ids.size === 0) return;
      apply((list) => list.filter((entry) => !ids.has(String(entry.reference.attachmentId))));
    },
    staged,
    message,
    busy,
    attach,
    prepareDraftFiles: async (files) => {
      if (threadId === undefined || attachmentScope === undefined) {
        return files.length === 0
          ? { kind: "ready", apply: () => {} }
          : { kind: "refused", reason: "Attachments are unavailable in this thread." };
      }
      const capturedScope = attachmentScope;
      const capturedThreadId = threadId;
      const capturedClient = client;
      let hasScopedClaim = false;
      for (const claim of queueClaims.current.values()) {
        if (claim.scope === capturedScope) {
          hasScopedClaim = true;
          break;
        }
      }
      if (isScopeBusy(capturedScope) || hasScopedClaim) {
        return { kind: "refused", reason: "Wait for the current attachment action to finish." };
      }
      return prepareComposerStashFiles({
        current: current.current,
        files,
        stage: async (file) => ({
          kind: "staged",
          entry: await stageFile(file, capturedThreadId, capturedClient),
        }),
        discard: (entry) => {
          forget(entry.previewUrl);
          void capturedClient
            .discardAttachment(capturedThreadId, entry.reference.attachmentId)
            .catch(() => undefined);
        },
        apply: (entries) => {
          if (!mounted.current || activeScope.current !== capturedScope) return;
          apply(() => entries);
        },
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
