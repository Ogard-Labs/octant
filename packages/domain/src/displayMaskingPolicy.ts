import { parseNetworkAddress } from "./safeNetworkPolicy";
import { secretGuardMatches } from "./secretGuardPolicy";
import { SECRET_SHAPED } from "./secretShapedTextPolicy";

/** Half-open UTF-16 offsets in the exact string supplied by the caller. */
export type DisplayMaskSpan = readonly [start: number, end: number];

export interface DisplayMaskOptions {
  readonly enabled: boolean;
  /** The caller knows the entire field is sensitive, even if it looks ordinary. */
  readonly sensitiveField?: "account" | "billing" | "host" | "secret";
  /** Profile names and account logins already available to the local caller. */
  readonly identities?: ReadonlyArray<string>;
}

// One complete logical display value. Bound both the shape scan and the work
// of searching it once per literal. A skipped suffix could expose a secret.
const MAX_TEXT_LENGTH = 128 * 1024;
const MAX_LITERAL_SCAN = 16 * 1024 * 1024;
// Identities compile to case-insensitive literals. Host forms use indexOf.
const MAX_IDENTITIES = 256;
const MAX_IDENTITY_LENGTH = 512;
const MAX_LITERALS = 4096;

function exceedsBudget(
  text: string,
  identities: ReadonlyArray<string>,
  forms: ReadonlyArray<string>,
): boolean {
  const count = identities.length + forms.length;
  return (
    text.length > MAX_TEXT_LENGTH ||
    count > MAX_LITERALS ||
    count * text.length > MAX_LITERAL_SCAN ||
    identities.length > MAX_IDENTITIES ||
    identities.some((value) => value.length > MAX_IDENTITY_LENGTH) ||
    forms.reduce((size, form) => size + form.length, 0) > MAX_LITERAL_SCAN ||
    // The guard's variable-width header lookbehinds rescan preceding whitespace.
    /\s{257}/u.test(text)
  );
}

