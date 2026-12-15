import { isShadowedKeybinding, type OctantKeybindingActionId } from "@octant/domain";
import { useCallback, useRef, type KeyboardEvent } from "react";
import type { ComposerInputElement } from "../composer/ComposerInput";
import { pressesComposerChord } from "../composer/composerSendKey";
import { useKeybindings } from "../keybindings/useKeybindings";
import { isApplePlatform } from "../platform";
import { queuedMessageToSendNow } from "./ThreadMessageQueue";
import type { ThreadMessageQueue } from "./useThreadMessageQueue";

/**
 * The composer chords that reach a Chat, Work or Code thread's queue: send the first
 * queued message now, and edit the last one. Each does what its button does,
 * through the same change; with nothing to act on the key does what it did.
 */
export function useQueueComposerKeys(queue: ThreadMessageQueue): {
  /** Answers whether the key press was a queue chord that acted. */
  readonly takeKey: (
    event: KeyboardEvent<ComposerInputElement>,
    thread: {
      readonly connectionLost: boolean;
      readonly sendNow: (messageId: string) => Promise<unknown>;
    },
  ) => boolean;
  readonly registerEditLast: (editLast: (() => boolean) | undefined) => void;
} {
  const { keybindings } = useKeybindings();
  const editLast = useRef<(() => boolean) | undefined>(undefined);
  const registerEditLast = useCallback((open: (() => boolean) | undefined) => {
    editLast.current = open;
  }, []);
  const takeKey = (
    event: KeyboardEvent<ComposerInputElement>,
    {
      connectionLost,
      sendNow,
    }: {
      readonly connectionLost: boolean;
      readonly sendNow: (messageId: string) => Promise<unknown>;
    },
  ): boolean => {
    if (event.nativeEvent.isComposing || event.repeat) return false;
    const apple = isApplePlatform();
    // As in the send key, Control+Shift+Enter on a Mac does what ⌘⇧↩ does.
    const runs = (actionId: OctantKeybindingActionId) => {
      const bound = keybindings.bindings.get(actionId);
      return (
        bound !== undefined &&
        !isShadowedKeybinding(keybindings, actionId) &&
        pressesComposerChord(event, bound, apple)
      );
    };
    if (runs("composer-send-queued-now")) {
      const messageId = queuedMessageToSendNow(queue, connectionLost);
      if (messageId === undefined) return false;
      event.preventDefault();
      void sendNow(messageId);
      return true;
    }
    if (runs("composer-edit-queued")) {
      const input = event.currentTarget;
      if (input.selectionStart !== 0 || input.selectionEnd !== 0) return false;
      if (editLast.current?.() !== true) return false;
      event.preventDefault();
      return true;
    }
    return false;
  };
  return { takeKey, registerEditLast };
}
