import type { AccessibilityActionEvent } from "react-native";
import type { MessageActionItem } from "./MessageActions";

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+/;
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
const QUOTE_MARK = /^\s*>\s?/;

/**
 * A message's words as a screen reader should hear them: the markup a reply
 * is written in (fences, heading and list marks, bold, code ticks, link
 * targets) is left out, and every word is kept. Paragraphs stay apart by one
 * blank line, because read aloud cuts a long reply where a paragraph ends
 * first; with the blank lines dropped, every cut fell mid-paragraph.
 */
export function spokenMessage(text: string): string {
  return text
    .split("\n")
    .filter((line) => !FENCE.test(line))
    .map((line) =>
      line
        .replace(HEADING, "")
        .replace(QUOTE_MARK, "")
        .replace(LIST_MARK, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__)(.+?)\1/g, "$2")
        .replace(/`([^`]*)`/g, "$1")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Whether a message holds something a screen reader must reach inside it: a
 * code block's Copy code button, or a link. Heard as one element, those would
 * be out of reach.
 */
export function holdsControls(text: string): boolean {
  return /^\s*(```|~~~)/m.test(text) || /\]\([^)]*\)/.test(text) || /https?:\/\//.test(text);
}

/**
 * One element a screen reader lands on for a message, offering every action
 * its long-press menu holds. The row of glyphs under a message shows only on
 * the newest reply, so these are how the others are reached without sight.
 */
export function messageAccessibility(spoken: string, actions: ReadonlyArray<MessageActionItem>) {
  return {
    accessible: true,
    accessibilityLabel: spoken,
    accessibilityActions: actions.map((action) => ({ name: action.id, label: action.label })),
    onAccessibilityAction: (event: Pick<AccessibilityActionEvent, "nativeEvent">) => {
      const action = actions.find((entry) => entry.id === event.nativeEvent.actionName);
      if (action !== undefined) void action.onPress();
    },
  } as const;
}
