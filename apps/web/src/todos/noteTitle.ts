import type { SavedNoteKind } from "@octant/contracts/saved-notes";

const NAME_LIMIT = 80;
/** A line longer than any name can use, so a text of one endless line stays cheap to read. */
const LINE_LIMIT = 600;

/** What a text goes by that is only a picture or a rule. */
const WORDLESS: Record<SavedNoteKind, string> = { note: "Note", prompt: "Prompt" };

/**
 * The name a text goes by when nobody gave it one: its first line with words,
 * cut at a word. Only an empty text has none. It is the same wherever the text
 * was saved from, so the page knows a name that only repeats the text.
 */
export function firstLineTitle(text: string, kind: SavedNoteKind): string {
  for (const line of text.split(/[\r\n]+/)) {
    const words = plainLine(line.trim().slice(0, LINE_LIMIT), kind);
    if (words !== "") return cutAtWord(words);
  }
  return text.trim() === "" ? "" : WORDLESS[kind];
}

/** A line as a name or a list shows it: a note is Markdown, a prompt's words are as written. */
export function plainLine(line: string, kind: SavedNoteKind): string {
  return (kind === "note" ? withoutMarks(line) : line).replace(/\s+/g, " ").trim();
}

function cutAtWord(words: string): string {
  if (words.length <= NAME_LIMIT) return words;
  const space = words.lastIndexOf(" ", NAME_LIMIT);
  // One word longer than a name is cut inside it, never through one character.
  return space > 0
    ? words.slice(0, space)
    : words.slice(0, NAME_LIMIT).replace(/[\uD800-\uDBFF]$/, "");
}

function withoutMarks(line: string): string {
  // A code fence, a rule and a table's divider hold no words of their own.
  if (/^(?:`{3,}|~{3,}|[-*_|:\s]+$)/.test(line)) return "";
  return line
    .replace(/^(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+/, "")
    .replace(/\s+#+$/, "")
    .replace(/^\||\|$/g, "")
    .replace(/!?\[([^\][]*)\]\([^()\s]*(?:\s[^()]*)?\)/g, "$1")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/(?<![\p{L}\p{N}])([*_])(?=\S)([^*_]+)\1(?![\p{L}\p{N}])/gu, "$2")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1");
}
