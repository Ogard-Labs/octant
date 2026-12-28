import { describe, expect, it } from "vitest";
import { catalogueFor } from "./catalogues";
import { APP_LANGUAGES } from "./languages";
import type { PluralPhrase } from "./translate";

const translated = APP_LANGUAGES.filter(({ code }) => code !== "en");
const slots = (words: string) => [...new Set(words.match(/\{\d+\}/g) ?? [])].sort();
const forms = (words: string | PluralPhrase) =>
  typeof words === "string" ? [words] : Object.values(words).map(String);

describe.each(translated)("the $name catalogue", ({ code }) => {
  const catalogue = catalogueFor(code) ?? {};

  it("keeps every value a phrase holds, and leaves none blank", () => {
    const broken = Object.entries(catalogue).filter(([phrase, words]) =>
      forms(words).some(
        (form) => form.trim() === "" || slots(form).join() !== slots(phrase).join(),
      ),
    );
    expect(broken).toEqual([]);
  });

  it("translates the phrases the other languages do", () => {
    const known = new Set(Object.keys(catalogue));
    const others = new Set(
      translated.flatMap((other) => Object.keys(catalogueFor(other.code) ?? {})),
    );
    expect([...others].filter((phrase) => !known.has(phrase))).toEqual([]);
  });

  it("says a coordinator could not be changed, and never speaks of a designation", () => {
    expect(Object.keys(catalogue)).toContain(
      "Work coordinator could not be changed on the computer.",
    );
    expect(Object.keys(catalogue).filter((phrase) => /\bdesignat/i.test(phrase))).toEqual([]);
  });

  it("turns an automation on again, and never says it is armed", () => {
    expect(
      Object.keys(catalogue).filter((phrase) => /\b(re-?)?arm(s|ed|ing)?\b/i.test(phrase)),
    ).toEqual([]);
  });
});
