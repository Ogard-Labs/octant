import { NATIVE_HARNESS_APPROVAL_QUESTIONS } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { catalogueFor } from "./catalogues";
import { APP_LANGUAGES } from "./languages";
import type { PluralPhrase } from "./translate";

const translated = APP_LANGUAGES.filter(({ code }) => code !== "en");
const slots = (words: string) => [...new Set(words.match(/\{\d+\}/g) ?? [])].sort();
const forms = (words: string | PluralPhrase) =>
  typeof words === "string" ? [words] : Object.values(words).map(String);
/** How the languages say that somebody was designated. */
const DESIGNATION = /d[eé]signa|udpeg|utpek|utnevn|utnämn|zuweis|ernenn|wyznacz/i;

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

  it("has every title a request for approval can carry", () => {
    const known = new Set(Object.keys(catalogue));
    expect(NATIVE_HARNESS_APPROVAL_QUESTIONS.filter((phrase) => !known.has(phrase))).toEqual([]);
  });

  it("says a coordinator could not be changed, and never speaks of a designation", () => {
    expect(Object.keys(catalogue)).toContain("Could not update the coordinator on the computer.");
    expect(Object.keys(catalogue).filter((phrase) => /\bdesignat/i.test(phrase))).toEqual([]);
    const named = Object.entries(catalogue).filter(([phrase]) => /coordinator/i.test(phrase));
    expect(
      named.filter(([, words]) => forms(words).some((form) => DESIGNATION.test(form))),
    ).toEqual([]);
  });

  it("turns an automation on again, and never says it is armed", () => {
    expect(
      Object.keys(catalogue).filter((phrase) => /\b(re-?)?arm(s|ed|ing)?\b/i.test(phrase)),
    ).toEqual([]);
  });
});
