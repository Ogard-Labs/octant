import type { AppLanguage } from "./languages";

/** A phrase whose wording follows a count, where the language has more than one form. */
export interface PluralPhrase {
  readonly one?: string;
  readonly few?: string;
  readonly many?: string;
  readonly other: string;
}

/** English phrase, with `{0}` where a value goes in, to its translation. */
export type Catalogue = Readonly<Record<string, string | PluralPhrase>>;

type Value = string | number;

let language: AppLanguage = "en";
let catalogue: Catalogue | undefined;
let sharedPatterns: ReadonlyMap<string, ReadonlyArray<SharedPattern>> | undefined;

/**
 * Sets the language for as long as the app runs. The app starts again to
 * change it, so words read while a file loads stay in one language.
 */
export function speak(next: AppLanguage, words: Catalogue | undefined): void {
  language = next;
  catalogue = words;
  sharedPatterns = undefined;
}

export function spokenLanguage(): AppLanguage {
  return language;
}

/**
 * The phrase in the app's language: `t("Send")` or `` t`${count} files` ``.
 * A phrase without a translation stays in English.
 */
export function t(phrase: string | TemplateStringsArray, ...values: ReadonlyArray<Value>): string {
  const english = typeof phrase === "string" ? phrase : keyOf(phrase);
  const found = catalogue?.[english] ?? english;
  return fill(typeof found === "string" ? found : wordingFor(found, values), values);
}

/**
 * A sentence from a package that computers share, which the phone holds only as
 * finished English. Its translation is found by its wording; anything else, a
 * computer's own words among them, is returned as it came.
 */
export function tShared(sentence: string): string {
  if (catalogue === undefined) return sentence;
  const exact = catalogue[sentence];
  if (typeof exact === "string") return exact;
  sharedPatterns ??= patternsOf(catalogue);
  for (const bucket of [firstWord(sentence), ""]) {
    for (const pattern of sharedPatterns.get(bucket) ?? []) {
      const match = pattern.shape.exec(sentence);
      if (match === null) continue;
      const values = match.slice(1);
      return fill(
        typeof pattern.words === "string" ? pattern.words : wordingFor(pattern.words, values),
        values,
      );
    }
  }
  return sentence;
}

/** A whole number with the separators the app's language uses. */
export function tNumber(value: number): string {
  return value.toLocaleString(language);
}

function keyOf(parts: TemplateStringsArray): string {
  return parts.reduce((key, part, index) => `${key}{${index - 1}}${part}`);
}

function fill(words: string, values: ReadonlyArray<Value>): string {
  if (values.length === 0) return words;
  return words.replace(/\{(\d+)\}/g, (slot, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? slot : String(value);
  });
}

function wordingFor(words: PluralPhrase, values: ReadonlyArray<Value>): string {
  const count = values.map(countOf).find((value) => value !== undefined);
  return (count === undefined ? undefined : words[pluralForm(language, count)]) ?? words.other;
}

function countOf(value: Value): number | undefined {
  if (typeof value === "number") return value;
  const digits = value.replace(/[\s.,\u00a0\u202f]/g, "");
  return /^\d+$/.test(digits) ? Number(digits) : undefined;
}

/** Hermes has no plural rules of its own, so the ones these languages need are here. */
export function pluralForm(spoken: AppLanguage, count: number): keyof PluralPhrase {
  const units = count % 10;
  const tens = count % 100;
  const teen = tens >= 11 && tens <= 14;
  if (spoken === "pl") {
    if (count === 1) return "one";
    return units >= 2 && units <= 4 && !teen ? "few" : "many";
  }
  if (spoken === "ru") {
    if (units === 1 && !teen) return "one";
    return units >= 2 && units <= 4 && !teen ? "few" : "many";
  }
  if (spoken === "fr" || spoken === "pt-BR") return count === 0 || count === 1 ? "one" : "other";
  return count === 1 ? "one" : "other";
}

interface SharedPattern {
  readonly shape: RegExp;
  readonly words: string | PluralPhrase;
}

const SLOT = /\{\d+\}/;

function patternsOf(words: Catalogue): ReadonlyMap<string, ReadonlyArray<SharedPattern>> {
  const buckets = new Map<string, Array<SharedPattern>>();
  // The most wording first, so a short phrase never answers for a longer one.
  const phrases = Object.keys(words)
    .filter((phrase) => SLOT.test(phrase))
    .sort((left, right) => right.length - left.length);
  for (const phrase of phrases) {
    const translation = words[phrase];
    const literal = phrase.split(SLOT);
    // Too little wording to be sure the sentence is this one.
    if (translation === undefined || literal.join("").replace(/\P{L}/gu, "").length < 12) continue;
    const shape = new RegExp(
      `^${literal.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]+?)")}$`,
    );
    const bucket = firstWord(literal[0] ?? "");
    const held = buckets.get(bucket);
    if (held === undefined) buckets.set(bucket, [{ shape, words: translation }]);
    else held.push({ shape, words: translation });
  }
  return buckets;
}

/** The whole first word, or nothing where a value stands in or runs into it. */
function firstWord(sentence: string): string {
  return /^(\S+)\s/.exec(sentence)?.[1] ?? "";
}
