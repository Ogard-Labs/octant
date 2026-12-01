import { useEffect, useSyncExternalStore } from "react";
import {
  readMobileAttachmentPicture,
  type MobileAttachmentPictureSize,
  type MobileAttachmentPictureTarget,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { base64 } from "../projectIcons";

/** How long a computer that could not be asked is left alone before the next try. */
const RETRY_AFTER_MS = 60_000;

/**
 * How much the phone holds of the pictures it has drawn, as their bytes. A
 * transcript's small picture is tens of kilobytes, so this is a few hundred
 * of them; the oldest are let go first and asked for again if they scroll
 * back into view.
 */
const KEPT_BYTES = 24 * 1024 * 1024;

/** The image types a computer makes a picture of; any other attachment keeps its name chip. */
const PICTURED_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export const attachmentHasPicture = (mediaType: string) => PICTURED_MEDIA_TYPES.includes(mediaType);

type Held =
  | { readonly kind: "picture"; readonly uri: string; readonly bytes: number }
  /** The computer makes none of this attachment. */
  | { readonly kind: "none" }
  | { readonly kind: "asking" }
  | { readonly kind: "unasked"; readonly at: number };

// Insertion order is age: the newest picture is last.
const held = new Map<string, Held>();
let heldBytes = 0;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function keep(key: string, next: Held): void {
  const before = held.get(key);
  if (before?.kind === "picture") heldBytes -= before.bytes;
  held.delete(key);
  held.set(key, next);
  if (next.kind !== "picture") return;
  heldBytes += next.bytes;
  for (const [oldest, value] of held) {
    if (heldBytes <= KEPT_BYTES || oldest === key) break;
    if (value.kind !== "picture") continue;
    held.delete(oldest);
    heldBytes -= value.bytes;
  }
}

export type AttachmentPictureState =
  | { readonly kind: "picture"; readonly uri: string }
  /** No picture will come: the row shows the attachment's name instead. */
  | { readonly kind: "none" }
  /** Asked, or about to be. */
  | { readonly kind: "waiting" };

/**
 * The computer's picture of an image a thread was sent, for a transcript row
 * (`small`) or the opened view (`large`). Each is asked for once and kept in
 * memory only, as a Project's icon is: nothing is written to the phone, and a
 * computer taken off it leaves nothing behind. `wanted` holds the ask back
 * for a picture nobody is looking at yet, which is how the large one waits
 * for a tap.
 */
export function useAttachmentPicture(
  transport: MobileRemoteTransport | undefined,
  target: MobileAttachmentPictureTarget | undefined,
  size: MobileAttachmentPictureSize,
  wanted = true,
): AttachmentPictureState {
  const key =
    transport === undefined || target === undefined
      ? undefined
      : `${transport.hostId}:${target.digest}:${size}`;
  const state = useSyncExternalStore(
    subscribe,
    () => (key === undefined ? undefined : held.get(key)),
    () => undefined,
  );
  useEffect(() => {
    if (!wanted || key === undefined || transport === undefined || target === undefined) return;
    const ask = () => {
      keep(key, { kind: "asking" });
      void readMobileAttachmentPicture(transport, target, size).then((picture) => {
        keep(
          key,
          picture.status === "unavailable"
            ? { kind: "unasked", at: Date.now() }
            : picture.status === "none"
              ? { kind: "none" }
              : {
                  kind: "picture",
                  uri: `data:${picture.mediaType};base64,${base64(picture.bytes)}`,
                  bytes: picture.bytes.byteLength,
                },
        );
        changed();
      });
    };
    const now = held.get(key);
    if (now === undefined) return ask();
    if (now.kind !== "unasked") return;
    const timer = setTimeout(
      () => {
        if (held.get(key)?.kind === "unasked") ask();
      },
      Math.max(0, RETRY_AFTER_MS - (Date.now() - now.at)),
    );
    return () => clearTimeout(timer);
    // `state` is read so the wait starts when the answer arrives, and so a
    // picture let go for room is asked for again while its row is on screen.
  }, [key, size, state, target, transport, wanted]);
  if (key === undefined) return { kind: "none" };
  if (state?.kind === "picture") return { kind: "picture", uri: state.uri };
  return state?.kind === "none" ? { kind: "none" } : { kind: "waiting" };
}

/** Forgets every picture, as a test or a sign-out would. */
export function forgetAttachmentPictures(): void {
  held.clear();
  heldBytes = 0;
  changed();
}
