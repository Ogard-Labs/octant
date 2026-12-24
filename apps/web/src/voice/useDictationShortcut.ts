import { eventRunsKeybinding, matchKeybinding, type OctantKeybindings } from "@octant/domain";
import { useEffect, useRef, type RefObject } from "react";
import { composerEnterIntent, readComposerSendKey } from "../composer/composerSendKey";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";

/**
 * A press held at least this long is hold-to-talk: letting go stops the clip.
 * A shorter press is a tap, and the next press stops it.
 */
export const HOLD_TO_TALK_MS = 300;

/**
 * Composers whose microphone is recording right now. Only one dictation runs
 * at a time, so while any is recording the shortcut belongs to it and a second
 * composer that has focus does not start its own.
 */
const recordingComposers = new Set<object>();

/** Modifier keys whose release ends a hold, since some keyboards never report the letter's. */
const MODIFIER_KEYS = new Set(["meta", "control", "alt", "shift"]);

export interface DictationShortcutTarget {
  /** Whether this composer may dictate now: transcription ready and the control enabled. */
  readonly enabled: boolean;
  readonly recording: boolean;
  /** The microphone was asked for and has not answered yet (a permission prompt may be open). */
  readonly starting: boolean;
  /** A dictation is under way, from the first press until its words have landed. */
  readonly active: boolean;
  /** An element inside the composer; the shortcut acts only when its composer has focus. */
  readonly anchor: RefObject<HTMLElement | null>;
  readonly start: () => void;
  readonly stop: () => void;
  readonly cancel: () => void;
  /** A key that would send the message was pressed while the words are not in it yet. */
  readonly refuseSend: () => void;
}

/**
 * The keys of one composer's microphone. The Dictate chord: a tap starts
 * dictation and the next tap stops it; holding the chord records until it is
 * let go. It acts on the composer whose text field has focus, never sends the
 * message, and does nothing while transcription is not ready. While a
 * dictation is under way Escape drops it, and a key that would send the
 * message is refused. Both are taken before the page hears them: Escape also
 * leaves a new thread, and Enter would send without the last words.
 */
export function useDictationShortcut(target: DictationShortcutTarget): void {
  const { keybindings } = useKeybindings();
  const latest = useRef(target);
  latest.current = target;
  const identity = useRef({});
  // A hold let go while the microphone was still starting. Without it the
  // release would be lost and the clip would run on until the two-minute
  // limit once permission was granted.
  const stopWhenStarted = useRef(false);

  useEffect(() => {
    if (!stopWhenStarted.current) return;
    if (target.recording) {
      stopWhenStarted.current = false;
      latest.current.stop();
    } else if (!target.starting) {
      // The microphone was refused or failed: nothing is left to stop.
      stopWhenStarted.current = false;
    }
  }, [target.recording, target.starting]);

  useEffect(() => {
    const self = identity.current;
    if (target.recording) recordingComposers.add(self);
    else recordingComposers.delete(self);
    return () => {
      recordingComposers.delete(self);
    };
  }, [target.recording]);

  useEffect(() => {
    let press: { readonly at: number; readonly key: string; readonly started: boolean } | undefined;

    function onKeyDown(event: KeyboardEvent) {
      const current = latest.current;
      if (current.active && !event.isComposing) {
        const cancels = event.key === "Escape" && escapeIsFree(current.anchor.current);
        if (cancels || sendsPrompt(event, current.anchor.current, keybindings)) {
          event.preventDefault();
          event.stopPropagation();
          if (cancels) {
            press = undefined;
            stopWhenStarted.current = false;
            current.cancel();
          } else if (!event.repeat) {
            current.refuseSend();
          }
          return;
        }
      }
      if (matchKeybinding(keybindings, event, isApplePlatform()) !== "dictate") return;
      if (current.recording) {
        event.preventDefault();
        if (event.repeat || press !== undefined) return;
        press = { at: Date.now(), key: event.key.toLowerCase(), started: false };
        current.stop();
        return;
      }
      if (!current.enabled) return;
      if (recordingComposers.size > 0 || !composerHasFocus(current.anchor.current)) return;
      event.preventDefault();
      if (event.repeat) return;
      press = { at: Date.now(), key: event.key.toLowerCase(), started: true };
      stopWhenStarted.current = false;
      current.start();
    }

    function onKeyUp(event: KeyboardEvent) {
      if (press === undefined) return;
      const key = event.key.toLowerCase();
      if (key !== press.key && !MODIFIER_KEYS.has(key)) return;
      const held = Date.now() - press.at;
      const startedHere = press.started;
      press = undefined;
      if (!startedHere || held < HOLD_TO_TALK_MS) return;
      if (latest.current.recording) latest.current.stop();
      else if (latest.current.starting) stopWhenStarted.current = true;
    }

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [keybindings]);
}

const TEXT_FIELD = "textarea, [contenteditable='true'], input[type='text']";

/**
 * Whether the text field of the composer that holds `anchor` has focus. The
 * composer is the nearest ancestor that also holds a text field, so the
 * microphone needs no knowledge of which composer it sits in. Focus on the
 * composer's own buttons (Send, Attach) does not count: the chord dictates
 * into the field a person is typing in.
 */
function composerHasFocus(anchor: HTMLElement | null): boolean {
  const focused = document.activeElement;
  if (anchor === null || focused === null || focused.closest(TEXT_FIELD) === null) return false;
  let node: HTMLElement | null = anchor.parentElement;
  while (node !== null) {
    if (node.querySelector(TEXT_FIELD) !== null) return node.contains(focused);
    node = node.parentElement;
  }
  return false;
}

/** The composer's prompt, when it has the keyboard. */
function focusedPrompt(anchor: HTMLElement | null): Element | undefined {
  const prompt = document.activeElement?.closest(".composer-input");
  if (prompt === null || prompt === undefined) return undefined;
  return anchor?.closest(".composer")?.contains(prompt) === true ? prompt : undefined;
}

/**
 * Whether Escape is the dictation's: not while the prompt has a list open, nor
 * while the keyboard is in another field, a menu or a dialog that takes it.
 */
function escapeIsFree(anchor: HTMLElement | null): boolean {
  // Behind Settings or another page the key belongs to what covers the composer.
  if (anchor !== null && anchor.closest("[hidden]") !== null) return false;
  const prompt = focusedPrompt(anchor);
  if (prompt !== undefined) return prompt.getAttribute("aria-expanded") !== "true";
  const taker = document.activeElement?.closest(
    `${TEXT_FIELD}, [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]`,
  );
  return taker === null || taker === undefined || taker.contains(anchor);
}

/** Whether the key sends the prompt. A row chosen in its open list takes Enter first. */
function sendsPrompt(
  event: KeyboardEvent,
  anchor: HTMLElement | null,
  keybindings: OctantKeybindings,
): boolean {
  const prompt = focusedPrompt(anchor);
  if (prompt === undefined) return false;
  if (prompt.hasAttribute("aria-activedescendant")) return false;
  const apple = isApplePlatform();
  const value = "value" in prompt && typeof prompt.value === "string" ? prompt.value : "";
  return (
    eventRunsKeybinding(keybindings, "composer-send-and-next", event, apple) ||
    composerEnterIntent(event, readComposerSendKey(), value, apple, keybindings) !== undefined
  );
}
