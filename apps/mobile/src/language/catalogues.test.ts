import { connectDeletionWords, connectTermsWords } from "@octant/client-runtime/connect-words";
import { NATIVE_HARNESS_APPROVAL_QUESTIONS } from "@octant/domain";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { catalogueFor } from "./catalogues";
import { APP_LANGUAGES } from "./languages";
import { speak, tShared, type PluralPhrase } from "./translate";

const translated = APP_LANGUAGES.filter(({ code }) => code !== "en");
const slots = (words: string) => [...new Set(words.match(/\{\d+\}/g) ?? [])].sort();
/** The words in brackets are links, each to the page that stands in its place. */
const links = (words: string) => (words.match(/\[[^\]]+\]/g) ?? []).length;
const forms = (words: string | PluralPhrase) =>
  typeof words === "string" ? [words] : Object.values(words).map(String);
/** How the languages say that somebody was designated. */
const DESIGNATION = /d[eé]signa|udpeg|utpek|utnevn|utnämn|zuweis|ernenn|wyznacz/i;

/** What the host answers about a coordinator's proposal nobody can approve now, or that is on hold. */
const HOST_REASONS = [
  "The thread that proposed this is gone.",
  "The coordinator that proposed this is archived.",
  "The coordinator that proposed this is marked Done.",
  "The thread that proposed this is no longer a coordinator.",
  "Its Project is closed to this coordinator now.",
  "Its folder is no longer approved in the Project.",
  "You removed this place from the coordinator.",
  "You removed this place from the coordinator before the work started.",
  "The device this work came from no longer has Full access, so it starts nothing outside the coordinator's own Project folder.",
  "You stopped the coordinator before the work started.",
  "The coordinator was marked Done before the work started.",
  "The coordinator was archived before the work started.",
];
const HOST_SOURCE = join(
  import.meta.dirname,
  "../../../server/src/coordinator/coordinatorService.ts",
);

afterEach(() => speak("en", undefined));

it("knows the host's reasons by the words the host writes", () => {
  const host = readFileSync(HOST_SOURCE, "utf8");
  expect(HOST_REASONS.filter((reason) => !host.includes(`"${reason}"`))).toEqual([]);
});

describe.each(translated)("the $name catalogue", ({ code }) => {
  const catalogue = catalogueFor(code) ?? {};

  it("keeps every value and link a phrase holds, and leaves none blank", () => {
    const broken = Object.entries(catalogue).filter(([phrase, words]) =>
      forms(words).some(
        (form) =>
          form.trim() === "" ||
          slots(form).join() !== slots(phrase).join() ||
          links(form) !== links(phrase),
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

  it("leaves no sentence in English of what signing in accepts and deleting an account takes", () => {
    speak(code, catalogue);
    for (const words of [connectTermsWords, connectDeletionWords]) {
      const english = words("https://connect.example.com");
      const said = tShared(english);
      expect(said).toContain("connect.example.com");
      expect(links(said)).toBe(links(english));
      expect(english.split(/(?<=\.) (?=[A-Z])/).filter((each) => said.includes(each))).toEqual([]);
    }
  });

  it("says why a coordinator's proposal waits, between the phone's own words", () => {
    speak(code, catalogue);
    for (const reason of HOST_REASONS) {
      for (const words of [
        `${reason} It can't be approved now, only declined.`,
        `On hold. ${reason} Resume it before you approve it.`,
      ]) {
        const said = tShared(words);
        expect(words.split(/(?<=\.) (?=[A-Z])/).filter((each) => said.includes(each))).toEqual([]);
      }
    }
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
