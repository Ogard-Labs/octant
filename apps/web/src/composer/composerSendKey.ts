import {
  chordFromEvent,
  describeChord,
  eventRunsKeybinding,
  isShadowedKeybinding,
  sameChord,
  type OctantChord,
  type OctantKeybindings,
} from "@octant/domain";
import { useCallback, useSyncExternalStore } from "react";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * Which key sends a prompt on this client (thread-view.md, Composer behavior):
 * Enter; ⌘↩ (Ctrl+↩) once the prompt holds a line break, Enter sending a
 * one-line prompt; or ⌘↩ always. It is this client's own preference, never the
 * host's: it decides only what a key press asks the composer to do.
 */
export type ComposerSendKey = "enter" | "mod-enter-multiline" | "mod-enter";

/** What an Enter press asks a composer to do; `undefined` is a line break or another key. */
export type ComposerEnterIntent = "send" | "send-other";

const STORAGE_KEY = "octant.composer.send-key.v1";
const SEND_KEYS: ReadonlySet<string> = new Set(["enter", "mod-enter-multiline", "mod-enter"]);
const listeners = new Set<() => void>();
/** A choice the browser would not store: it lasts for this window only. */
let unsaved: ComposerSendKey | undefined;

// A browser that blocks site data throws on reading `localStorage` itself, so
// the store is looked up inside each `try`, never as a default argument.
function localStore(): Storage | undefined {
  return globalThis.localStorage;
}

function isSendKey(value: unknown): value is ComposerSendKey {
  return typeof value === "string" && SEND_KEYS.has(value);
}

export function readComposerSendKey(storage?: Pick<Storage, "getItem">): ComposerSendKey {
  if (unsaved !== undefined) return unsaved;
  try {
    const stored = (storage ?? localStore())?.getItem(STORAGE_KEY);
    return isSendKey(stored) ? stored : "enter";
  } catch {
    return "enter";
  }
}

