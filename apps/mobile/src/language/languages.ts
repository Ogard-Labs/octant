/**
 * The languages the phone's own words come in. English is written in the code;
 * each other one has a catalogue in `catalogs/`. A computer's words, an agent's
 * reply and what a person wrote are never translated.
 */
export const APP_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "nb", name: "Norsk bokmål" },
  { code: "sv", name: "Svenska" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
  { code: "pt-BR", name: "Português (Brasil)" },
  { code: "pl", name: "Polski" },
  { code: "ru", name: "Русский" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "zh-Hans", name: "简体中文" },
] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number]["code"];

/** Follow the phone's own language, or one the person chose. */
export type LanguageChoice = "phone" | AppLanguage;

export function isAppLanguage(value: unknown): value is AppLanguage {
  return APP_LANGUAGES.some((language) => language.code === value);
}

export function parseLanguageChoice(text: string | null): LanguageChoice {
  return isAppLanguage(text) ? text : "phone";
}

/** The first of the phone's languages, in the person's order, that the app has. */
export function languageForPhone(tags: ReadonlyArray<string>): AppLanguage {
  for (const tag of tags) {
    const [language = "", ...parts] = tag.replaceAll("_", "-").toLowerCase().split("-");
    // Norwegian Nynorsk readers get Bokmål before English.
    if (["nb", "nn", "no"].includes(language)) return "nb";
    if (language === "pt") return "pt-BR";
    if (language === "zh") {
      // Traditional Chinese is another script; the simplified one is no stand-in.
      if (parts.includes("hant") || (!parts.includes("hans") && hasTraditionalRegion(parts))) {
        continue;
      }
      return "zh-Hans";
    }
    if (isAppLanguage(language)) return language;
  }
  return "en";
}

/**
 * What dates and clock times are written in beside words in `spoken`. Nothing
 * while the phone's own first language is the one spoken: its region and clock
 * are the person's. Otherwise the spoken language as the phone's region writes
 * it, so an English sentence holds an English month and keeps a 24-hour clock.
 */
export function datesFor(spoken: AppLanguage, tags: ReadonlyArray<string>): string | undefined {
  const first = tags[0]?.replaceAll("_", "-") ?? "";
  if (first === "" || speaks(first, spoken)) return undefined;
  if (spoken.includes("-")) return spoken;
  const region = first
    .split("-")
    .slice(1)
    .find((part) => /^[A-Za-z]{2}$/.test(part));
  if (region !== undefined) return `${spoken}-${region.toUpperCase()}`;
  return spoken === "en" ? "en-GB" : spoken;
}

/** English is also what a language without a catalogue gets, so it is asked for by name. */
function speaks(tag: string, spoken: AppLanguage): boolean {
  return languageForPhone([tag]) === spoken && (spoken !== "en" || /^en(-|$)/i.test(tag));
}

function hasTraditionalRegion(parts: ReadonlyArray<string>): boolean {
  return parts.some((part) => ["tw", "hk", "mo"].includes(part));
}
