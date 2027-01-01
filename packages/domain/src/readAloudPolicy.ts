import { redactSecretsAndPrivateKeys } from "./secretShapedTextPolicy";

/** Playback speeds offered in read-aloud controls, from 0.75x to 2x. */
export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const READ_ALOUD_MIN_SPEED = 0.75;
export const READ_ALOUD_MAX_SPEED = 2;
export const DEFAULT_READ_ALOUD_SPEED = 1;

/** Whether read-aloud speaks the whole reply or a concise spoken update. */
export type ReadAloudMode = "full" | "brief";

export type ReadAloudTurnOutcome = "completed" | "failed" | "interrupted" | "cancelled";

/** One system speech voice reported by the platform's speech synthesizer. */
export interface SystemVoiceDescriptor {
  readonly voiceURI: string;
  readonly name: string;
  readonly lang: string;
  /**
   * True only when the platform explicitly reports that this voice synthesizes
   * speech locally on this computer without sending text over a network.
   */
  readonly localService: boolean;
  readonly default?: boolean | undefined;
}

/** A person's saved choice of system voice on this computer. */
export interface SavedSystemVoice {
  readonly voiceURI: string;
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

export type SystemVoiceResolution =
  | {
      readonly status: "matched";
      readonly voice: SystemVoiceDescriptor;
      readonly verifiedLocal: boolean;
    }
  | {
      readonly status: "missing";
      readonly saved: SavedSystemVoice;
      readonly fallback: SystemVoiceDescriptor | undefined;
      readonly verifiedLocal: boolean;
      readonly notice: string;
    }
  | {
      readonly status: "auto";
      readonly voice: SystemVoiceDescriptor | undefined;
      readonly verifiedLocal: boolean;
    };

/** Clamps any playback rate into the supported 0.75x to 2x range. */
export function clampReadAloudSpeed(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_READ_ALOUD_SPEED;
  const clamped = Math.min(READ_ALOUD_MAX_SPEED, Math.max(READ_ALOUD_MIN_SPEED, value));
  return Math.round(clamped * 100) / 100;
}

/** Displays a speed with the multiplication sign and no trailing zeros. */
export function formatReadAloudSpeed(speed: number): string {
  const clamped = clampReadAloudSpeed(speed);
  return `${String(clamped)}×`;
}

const DEFAULT_SENTENCE_MAX_CHARS = 400;
const ABBREVIATIONS = new Set([
  "dr",
  "mr",
  "mrs",
  "ms",
  "prof",
  "sr",
  "jr",
  "vs",
  "etc",
  "eg",
  "ie",
  "e.g",
  "i.e",
  "ca",
  "kl",
  "nr",
  "stk",
  "bl.a",
  "f.eks",
  "m.m",
  "osv",
]);

/**
 * Splits text into speakable sentence pieces so native speech synthesis can
 * start promptly, keep pieces bounded, and resume cleanly from the current
 * sentence boundary when paused without dropping or repeating earlier text.
 */
export function readAloudSentences(
  text: string,
  maxCharacters: number = DEFAULT_SENTENCE_MAX_CHARS,
): ReadonlyArray<string> {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  const limit = Math.max(40, Math.floor(maxCharacters));
  const paragraphs = trimmed
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
  const sentences: Array<string> = [];
  for (const paragraph of paragraphs) {
    for (const sentence of splitParagraphSentences(paragraph)) {
      for (const bounded of boundSentence(sentence, limit)) {
        if (bounded.length > 0) sentences.push(bounded);
      }
    }
  }
  return sentences;
}

function splitParagraphSentences(paragraph: string): ReadonlyArray<string> {
  const collapsed = paragraph
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");
  if (collapsed.length === 0) return [];
  const result: Array<string> = [];
  let start = 0;
  for (let index = 0; index < collapsed.length; index += 1) {
    const ch = collapsed.charAt(index);
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    let end = index + 1;
    while (end < collapsed.length && /["')\]»”]/.test(collapsed.charAt(end))) {
      end += 1;
    }
    if (end < collapsed.length && !/\s/.test(collapsed.charAt(end))) continue;
    if (ch === "." && isAbbreviationOrNumericBoundary(collapsed, index)) continue;
    const candidate = collapsed.slice(start, end).trim();
    if (candidate.length > 0) result.push(candidate);
    while (end < collapsed.length && /\s/.test(collapsed.charAt(end))) end += 1;
    start = end;
    index = end - 1;
  }
  const tail = collapsed.slice(start).trim();
  if (tail.length > 0) result.push(tail);
  return result;
}

function isAbbreviationOrNumericBoundary(text: string, dotIndex: number): boolean {
  const lookback = text.slice(Math.max(0, dotIndex - 24), dotIndex);
  const nextChar = text.charAt(dotIndex + 1);
  // Decimal or version number like 0.75 or v1.2.
  if (/\d$/.test(lookback) && /^\d/.test(nextChar)) return true;
  // Numbered list item like "1. First".
  if (/(?:^|\s)\d{1,3}$/.test(lookback)) return true;
  // Ellipsis "..." stays attached until the last dot.
  if (nextChar === ".") return true;
  const wordMatch = lookback.match(/([A-Za-zÆØÅæøå]+(?:\.[A-Za-zÆØÅæøå]+)*)$/);
  if (wordMatch === null) return false;
  const word = wordMatch[1]?.toLowerCase() ?? "";
  if (word.length === 1) return true;
  return ABBREVIATIONS.has(word);
}

function boundSentence(sentence: string, maxCharacters: number): ReadonlyArray<string> {
  const parts: Array<string> = [];
  let rest = sentence.trim();
  while (rest.length > maxCharacters) {
    const window = rest.slice(0, maxCharacters);
    const clause = lastClauseBreak(window);
    const space = lastSpace(window);
    let cut = clause > maxCharacters * 0.4 ? clause : space;
    if (cut <= 0) {
      const last = window.charCodeAt(maxCharacters - 1);
      cut = last >= 0xd800 && last <= 0xdbff ? maxCharacters - 1 : maxCharacters;
    }
    const piece = rest.slice(0, cut).trim();
    if (piece.length > 0) parts.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}

function lastClauseBreak(window: string): number {
  let cut = -1;
  for (const match of window.matchAll(/[;:,—–](?=\s)/g)) cut = match.index + 1;
  return cut;
}

function lastSpace(window: string): number {
  for (let index = window.length - 1; index > 0; index -= 1) {
    if (/\s/.test(window.charAt(index))) return index;
  }
  return -1;
}

const DEFAULT_BRIEF_MAX_CHARS = 420;
const DEFAULT_BRIEF_MAX_SENTENCES = 4;

const FENCE_OPEN = /^\s*(```|~~~)/;
const DIFF_START =
  /^(?:diff --git\b|index [0-9a-f]{7,}\.\.[0-9a-f]{7,}|---\s+[ab]\/|\+\+\+\s+[ab]\/|@@\s+-\d+)/;
const DIFF_HUNK_LINE = /^[+-](?!\s+[A-ZÆØÅa-zæøå])|^[+-]{3}\s/;
const STACK_FRAME = /^\s*at\s+\S+(?:\s+\([^)]+:\d+(?::\d+)?\)|\s+\S+:\d+:\d+)\s*$/;
const JSON_NOISE = /^\s*(?:[{}[\]],?|"[^"]+"\s*:\s*.+)\s*$/;
const SHELL_NOISE = /^\s*(?:\$\s+\S.*|>\s*\$\s+\S.*|(?:Command\s+)?[Ee]xit code:?\s*\d+)\s*$/;
const TABLE_RULE = /^\s*\|?[\s:-]+\|[\s|:-]*$/;
const HORIZONTAL_RULE = /^\s*(?:[-*_]\s*){3,}$/;
const SENSITIVE_LINE =
  /(?:\[redacted\]|\b(?:password|passphrase|secret|client_secret|private[_ ]?key|one[- ]time code|verification code|otp|pin|cvv|card number|recovery key|signing secret)\s*[=:]|\b(?:enter|paste|provide|approve)\s+(?:your\s+)?(?:password|secret|token|api key|one[- ]time code|passphrase)\b)/i;
const BARE_URL = /\b(?:https?|file|mailto|wss?):\/\/[^\s<>()]+|\bmailto:[^\s<>()]+/gi;
const HEADING_MARK = /^\s{0,3}#{1,6}\s+/;
const QUOTE_MARK = /^\s*>\s?/;
const LIST_MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
const ITALIC_MARK =
  /(?<![\p{L}\p{N}_*])([*_])(?![\s*_])((?:(?!\1)[^`])*)(?<!\s)\1(?![\p{L}\p{N}_*])/gu;

export interface BriefSpokenReplyOptions {
  readonly outcome?: ReadAloudTurnOutcome | undefined;
  readonly maxCharacters?: number | undefined;
  readonly maxSentences?: number | undefined;
}

/**
 * Turns a reply into a short spoken progress update without calling a model or
 * storing synthetic text. Code blocks, unified diffs, raw URLs, tool noise, and
 * secret-shaped or sensitive card lines are left on screen rather than read
 * aloud; prose in Norwegian or English and technical names in prose stay clear.
 */
export function briefSpokenReply(text: string, options: BriefSpokenReplyOptions = {}): string {
  const maxCharacters = Math.max(80, Math.floor(options.maxCharacters ?? DEFAULT_BRIEF_MAX_CHARS));
  const maxSentences = Math.max(1, Math.floor(options.maxSentences ?? DEFAULT_BRIEF_MAX_SENTENCES));
  const redacted = redactSecretsAndPrivateKeys(text);
  const lines = redacted.split(/\r?\n/);

  const kept: Array<string> = [];
  let inFence: string | undefined;
  let inDiff = false;

  for (const rawLine of lines) {
    const fenceMatch = rawLine.match(FENCE_OPEN);
    if (fenceMatch !== null) {
      const marker = fenceMatch[1];
      if (inFence === undefined) {
        inFence = marker;
      } else if (marker === inFence) {
        inFence = undefined;
      }
      continue;
    }
    if (inFence !== undefined) continue;

    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      inDiff = false;
      if (kept.length > 0 && kept.at(-1) !== "") kept.push("");
      continue;
    }
    if (DIFF_START.test(trimmed)) {
      inDiff = true;
      continue;
    }
    if (inDiff) {
      if (DIFF_HUNK_LINE.test(rawLine) || rawLine.startsWith(" ") || rawLine.startsWith("\\")) {
        continue;
      }
      inDiff = false;
    }
    if (
      STACK_FRAME.test(rawLine) ||
      JSON_NOISE.test(rawLine) ||
      SHELL_NOISE.test(rawLine) ||
      TABLE_RULE.test(rawLine) ||
      HORIZONTAL_RULE.test(rawLine) ||
      SENSITIVE_LINE.test(rawLine)
    ) {
      continue;
    }

    const cleaned = cleanProseLine(rawLine);
    if (cleaned.length === 0 || SENSITIVE_LINE.test(cleaned)) continue;
    kept.push(cleaned);
  }

