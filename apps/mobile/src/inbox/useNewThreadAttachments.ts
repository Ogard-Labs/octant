import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MobileInboxFailure,
  type MobileAttachmentMode,
  type MobileAttachmentOffer,
  type MobileAttachmentSource,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { phoneFiles } from "../outbox/phoneFiles";
import type { FileToKeep } from "../outbox/sealedFiles";
import { readUriBytes } from "./thread/imageBytes";
import { discardPickedCopy, pasteClipboardImage, pickAttachment } from "./thread/pickAttachment";
import {
  TURN_ATTACHMENT_LIMITS,
  uploadStagedThreadAttachments,
} from "./thread/uploadThreadAttachment";

export type HeldUploadState = "uploading" | "uploaded" | "failed";

/** A file the person chose for a thread that does not exist yet. */
export interface HeldAttachment {
  readonly id: string;
  readonly displayName: string;
  readonly mediaType: string;
  /** The picker's copy in the app's cache; a pasted image is held as bytes. */
  readonly uri?: string;
  readonly bytes?: Uint8Array;
}

/**
 * What the New thread page's first message carries. A computer holds an
 * attachment under its thread's authority, and there is no thread until Send,
 * so the files wait on the phone while the page is open and go up between the
 * thread being made and its first turn. Nothing waits past the page: a file
 * taken off the message, sent, or left when the provider goes away is deleted
 * from the cache.
 */