export function writeComposerSendKey(
  sendKey: ComposerSendKey,
  storage?: Pick<Storage, "setItem">,
): void {
  try {
    (storage ?? localStore())?.setItem(STORAGE_KEY, sendKey);
    unsaved = undefined;
  } catch {
    unsaved = sendKey;
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useComposerSendKey(): ComposerSendKey {
  return useSyncExternalStore(
    subscribe,
    () => readComposerSendKey(),
    () => "enter",
  );
}

/** Whether ⌘↩ (Ctrl+↩), not Enter, sends this prompt. */
export function sendNeedsMod(sendKey: ComposerSendKey, value: string): boolean {
  if (sendKey === "mod-enter") return true;
  return sendKey === "mod-enter-multiline" && value.includes("\n");
}

const MOD_ENTER: OctantChord = { mod: true, shift: false, alt: false, key: "enter" };
const MOD_SHIFT_ENTER: OctantChord = { mod: true, shift: true, alt: false, key: "enter" };

/**
 * The chord that sends the other way for this prompt, or none.
 *
 * Its default is ⌘↩; whenever ⌘↩ is what sends, that default answers on ⌘⇧↩
 * instead, so the two jobs ⌘↩ had keep a key. A chord the person recorded is
 * used as recorded and never rewritten.
 */
export function otherSendChord(
  keybindings: OctantKeybindings | undefined,
  sendKey: ComposerSendKey,
  value: string,
): OctantChord | undefined {
  const bound =
    keybindings === undefined
      ? MOD_ENTER
      : isShadowedKeybinding(keybindings, "composer-send-other")
        ? undefined
        : keybindings.bindings.get("composer-send-other");
  if (bound === undefined) return undefined;
  return sendNeedsMod(sendKey, value) && sameChord(bound, MOD_ENTER) ? MOD_SHIFT_ENTER : bound;
}

export interface ComposerKeyEvent {
  readonly key: string;
  readonly code?: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly nativeEvent?: { readonly isComposing?: boolean };
  readonly isComposing?: boolean;
}

/**
 * Whether a key press is a composer chord. On a Mac, Ctrl+Enter has always
 * done what ⌘↩ does in the composer; it still does for the default ⌘↩ and ⌘⇧↩,
 * while a recorded chord is used as recorded.
 */
export function pressesComposerChord(
  event: Parameters<typeof chordFromEvent>[0],
  target: OctantChord,
  apple: boolean,
): boolean {
  if (sameChord(chordFromEvent(event, apple), target)) return true;
  if (!apple || !event.ctrlKey || event.metaKey) return false;
  if (!sameChord(target, MOD_ENTER) && !sameChord(target, MOD_SHIFT_ENTER)) return false;
  return sameChord(chordFromEvent({ ...event, ctrlKey: false, metaKey: true }, apple), target);
}

/**
 * What an Enter press asks the composer to do with this prompt.
 *
 * An Enter that commits an input method's text never sends. While Enter
 * sends, Shift+Enter breaks the line; while ⌘↩ sends, Enter and Shift+Enter
 * both do.
 */
export function composerEnterIntent(
  event: ComposerKeyEvent,
  sendKey: ComposerSendKey,
  value: string,
  apple: boolean,
  keybindings?: OctantKeybindings,
): ComposerEnterIntent | undefined {
  if (event.isComposing === true || event.nativeEvent?.isComposing === true) return undefined;
  const pressed = (target: OctantChord) => pressesComposerChord(event, target, apple);
  const other = otherSendChord(keybindings, sendKey, value);
  if (sendNeedsMod(sendKey, value)) {
    if (pressed(MOD_ENTER)) return "send";
    return other !== undefined && pressed(other) ? "send-other" : undefined;
  }
  if (other !== undefined && pressed(other)) return "send-other";
  if (event.key !== "Enter" || event.shiftKey) return undefined;
  return "send";
}

/** How this client's chords read for a prompt, for hints that name them. */
export interface ComposerSendHints {
  readonly send: string;
  readonly newLine: string;
  readonly other: string | undefined;
}

export function composerSendHints(
  sendKey: ComposerSendKey,
  value: string,
  apple: boolean,
  keybindings?: OctantKeybindings,
): ComposerSendHints {
  const needsMod = sendNeedsMod(sendKey, value);
  const other = otherSendChord(keybindings, sendKey, value);
  return {
    send: needsMod ? describeChord(MOD_ENTER, apple) : "Enter",
    newLine: needsMod ? "Enter" : "Shift+Enter",
    other: other === undefined ? undefined : describeChord(other, apple),
  };
}

/**
 * The composer's send key and the person's chords, read once per composer:
 * `intentOf` answers a key press, `hintsFor` names the chords in hints.
 */
export function useComposerSendKeys(): {
  readonly sendKey: ComposerSendKey;
  readonly intentOf: (event: ComposerKeyEvent, value: string) => ComposerEnterIntent | undefined;
  /**
   * Whether a key press is the send-and-go-next chord. A surface that can
   * tell whether the host accepted its send asks this before `intentOf`,
   * because the plain send reads any Enter while Enter sends.
   */
  readonly sendsAndGoesNext: (event: ComposerKeyEvent) => boolean;
  readonly hintsFor: (value: string) => ComposerSendHints;
} {
  const sendKey = useComposerSendKey();
  const { keybindings } = useKeybindings();
  const intentOf = useCallback(
    (event: ComposerKeyEvent, value: string) =>
      composerEnterIntent(event, sendKey, value, isApplePlatform(), keybindings),
    [keybindings, sendKey],
  );
  const sendsAndGoesNext = useCallback(
    (event: ComposerKeyEvent) =>
      event.isComposing !== true &&
      event.nativeEvent?.isComposing !== true &&
      eventRunsKeybinding(keybindings, "composer-send-and-next", event, isApplePlatform()),
    [keybindings],
  );
  const hintsFor = useCallback(
    (value: string) => composerSendHints(sendKey, value, isApplePlatform(), keybindings),
    [keybindings, sendKey],
  );
  return { sendKey, intentOf, sendsAndGoesNext, hintsFor };
}
