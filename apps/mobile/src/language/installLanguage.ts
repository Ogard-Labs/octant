import { catalogueFor } from "./catalogues";
import { loadLanguageChoice } from "./languageChoice";
import { datesFor, languageForPhone } from "./languages";
import { phoneLanguages } from "./phoneLanguages";
import { speak } from "./translate";

// Runs before the rest of the app loads, because many of its words are read
// once, as their file does.
const phones = phoneLanguages();
const choice = loadLanguageChoice();
const language = choice === "phone" ? languageForPhone(phones) : choice;
speak(language, catalogueFor(language), datesFor(language, phones));