export function useNewThreadAttachments(input: {
  readonly mode: MobileAttachmentMode;
  readonly offer: MobileAttachmentOffer;
  readonly onError: (message: string) => void;
  /** The message will wait on the phone, which has limits of its own. */
  readonly waits?: boolean;
}) {
  const { mode, offer, onError, waits = false } = input;
  const [held, setHeld] = useState<ReadonlyArray<HeldAttachment>>([]);
  const [progress, setProgress] = useState<ReadonlyMap<string, HeldUploadState>>(new Map());
  const uploadVisit = useRef(0);
  const latest = useRef(held);
  latest.current = held;
  // The files the send in flight took up. One added while it runs was never
  // uploaded, so it is not part of what that send clears.
  const taken = useRef<ReadonlySet<string>>(new Set());
  // A retry can resolve to the same durable thread. The host already holds
  // each accepted file, even if a later upload or the first turn failed.
  const staged = useRef<
    | {
        readonly transport: MobileRemoteTransport;
        readonly threadId: string;
        readonly ids: Map<string, string>;
      }
    | undefined
  >(undefined);
  // Being sealed for a thread that waits, so their copies are still needed.
  const keeping = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (!keeping.current) discardCopies(latest.current);
    };
  }, []);

  /** Runs while the files are sealed for a thread that waits, even if the page closes. */
  const whileKept = async <Kept>(keep: () => Promise<Kept>): Promise<Kept> => {
    keeping.current = true;
    try {
      return await keep();
    } finally {
      keeping.current = false;
      if (left.current) discardCopies(latest.current);
    }
  };

  const full = () => {
    if (latest.current.length < TURN_ATTACHMENT_LIMITS[mode]) return false;
    onError(MOBILE_COPY.attachLimit(TURN_ATTACHMENT_LIMITS[mode]));
    return true;
  };

  /** Said as the file is chosen, not once the message is written. */
  const cannotWait = (displayName: string, copy: FileToKeep): boolean => {
    if (!waits) return false;
    const why = phoneFiles.refusal(
      { displayName, copy },
      latest.current.flatMap(({ bytes, uri }): ReadonlyArray<FileToKeep> =>
        bytes !== undefined ? [{ bytes }] : uri === undefined ? [] : [{ uri }],
      ),
    );
    if (why !== undefined) onError(why);
    return why !== undefined;
  };

  const pick = async (source: MobileAttachmentSource) => {
    if (!offer.sources.includes(source) || full()) return;
    let picked;
    try {
      picked = await pickAttachment(source, offer.mediaTypes);
    } catch {
      onError(MOBILE_COPY.attachFailed);
      return;
    }
    if (picked.status === "denied") {
      onError(
        picked.source === "camera"
          ? MOBILE_COPY.attachCameraDenied
          : MOBILE_COPY.attachLibraryDenied,
      );
      return;
    }
    if (picked.status === "unsupported") {
      onError(MOBILE_COPY.attachUnsupported);
      return;
    }
    if (picked.status !== "picked") return;
    const id = globalThis.crypto.randomUUID();
    if (cannotWait(picked.fileName ?? MOBILE_COPY.attachUnnamed, { uri: picked.uri })) {
      discardPickedCopy(picked.uri);
      return;
    }
    setHeld((current) => [
      ...current,
      {
        id,
        displayName: picked.fileName ?? MOBILE_COPY.attachUnnamed,
        mediaType: picked.mediaType,
        uri: picked.uri,
      },
    ]);
  };

  const pasteImage = async () => {
    if (!offer.sources.includes("library") || full()) return;
    const image = await pasteClipboardImage();
    if (image.status === "empty") {
      onError(MOBILE_COPY.attachClipboardEmpty);
      return;
    }
    if (cannotWait(image.displayName, { bytes: image.bytes })) return;
    setHeld((current) => [
      ...current,
      {
        id: globalThis.crypto.randomUUID(),
        displayName: image.displayName,
        mediaType: image.mediaType,
        bytes: image.bytes,
      },
    ]);
  };

  const remove = useCallback((id: string) => {
    setHeld((current) => {
      const gone = current.find((one) => one.id === id);
      if (gone?.uri !== undefined) discardPickedCopy(gone.uri);
      return current.filter((one) => one.id !== id);
    });
  }, []);

  /**
   * Sends the held files to the thread just made and answers their ids. A
   * file that cannot be read or that the computer refuses fails the send with
   * the reason, and the files stay held for the next try.
   */
  const upload = async (
    transport: MobileRemoteTransport,
    threadId: string,
    snapshot?: ReadonlyArray<HeldAttachment>,
    destination = mode,
  ): Promise<ReadonlyArray<string>> => {
    const items = [];
    const sending = snapshot ?? latest.current;
    if (
      destination === THREAD_ROUTE.checkout &&
      (staged.current?.transport !== transport || staged.current.threadId !== threadId)
    ) {
      // A new connection can mean the host restarted and lost its staged bytes.
      staged.current = { transport, threadId, ids: new Map() };
    }
    const accepted = destination === THREAD_ROUTE.checkout ? staged.current?.ids : undefined;
    const visit = ++uploadVisit.current;
    const note = (file: HeldAttachment | undefined, status: HeldUploadState) => {
      if (file && uploadVisit.current === visit)
        setProgress((current) => new Map(current).set(file.id, status));
    };
    setProgress(
      new Map(
        sending.filter((one) => accepted?.has(one.id)).map((one) => [one.id, "uploaded" as const]),
      ),
    );
    const pending = sending.filter((one) => !accepted?.has(one.id));
    for (const one of pending) {
      const read =
        one.bytes !== undefined
          ? ({ status: "ok", bytes: one.bytes } as const)
          : one.uri === undefined
            ? ({ status: "unreadable" } as const)
            : await readUriBytes(one.uri);
      if (read.status === "unreadable") {
        note(one, "failed");
        throw new MobileInboxFailure("unavailable", MOBILE_COPY.attachFailed);
      }
      // The picker's own name is sent; the stand-in is for the person's eyes.
      const named = one.displayName === MOBILE_COPY.attachUnnamed ? "" : one.displayName;
      items.push({ displayName: named, mediaType: one.mediaType, bytes: read.bytes });
    }
    const result = await uploadStagedThreadAttachments({
      mode: destination,
      transport,
      threadId,
      items,
      onProgress: (index, state) => note(pending[index], state),
      ...(accepted === undefined ? {} : { existingCount: sending.length - pending.length }),
    });
    result.uploaded?.forEach((file, index) => {
      const local = pending[index];
      if (local !== undefined) accepted?.set(local.id, file.id);
    });
    if (result.status === "failed")
      throw new MobileInboxFailure(result.rejected ? "rejected" : "unavailable", result.message);
    taken.current = new Set(sending.map((one) => one.id));
    if (accepted === undefined) return result.uploaded.map((attachment) => attachment.id);
    return sending.map((one) => {
      const id = accepted.get(one.id);
      if (id === undefined) throw new MobileInboxFailure("unavailable", MOBILE_COPY.attachFailed);
      return id;
    });
  };

  /** The first message went with them; the phone keeps no copy of those. */
  const sent = useCallback(() => {
    const went = taken.current;
    taken.current = new Set();
    uploadVisit.current++;
    setProgress(new Map());
    staged.current = undefined;
    for (const one of latest.current)
      if (went.has(one.id) && one.uri !== undefined) discardPickedCopy(one.uri);
    setHeld((current) => current.filter((one) => !went.has(one.id)));
  }, []);

  /**
   * Detaches all currently held files without deleting their cached copies so
   * ownership can transfer to a retained draft (preventing them from staying
   * attached to a newly opened linked prompt).
   */
  const takeAll = useCallback((): ReadonlyArray<HeldAttachment> => {
    const detached = latest.current;
    staged.current = undefined;
    taken.current = new Set();
    uploadVisit.current++;
    setProgress(new Map());
    latest.current = [];
    setHeld([]);
    return detached;
  }, []);

  /** Replaces held files with those of a restored draft. */
  const replaceAll = useCallback((next: ReadonlyArray<HeldAttachment>) => {
    latest.current = next;
    uploadVisit.current++;
    setProgress(new Map());
    setHeld(next);
  }, []);

  return { held, progress, pick, pasteImage, remove, upload, sent, takeAll, replaceAll, whileKept };
}

function discardCopies(held: ReadonlyArray<HeldAttachment>): void {
  for (const one of held) if (one.uri !== undefined) discardPickedCopy(one.uri);
}
