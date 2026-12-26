import type { AppLanguage } from "./languages";
import type { Catalogue } from "./translate";

/** Each file is read only when its language is the one in use. */
const LOAD: Readonly<Record<Exclude<AppLanguage, "en">, () => Catalogue>> = {
  nb: () => require("./catalogs/nb.json") as Catalogue,
  sv: () => require("./catalogs/sv.json") as Catalogue,
  de: () => require("./catalogs/de.json") as Catalogue,
  es: () => require("./catalogs/es.json") as Catalogue,
  fr: () => require("./catalogs/fr.json") as Catalogue,
  "pt-BR": () => require("./catalogs/pt-BR.json") as Catalogue,
  pl: () => require("./catalogs/pl.json") as Catalogue,
  ru: () => require("./catalogs/ru.json") as Catalogue,
  ja: () => require("./catalogs/ja.json") as Catalogue,
  ko: () => require("./catalogs/ko.json") as Catalogue,
  "zh-Hans": () => require("./catalogs/zh-Hans.json") as Catalogue,
};

export function catalogueFor(language: AppLanguage): Catalogue | undefined {
  return language === "en" ? undefined : LOAD[language]();
}
