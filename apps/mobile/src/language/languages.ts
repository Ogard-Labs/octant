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

function hasTraditionalRegion(parts: ReadonlyArray<string>): boolean {
  return parts.some((part) => ["tw", "hk", "mo"].includes(part));
}
