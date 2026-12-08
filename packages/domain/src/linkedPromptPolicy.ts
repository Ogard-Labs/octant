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
const EMOJI_BASE = /\p{Emoji}/u;
// Digits, `#` and `*` count as emoji bases, so a selector after one is kept
// only when a keycap follows. Otherwise "1234567890" could carry one invisible
// value per digit.
const KEYCAP_BASE = /^[0-9#*]$/;
const KEYCAP = "\u20E3";
const VARIATION_SELECTOR = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;
// Only text and emoji presentation have a visible use; every other selector,
// including the supplementary range, is a known way to smuggle values.
const PRESENTATION_SELECTOR = /^[\uFE0E\uFE0F]$/;
const ZERO_WIDTH_JOINER = "\u200D";
const ZERO_WIDTH_NON_JOINER = "\u200C";
// Persian and the Indic scripts need a single joiner or non-joiner between
// letters to be read correctly (a Persian word's half-space, a Devanagari
// conjunct), so one is kept there and nowhere else.
const JOINING_LETTER =
  /^(?=[\p{L}\p{M}])[\p{scx=Arab}\p{scx=Deva}\p{scx=Beng}\p{scx=Guru}\p{scx=Gujr}\p{scx=Orya}\p{scx=Taml}\p{scx=Telu}\p{scx=Knda}\p{scx=Mlym}\p{scx=Sinh}]$/u;
const LINE_SEPARATOR = "\u2028";
const PARAGRAPH_SEPARATOR = "\u2029";

/**
 * Hidden: control characters other than tab and line breaks, zero-width
 * characters, direction marks, embeddings, overrides and isolates, invisible
 * operators, the soft hyphen, the byte-order mark, tag characters, and the
 * fillers that draw nothing (the combining grapheme joiner and the Hangul
 * fillers). Tag characters go even inside a subdivision flag, which then shows
 * as a plain black flag: text hidden in tags is the larger risk.
 */
const HIDDEN =
  // oxlint-disable-next-line no-control-regex, no-misleading-character-class -- the class lists control characters and a lone combining joiner on purpose: they are what it removes.
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0\u{E0000}-\u{E007F}]/u;

function isJoiner(character: string): boolean {
  return character === ZERO_WIDTH_JOINER || character === ZERO_WIDTH_NON_JOINER;
}

export function cleanLinkedPrompt(input: string): LinkedPrompt {
  const characters = Array.from(input);
  let text = "";
  let removed = 0;
  // The last character kept.
  let previous = "";
  // Whether a joiner may follow what was kept: an emoji, a skin tone or a
  // variation selector after either.
  let afterEmoji = false;
  // Whether a variation selector may follow what was kept.
  let afterBase = false;
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index] ?? "";
    if (character === LINE_SEPARATOR || character === PARAGRAPH_SEPARATOR) {
      text += "\n";
      previous = "\n";
      afterEmoji = false;
      afterBase = false;
      continue;
    }
    if (isJoiner(character)) {
      let end = index;
      while (isJoiner(characters[end + 1] ?? "")) end += 1;
      const next = characters[end + 1] ?? "";
      const keep =
        end === index &&
        // A joiner between two emoji draws one emoji (a family, a profession).
        ((character === ZERO_WIDTH_JOINER && afterEmoji && EMOJI.test(next)) ||
          (JOINING_LETTER.test(previous) && JOINING_LETTER.test(next)));
      if (keep) {
        text += character;
        previous = character;
      } else {
        removed += end - index + 1;
      }
      index = end;
      afterEmoji = false;
      afterBase = false;
      continue;
    }
    if (VARIATION_SELECTOR.test(character)) {
      const keep =
        PRESENTATION_SELECTOR.test(character) &&
        afterBase &&
        (!KEYCAP_BASE.test(previous) || characters[index + 1] === KEYCAP);
      if (keep) {
        text += character;
        previous = character;
      } else {
        removed += 1;
      }
      afterBase = false;
      continue;
    }
    if (HIDDEN.test(character)) {
      removed += 1;
      continue;
    }
    text += character;
    previous = character;
    afterEmoji = EMOJI.test(character) || (afterEmoji && SKIN_TONE.test(character));
    afterBase = EMOJI_BASE.test(character);
  }
  return { text, removed };
}
