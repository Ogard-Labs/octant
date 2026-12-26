import { parseLanguageChoice, type LanguageChoice } from "./languages";

const KEY = "octant.mobile.language.v1";

/** The language chosen on this phone (web/test stand-in). */
export function loadLanguageChoice(): LanguageChoice {
  try {
    return parseLanguageChoice(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return "phone";
  }
}

/** Whether the choice was kept, so the app only starts again for one that was. */
export function saveLanguageChoice(choice: LanguageChoice): boolean {
  try {
    globalThis.localStorage?.setItem(KEY, choice);
    return true;
  } catch {
    return false;
  }
}
