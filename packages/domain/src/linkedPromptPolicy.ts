/**
 * What Octant keeps of a prompt that arrived in a link. Text can hide
 * instructions a reader cannot see (tag characters, direction overrides,
 * zero-width characters), so before a linked prompt reaches a composer those
 * characters are removed and counted, and the person is told how many there
 * were. Visible text, tabs and line breaks are kept as they are.
 */
export interface LinkedPrompt {
  readonly text: string;
  /** How many hidden characters were removed. */
  readonly removed: number;
}

const EMOJI = /\p{Extended_Pictographic}/u;
const SKIN_TONE = /\p{Emoji_Modifier}/u;
// Digits, `#` and `*` are emoji bases too: a variation selector after them
// draws a keycap.
const EMOJI_BASE = /\p{Emoji}/u;
const VARIATION_SELECTOR = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;
const ZERO_WIDTH_JOINER = "\u200D";
const LINE_SEPARATOR = "\u2028";
const PARAGRAPH_SEPARATOR = "\u2029";

/**
 * Hidden: control characters other than tab and line breaks, zero-width
 * characters, direction marks, embeddings, overrides and isolates, invisible
 * operators, the soft hyphen, the byte-order mark and tag characters.
 */
const HIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/u;

export function cleanLinkedPrompt(input: string): LinkedPrompt {
  const characters = Array.from(input);
  let text = "";
  let removed = 0;
  // Whether a joiner may follow what was kept: an emoji, a skin tone or a
  // variation selector after either.
  let afterEmoji = false;
  // Whether a variation selector may follow what was kept.
  let afterBase = false;
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index] ?? "";
    if (character === LINE_SEPARATOR || character === PARAGRAPH_SEPARATOR) {
      text += "\n";
      afterEmoji = false;
      afterBase = false;
      continue;
    }
    if (character === ZERO_WIDTH_JOINER) {
      // A joiner between two emoji draws one emoji (a family, a profession).
      if (afterEmoji && EMOJI.test(characters[index + 1] ?? "")) {
        text += character;
      } else {
        removed += 1;
      }
      afterEmoji = false;
      afterBase = false;
      continue;
    }
    if (VARIATION_SELECTOR.test(character)) {
      if (afterBase) text += character;
      else removed += 1;
      afterBase = false;
      continue;
    }
    if (HIDDEN.test(character)) {
      removed += 1;
      continue;
    }
    text += character;
    afterEmoji = EMOJI.test(character) || (afterEmoji && SKIN_TONE.test(character));
    afterBase = EMOJI_BASE.test(character);
  }
  return { text, removed };
}