// A separate cursor matters because other callers also use SECRET_SHAPED.test().
const CREDENTIAL = new RegExp(SECRET_SHAPED.source, SECRET_SHAPED.flags);
// Quoted configuration values can contain spaces and escaped quotes. Keep an
// unfinished quoted value hidden through the end of its line.
const ASSIGNMENT =
  /(?:password|passwd|secret|private[_-]?key|secret[_-]?access[_-]?key|api[_-]?key|token|authorization)["']?[ \t]*[:=][ \t]*(?:"(?:\\[^\r\n]|[^"\\\r\n])*"?|'(?:\\[^\r\n]|[^'\\\r\n])*'?|\S+)/giu;
const HOME_USER =
  /(?<=[/\\](?:Users|home)[/\\])(?:[\p{L}\p{M}\p{N}._%+ -]+(?=[/\\])|[^/\\\s"'<>]+)/giu;
const CURRENCY = String.raw`(?:USD|EUR|GBP|NOK|SEK|DKK|CAD|AUD|JPY)\b`;
const AMOUNT = String.raw`\d+(?:[.,]\d+)*`;
const COST = new RegExp(
  String.raw`(?:[$€£¥]|\b${CURRENCY})[ \t]*${AMOUNT}|(?<![\d.,])${AMOUNT}[ \t]*${CURRENCY}`,
  "giu",
);

const LABEL = String.raw`[\p{L}\p{M}\p{N}_-]+`;
const HOST = String.raw`(?:\[[\w:.%-]+\]|${LABEL}(?:\.${LABEL})*)`;
const LOCAL_PART = String.raw`[\p{L}\p{M}\p{N}._%+!#$&'*^~|-]`;
const USER_AT_HOST = new RegExp(String.raw`(?<!${LOCAL_PART})${LOCAL_PART}+@(${HOST})`, "giu");
const URL_HOST = new RegExp(String.raw`(?<=://)(?:[^\s/?#@]+@)?${HOST}`, "giu");
const EXPLICIT_HOST = new RegExp(
  String.raw`(?<=\bssh[ \t]+(?:-p[ \t]+\d{1,5}[ \t]+)?|\bhost(?:name)?[ \t]*[:=][ \t]*)(?!-)${HOST}`,
  "giu",
);
// A dotted identifier alone is weak evidence in source code and filenames.
// URLs, SSH targets and structured host fields need no recognized suffix.
const HOST_SUFFIX =
  /\.(?:local|localhost|localdomain|lan|internal|corp|home|arpa|example|test|invalid|com|net|org|io|dev|app|cloud|co|ai|edu|gov|no|uk|de|fr|se|dk)$/iu;
// Only try once per label, including on a long undotted line.
const DOTTED_NAME = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}_-])${LABEL}(?:\.${LABEL})+`, "gu");
const IPV4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?!\w|\.\d)/gu;
const IPV6 = /(?<!\w)[\da-f]{0,4}:[\da-f]{0,4}:[\da-f:.]*(?:%[\w.-]+)?/giu;

function addNetworkMatches(text: string, spans: DisplayMaskSpan[]): void {
  for (const match of text.matchAll(USER_AT_HOST)) {
    const host = match[1] ?? "";
    // Leave package@1.2.3 alone, but cover user@192.0.2.1.
    if (/^[\d.]+$/u.test(host) && parseNetworkAddress(host) === undefined) continue;
    spans.push([match.index, match.index + match[0].length]);
  }
  for (const match of text.matchAll(DOTTED_NAME)) {
    const name = match[0];
    if (HOST_SUFFIX.test(name)) spans.push([match.index, match.index + name.length]);
  }
  for (const match of text.matchAll(IPV4)) {
    if (parseNetworkAddress(match[0]) !== undefined) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  for (const match of text.matchAll(IPV6)) {
    const address = match[0].endsWith(".") ? match[0].slice(0, -1) : match[0];
    const bare = address.split("%", 1)[0] ?? "";
    if (bare.length <= 45 && parseNetworkAddress(bare) !== undefined) {
      spans.push([match.index, match.index + address.length]);
    }
  }
}

/**
 * Display only. Never substitute the result into prompts, files or stored data.
 * Runs all rules against the original, then unions touching or overlapping
 * matches so a partial match cannot obscure a longer one from another rule.
 */
export function displayMaskSpans(
  text: string,
  options?: DisplayMaskOptions,
): ReadonlyArray<DisplayMaskSpan> {
  return hostDisplayMaskSpans(text, [], options);
}

function replaceSpans(text: string, spans: ReadonlyArray<DisplayMaskSpan>): string {
  if (spans.length === 0) return text;
  let result = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    result += text.slice(cursor, start) + "••••";
    cursor = end;
  }
  return result + text.slice(cursor);
}

/** Project one complete value for display. Keep the original for every other use. */
export function displayText(text: string, options?: DisplayMaskOptions): string {
  return replaceSpans(text, displayMaskSpans(text, options));
}

/** Labels can collapse whitespace. Match both forms before hiding any part of
 * a longer match, and keep the caller's original whitespace for presentation. */
export function displayLabelMaskSpans(
  text: string,
  options?: DisplayMaskOptions,
): ReadonlyArray<DisplayMaskSpan> {
  if (!options?.enabled) return [];
  const original = displayMaskSpans(text, options);
  if (original[0]?.[0] === 0 && original[0][1] === text.length) return original;
  const line = text.replace(/\s+/g, " ");
  if (line === text) return original;
  const folded = displayMaskSpans(line, options);
  if (folded.length === 0) return original;

  // Each run of whitespace occupies one UTF-16 unit in the folded label.
  const offsets = [0];
  for (const match of text.matchAll(/\s+|\S/g)) offsets.push(match.index + match[0].length);
  const spans = [...original];
  for (const [start, end] of folded) {
    spans.push([offsets[start] ?? 0, offsets[end] ?? text.length]);
  }
  return mergeSpans(spans);
}

export function displayLabelText(text: string, options?: DisplayMaskOptions): string {
  return replaceSpans(text, displayLabelMaskSpans(text, options));
}

/** Host only. A display copy made with known forms must never default to passing them through. */
export function maskedHostDisplayText(
  text: string,
  hostSecretForms: ReadonlyArray<string>,
): string {
  return replaceSpans(text, hostDisplayMaskSpans(text, hostSecretForms, { enabled: true }));
}

/**
 * Run only where the forms are already held. Keep them separate from display
 * options so neither values nor encodings travel with a client preference.
 */
export function hostDisplayMaskSpans(
  text: string,
  hostSecretForms: ReadonlyArray<string>,
  options?: DisplayMaskOptions,
): ReadonlyArray<DisplayMaskSpan> {
  if (options?.enabled !== true || text.length === 0) return [];
  const { identities = [] } = options;
  if (options.sensitiveField !== undefined || exceedsBudget(text, identities, hostSecretForms)) {
    return [[0, text.length]];
  }
  const spans = [...secretGuardMatches(text, [], [...new Set(hostSecretForms)])];
  for (const pattern of [
    CREDENTIAL,
    ASSIGNMENT,
    HOME_USER,
    URL_HOST,
    EXPLICIT_HOST,
    /\blocalhost\b/giu,
    COST,
  ]) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  addNetworkMatches(text, spans);
  for (const identity of new Set(identities)) {
    const literal = identity.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    if (!literal) continue;
    // Look ahead so a repeated name can overlap itself ("A B A B A").
    const name = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?=(${literal})(?![\p{L}\p{N}_]))`, "giu");
    for (const match of text.matchAll(name)) {
      if (match[1]) spans.push([match.index, match.index + match[1].length]);
    }
  }

  return mergeSpans(spans);
}

function mergeSpans(spans: DisplayMaskSpan[]): ReadonlyArray<DisplayMaskSpan> {
  spans.sort(([left], [right]) => left - right);
  const merged: DisplayMaskSpan[] = [];
  for (const [start, end] of spans) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) {
      merged[merged.length - 1] = [last[0], Math.max(last[1], end)];
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}
