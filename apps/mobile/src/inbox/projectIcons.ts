import { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import {
  readMobileProjectIcon,
  type MobileProjectIcon,
  type MobileProjectIconMediaType,
  type MobileRemoteTransport,
} from "@octant/client-runtime";

/** How long a computer that could not be asked is left alone before the next try. */
const RETRY_AFTER_MS = 60_000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ICO_SIGNATURE = [0x00, 0x00, 0x01, 0x00];

type Held =
  /** A picture the phone can draw, as a data address. */
  | { readonly kind: "icon"; readonly uri: string }
  /** The Project has none, or one this phone does not draw. */
  | { readonly kind: "none" }
  | { readonly kind: "asking" }
  | { readonly kind: "unasked"; readonly at: number };

const held = new Map<string, Held>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Bytes as base64, for a picture held as a data address. */
export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8_192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8_192));
  return btoa(text);
}

const opensWith = (bytes: Uint8Array, signature: ReadonlyArray<number>) =>
  signature.every((value, index) => bytes[index] === value);

/**
 * The types this phone draws itself, which it names when it asks. A PNG is
 * drawn everywhere and an ICO where the system reads one (iOS). An SVG is
 * never drawn: it is markup from a repository, the phone carries nothing that
 * draws it without interpreting it, and a picture in it can name an address.
 */
export function drawnProjectIconTypes(platform: string): ReadonlyArray<MobileProjectIconMediaType> {
  return platform === "ios" ? ["image/png", "image/x-icon"] : ["image/png"];
}

/**
 * The address the row draws, when the icon is of a type this phone draws and
 * its bytes are that type. The answer is checked although the phone named its
 * types: a computer that does not read them still sends its first icon.
 */
export function drawableProjectIcon(
  icon: Extract<MobileProjectIcon, { readonly status: "found" }>,
  platform: string,
): string | undefined {
  if (!drawnProjectIconTypes(platform).includes(icon.mediaType)) return undefined;
  if (icon.mediaType === "image/png" && opensWith(icon.bytes, PNG_SIGNATURE))
    return `data:image/png;base64,${base64(icon.bytes)}`;
  if (icon.mediaType === "image/x-icon" && opensWith(icon.bytes, ICO_SIGNATURE))
    return `data:image/x-icon;base64,${base64(icon.bytes)}`;
  return undefined;
}

/**
 * A Project's own icon for its threads' rows, where its computer finds one and
 * the phone can draw it; its letters stand in otherwise. Each Project is asked
 * once while the app runs and kept in memory only, so a computer taken off the
 * phone leaves nothing behind.
 */
export function useProjectIcon(
  transport: MobileRemoteTransport | undefined,
  projectId: string | undefined,
): string | undefined {
  const key =
    transport === undefined || projectId === undefined
      ? undefined
      : `${transport.hostId}:${projectId}`;
  const state = useSyncExternalStore(
    subscribe,
    () => (key === undefined ? undefined : held.get(key)),
    () => undefined,
  );
  useEffect(() => {
    if (key === undefined || transport === undefined || projectId === undefined) return;
    const ask = () => {
      held.set(key, { kind: "asking" });
      const draws = drawnProjectIconTypes(Platform.OS);
      void readMobileProjectIcon(transport, projectId, draws).then((icon) => {
        const uri = icon.status === "found" ? drawableProjectIcon(icon, Platform.OS) : undefined;
        held.set(
          key,
          icon.status === "unavailable"
            ? { kind: "unasked", at: Date.now() }
            : uri === undefined
              ? { kind: "none" }
              : { kind: "icon", uri },
        );
        changed();
      });
    };
    const now = held.get(key);
    if (now === undefined) return ask();
    if (now.kind !== "unasked") return;
    // A computer that could not be asked is asked again when its wait is over.
    // Nothing else brings the row back here: its transport stays the same one
    // across a reconnect, so without the timer the letters stayed for good.
    const timer = setTimeout(
      () => {
        if (held.get(key)?.kind === "unasked") ask();
      },
      Math.max(0, RETRY_AFTER_MS - (Date.now() - now.at)),
    );
    return () => clearTimeout(timer);
    // `state` is read so the wait starts when the answer arrives.
  }, [key, projectId, state, transport]);
  return state?.kind === "icon" ? state.uri : undefined;
}

/** Forgets every icon, as a test or a sign-out would. */
export function forgetProjectIcons(): void {
  held.clear();
  changed();
}
