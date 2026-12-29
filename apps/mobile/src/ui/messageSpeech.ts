import type { AccessibilityActionEvent } from "react-native";
import { MARKDOWN_TARGET } from "@octant/domain/markdown-words";
import { findTrackerMentionSpans } from "@octant/domain/tracker-mention-policy";
import type { MessageActionItem } from "./MessageActions";
import { replySegments, sentSegments, type ReplyLinks } from "./replyMarkdown";

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+/;
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
const QUOTE_MARK = /^\s*>\s?/;
const LINK = new RegExp(String.raw`!?\[([^\]]*)\]${MARKDOWN_TARGET}`, "g");
// Only a mark at a word's edge, so `snake_case` and `a*b` keep theirs.
const ITALIC = /(?<![\p{L}\p{N}_*])([*_])(?![\s*_])((?:(?!\1)[^`])*)(?<!\s)\1(?![\p{L}\p{N}_*])/gu;

/**
 * A message's words as a screen reader should hear them: the markup a reply
 * is written in (fences, heading and list marks, bold, italics, code ticks,
 * link targets) is left out, and every word is kept. Paragraphs stay apart by one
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
        .replace(LINK, "$1")
        .replace(/(\*\*|__)(.+?)\1/g, "$2")
        .replace(ITALIC, "$2")
        .replace(/`([^`]*)`/g, "$1")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Whether a reply holds something a screen reader must reach inside it: a code
 * block's Copy code button, or a link. Heard as one element, those would be out
 * of reach. Read from what the reply draws, so a cited file or a thread counts
 * only where its view can open it.
 */
export function replyHoldsControls(text: string, options: ReplyLinks) {
  return replySegments(text, options).some(
    (segment) =>
      segment.kind === "code" ||
      /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:`{3}|~{3})/m.test(segment.markdown) ||
      /\]\([^)\n]{1,4100}\)/.test(segment.markdown) ||
      /https?:\/\//.test(segment.markdown),
  );
}

/** The same for a person's message: its code blocks, and the items it mentions. */
export function sentHoldsControls(text: string): boolean {
  return (
    sentSegments(text).some((segment) => segment.kind === "code") ||
    findTrackerMentionSpans(text).length > 0
  );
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