  const prose = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (prose.length === 0) {
    if (options.outcome === "failed") {
      return "The reply failed with technical output. Open the thread to inspect it.";
    }
    if (options.outcome === "interrupted" || options.outcome === "cancelled") {
      return "The reply stopped with technical output. Open the thread to inspect it.";
    }
    return "This reply has only code, links, or sensitive details. Open the thread to read it.";
  }

  const sentences = readAloudSentences(prose, maxCharacters);
  const chosen: Array<string> = [];
  let total = 0;
  for (const sentence of sentences) {
    if (chosen.length >= maxSentences) break;
    const nextLength = chosen.length === 0 ? sentence.length : total + 1 + sentence.length;
    if (chosen.length > 0 && nextLength > maxCharacters) break;
    if (chosen.length === 0 && sentence.length > maxCharacters) {
      chosen.push(trimWithEllipsis(sentence, maxCharacters));
      break;
    }
    chosen.push(sentence);
    total = nextLength;
  }
  return chosen.join(" ");
}

/**
 * Single-pass O(n) stripper for Markdown images `![alt](url)` and links
 * `[label](url)` so adversarial inputs like tens of thousands of `[` never
 * trigger quadratic scanning.
 */
function stripMarkdownLinksAndImages(line: string): string {
  if (!line.includes("[")) return line;
  const out: Array<string> = [];
  let i = 0;
  const len = line.length;
  // Monotone lookahead caches guarantee every indexOf scan advances forward at
  // most once across the entire line, keeping worst-case complexity strictly O(n).
  let cachedCloseBracket = -2;
  let cachedInnerBracket = -2;
  let cachedCloseParen = -2;

  while (i < len) {
    const isImage = line.charCodeAt(i) === 33 && i + 1 < len && line.charCodeAt(i + 1) === 91; // ![
    const isLink = line.charCodeAt(i) === 91; // [
    if (!isImage && !isLink) {
      if (cachedInnerBracket !== -1 && cachedInnerBracket <= i) {
        cachedInnerBracket = line.indexOf("[", i + 1);
      }
      const nextBracket = cachedInnerBracket;
      if (nextBracket === -1) {
        out.push(line.slice(i));
        break;
      }
      const endSlice =
        nextBracket > i && line.charCodeAt(nextBracket - 1) === 33 ? nextBracket - 1 : nextBracket;
      out.push(line.slice(i, endSlice));
      i = endSlice;
      continue;
    }
    const labelStart = isImage ? i + 2 : i + 1;
    if (cachedCloseBracket !== -1 && cachedCloseBracket < labelStart) {
      cachedCloseBracket = line.indexOf("]", labelStart);
    }
    const closeBracket = cachedCloseBracket;
    if (closeBracket === -1) {
      out.push(line.slice(i));
      break;
    }
    if (cachedInnerBracket !== -1 && cachedInnerBracket < labelStart) {
      cachedInnerBracket = line.indexOf("[", labelStart);
    }
    const innerBracket = cachedInnerBracket;
    if (innerBracket !== -1 && innerBracket < closeBracket) {
      const nextStart =
        innerBracket > labelStart && line.charCodeAt(innerBracket - 1) === 33
          ? innerBracket - 1
          : innerBracket;
      out.push(line.slice(i, nextStart));
      i = nextStart;
      continue;
    }
    if (closeBracket + 1 >= len || line.charCodeAt(closeBracket + 1) !== 40) {
      out.push(line.slice(i, closeBracket + 1));
      i = closeBracket + 1;
      continue;
    }
    if (cachedCloseParen !== -1 && cachedCloseParen < closeBracket + 2) {
      cachedCloseParen = line.indexOf(")", closeBracket + 2);
    }
    const closeParen = cachedCloseParen;
    if (closeParen === -1) {
      out.push(line.slice(i));
      break;
    }
    if (!isImage) {
      const label = line.slice(labelStart, closeBracket).trim();
      if (label.length > 0) {
        BARE_URL.lastIndex = 0;
        if (!BARE_URL.test(label)) out.push(label);
      }
    }
    i = closeParen + 1;
  }
  return out.join("");
}

