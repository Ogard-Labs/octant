import { File, Paths } from "expo-file-system";
import { parseLanguageChoice, type LanguageChoice } from "./languages";

// Read while the app loads, before any other file's words, so it is a plain
// file rather than secure storage. It holds nothing but a language.
const kept = () => new File(Paths.document, "language.v1.txt");

export function loadLanguageChoice(): LanguageChoice {
  try {
    const file = kept();
    return parseLanguageChoice(file.exists ? file.textSync().trim() : null);
  } catch {
    return "phone";
  }
}

export function saveLanguageChoice(choice: LanguageChoice): boolean {
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.writeSync(choice);
    return true;
  } catch {
    return false;
  }
}
