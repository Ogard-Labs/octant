import {
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_TEXT_LENGTH,
  CanvasRichTextBlock,
} from "@octant/contracts/canvas";
import { CANVAS_CARD_TITLE_MAX_CHARS } from "@octant/contracts/canvas-cards";
import { CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES } from "@octant/contracts/canvas-public-share";
import type {
  ThreadExportTranscriptEntry,
  ThreadExportOmission,
} from "@octant/contracts/thread-export";
import { canvasPublicTextDraftBytes } from "@octant/domain/canvas-share-policy";
import { MESSAGE_SENDER_KIND_LABELS } from "@octant/domain/message-sender-policy";
import { Schema } from "effect";

const MAX_MESSAGES = 200;
export const MAX_CHANGE_BYTES = 40 * 1024;
const encoder = new TextEncoder();
const decodeTextBlock = Schema.decodeUnknownSync(CanvasRichTextBlock);

function prefix(text: string, count: number) {
  const end = Math.min(text.length, count);
  return text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(end - 1)) ? end - 1 : end);
}

/** What the turns changed: an excerpt per turn, and how many turns left none to copy. */
export interface ThreadFileChanges {
  readonly excerpts: string[];
  missingTurns: number;
}

/** The copy's last words, on the files the thread changed, for a reader who never saw it. */
function changeBlocks({ excerpts, missingTurns }: ThreadFileChanges): string[] {
  if (excerpts.length === 0) {
    return [
      missingTurns > 0
        ? "Any file changes made in this thread are not in this copy."
        : "No file changes were recorded in this thread.",
    ];
  }
  const missing =
    missingTurns === 0
      ? []
      : [
          "Changes from " +
            missingTurns +
            (missingTurns === 1 ? " turn are" : " turns are") +
            " not in this copy.",
        ];
  const bytes = encoder.encode([...missing, ...excerpts].join("\n\n"));
  let text = new TextDecoder().decode(bytes.subarray(0, MAX_CHANGE_BYTES), { stream: true });
  if (bytes.length > MAX_CHANGE_BYTES) text += "\n[Changes truncated at 40 KiB]";
  const first = prefix("Changes to files\n\n" + text, CANVAS_MAX_TEXT_LENGTH);
  return [first, ("Changes to files\n\n" + text).slice(first.length)].filter(
    (t) => t.trim().length > 0,
  );
}

/** Takes only already-redacted export text. No evidence objects enter the Canvas. */
export function buildThreadSnapshot(input: {
  readonly title: string;
  readonly entries: readonly Pick<ThreadExportTranscriptEntry, "role" | "text" | "sender">[];
  readonly changes?: ThreadFileChanges;
  readonly omissions?: readonly ThreadExportOmission[];
}) {
  const title = prefix(input.title.trim() || "Thread snapshot", CANVAS_CARD_TITLE_MAX_CHARS);
  const changes = input.changes === undefined ? [] : changeBlocks(input.changes);
  const notes = (input.omissions ?? []).flatMap(({ kind, count }) => {
    switch (kind) {
      case "truncated-conversation":
        return ["Part of the conversation was unavailable."];
      case "unreadable-content":
        return [count + " unreadable entries omitted."];
      case "in-progress":
        return [count + " turns still in progress."];
      case "superseded-turns":
        return [count + " superseded turns omitted."];
      default:
        return [];
    }
  });
  if (input.title.trim().length > title.length) notes.push("Title truncated.");
  if (!input.entries.length) notes.push("No readable messages.");
  const messages = input.entries.slice(-MAX_MESSAGES).map(({ role, text, sender }) => {
    const speaker =
      role !== "user"
        ? "Assistant"
        : sender === undefined
          ? "You"
          : MESSAGE_SENDER_KIND_LABELS[sender];
    const line = speaker + "\n" + text;
    const mark = "… [message truncated]";
    return line.length <= CANVAS_MAX_TEXT_LENGTH
      ? line
      : prefix(line, CANVAS_MAX_TEXT_LENGTH - mark.length) + mark;
  });
  // Pack backwards to keep the newest messages together. Measure the actual
  // public projection, including its summary, escaped characters and metadata.
  const groups: { text: string; count: number }[] = [];
  let kept = 0;
  for (const message of messages.reverse()) {
    const previous = groups.at(-1);
    if (previous && previous.text.length + message.length + 2 <= CANVAS_MAX_TEXT_LENGTH) {
      previous.text = message + "\n\n" + previous.text;
      previous.count++;
    } else {
      if (groups.length + changes.length + 1 >= CANVAS_MAX_BLOCKS) break;
      groups.push({ text: message, count: 1 });
    }
    kept++;
  }
  // Discard older groups before decoding a potentially very large document.
  let size = encoder.encode(JSON.stringify(changes)).length;
  for (const [index, group] of groups.entries()) {
    size += encoder.encode(JSON.stringify(group.text)).length;
    if (size > CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES && index > 0) {
      for (const dropped of groups.splice(index)) kept -= dropped.count;
      break;
    }
  }
  while (groups.length || !input.entries.length) {
    const omitted = input.entries.length - kept;
    const notice = [
      ...(omitted
        ? [omitted + " earlier " + (omitted === 1 ? "message" : "messages") + " omitted."]
        : []),
      ...notes,
    ].join(" ");
    const blocks = [
      ...(notice ? [notice] : []),
      ...groups.map((group) => group.text).reverse(),
      ...changes,
    ].map((text, i) =>
      decodeTextBlock({
        schemaVersion: 1,
        blockId: "thread-" + (i + 1),
        kind: "rich-text",
        text,
      }),
    );
    const definition = { title, blocks };
    if (canvasPublicTextDraftBytes(definition) <= CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES)
      return definition;
    const dropped = groups.pop();
    if (!dropped) break;
    kept -= dropped.count;
  }
  throw new Error("The thread snapshot exceeds the public link limit.");
}