function cleanProseLine(rawLine: string): string {
  const isHeading = HEADING_MARK.test(rawLine);
  const withoutLinks = stripMarkdownLinksAndImages(rawLine);
  // Reset stateful global regex before replace.
  BARE_URL.lastIndex = 0;
  const withoutUrls = withoutLinks.replace(BARE_URL, "");
  const stripped = withoutUrls
    .replace(HEADING_MARK, "")
    .replace(QUOTE_MARK, "")
    .replace(LIST_MARK, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(ITALIC_MARK, "$2")
    .replace(/`([^`]*)`/g, (_full, code: string) => {
      const inner = code.trim();
      BARE_URL.lastIndex = 0;
      return BARE_URL.test(inner) ? "" : inner;
    })
    .replace(/\s*\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  // Drop lines reduced purely to punctuation after stripping URLs/markup.
  if (!/[\p{L}\p{N}]/u.test(stripped)) return "";
  if (isHeading && !/[.!?]$/.test(stripped)) return `${stripped}.`;
  return stripped;
}

function trimWithEllipsis(text: string, maxCharacters: number): string {
  const budget = Math.max(10, maxCharacters - 1);
  if (text.length <= maxCharacters) return text;
  const window = text.slice(0, budget);
  const space = lastSpace(window);
  const cut = space > budget * 0.5 ? space : budget;
  return `${text.slice(0, cut).trimEnd()}…`;
}

/** Canonical primary language tag, grouping Norwegian Bokmål/Nynorsk/generic `no`. */
function primaryLanguage(tag: string): string {
  const base = tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  if (base === "nb" || base === "nn") return "no";
  return base;
}

function normalizedLocale(tag: string): string {
  return tag.trim().toLowerCase().replaceAll("_", "-");
}

/**
 * Formats a voice name with its language/region and an honest locality tag.
 * Only voices with `localService === true` are ever labelled as on this computer.
 */
export function formatSystemVoiceLabel(voice: SystemVoiceDescriptor): string {
  const region = formatLanguageAndRegion(voice.lang);
  const locality = voice.localService ? "on this computer" : "system network voice";
  return `${voice.name} · ${region} (${locality})`;
}

export function formatLanguageAndRegion(tag: string): string {
  const normalized = tag.trim().replaceAll("_", "-");
  if (normalized.length === 0) return "System language";
  try {
    const locale = new Intl.Locale(normalized);
    const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
    const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
    const language = languageNames.of(locale.language) ?? locale.language;
    const region = locale.region === undefined ? undefined : regionNames.of(locale.region);
    return region === undefined ? language : `${language} (${region})`;
  } catch {
    return normalized;
  }
}

/**
 * Orders voices for the Settings picker: preferred language first, then
 * verified local voices before network system voices, then language and name.
 */
export function sortSystemVoices(
  voices: ReadonlyArray<SystemVoiceDescriptor>,
  preferredLocale: string | undefined,
): ReadonlyArray<SystemVoiceDescriptor> {
  const preferredPrimary =
    preferredLocale === undefined ? undefined : primaryLanguage(preferredLocale);
  return [...voices].sort((a, b) => {
    const aPreferred =
      preferredPrimary !== undefined && primaryLanguage(a.lang) === preferredPrimary;
    const bPreferred =
      preferredPrimary !== undefined && primaryLanguage(b.lang) === preferredPrimary;
    if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
    if (a.localService !== b.localService) return a.localService ? -1 : 1;
    const langCmp = formatLanguageAndRegion(a.lang).localeCompare(formatLanguageAndRegion(b.lang));
    if (langCmp !== 0) return langCmp;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Resolves the active system voice from available platform voices, a saved
 * preference, and the current locale. Never labels a network voice as local,
 * and never falls back to a cloud provider.
 */
export function resolveSystemVoice(
  voices: ReadonlyArray<SystemVoiceDescriptor>,
  saved: SavedSystemVoice | undefined,
  preferredLocale: string | undefined,
): SystemVoiceResolution {
  if (saved !== undefined) {
    const exact = voices.find((voice) => voice.voiceURI === saved.voiceURI);
    const matched =
      exact ??
      voices.find(
        (voice) =>
          voice.name === saved.name &&
          normalizedLocale(voice.lang) === normalizedLocale(saved.lang) &&
          (!saved.localService || voice.localService),
      );
    if (matched !== undefined) {
      return {
        status: "matched",
        voice: matched,
        verifiedLocal: matched.localService === true,
      };
    }
    const fallback = pickAutomaticSystemVoice(voices, preferredLocale);
    const notice =
      fallback === undefined
        ? `Saved voice “${saved.name}” is unavailable right now and no system voice is ready.`
        : `Saved voice “${saved.name}” is unavailable right now, so ${fallback.name} (${
            fallback.localService ? "on this computer" : "system network voice"
          }) is used.`;
    return {
      status: "missing",
      saved,
      fallback,
      verifiedLocal: fallback?.localService === true,
      notice,
    };
  }
  const auto = pickAutomaticSystemVoice(voices, preferredLocale);
  return {
    status: "auto",
    voice: auto,
    verifiedLocal: auto?.localService === true,
  };
}

function pickAutomaticSystemVoice(
  voices: ReadonlyArray<SystemVoiceDescriptor>,
  preferredLocale: string | undefined,
): SystemVoiceDescriptor | undefined {
  if (voices.length === 0) return undefined;
  const local = voices.filter((voice) => voice.localService);
  const pool = local.length > 0 ? local : voices;

  if (preferredLocale !== undefined && preferredLocale.trim().length > 0) {
    const targetExact = normalizedLocale(preferredLocale);
    const exactMatch = pool.find((voice) => normalizedLocale(voice.lang) === targetExact);
    if (exactMatch !== undefined) return exactMatch;

    const targetPrimary = primaryLanguage(preferredLocale);
    const primaryMatch = pool.find((voice) => primaryLanguage(voice.lang) === targetPrimary);
    if (primaryMatch !== undefined) return primaryMatch;
  }

  const defaultInPool = pool.find((voice) => voice.default === true);
  if (defaultInPool !== undefined) return defaultInPool;
  return pool[0];
}

/** Fixed, offline sample text matching the chosen voice's language. */
export function sampleTextForLanguage(lang: string | undefined): string {
  if (lang !== undefined && primaryLanguage(lang) === "no") {
    return "Dette er en prøve på stemmen til opplesing i Octant.";
  }
  return "This is a sample of the voice for reading replies aloud in Octant.";
}
