import { afterEach, describe, expect, it } from "vitest";
import { languageForPhone, parseLanguageChoice } from "./languages";
import { pluralForm, speak, t, tNumber, tShared } from "./translate";

afterEach(() => speak("en", undefined));

describe("the app's words", () => {
  it("are the English in the code until another language is set", () => {
    expect(t("Send")).toBe("Send");
    expect(t`${3} files changed`).toBe("3 files changed");
  });

  it("come from the catalogue, with each value where that language puts it", () => {
    speak("nb", { Send: "Send nå", "Moved {0} to {1}": "{1} har fått {0}" });
    expect(t("Send")).toBe("Send nå");
    expect(t`Moved ${"tråden"} to ${"Studio"}`).toBe("Studio har fått tråden");
  });

  it("stay in English where a phrase has no translation", () => {
    speak("nb", {});
    expect(t`Snoozed until ${"Monday"}`).toBe("Snoozed until Monday");
  });

  it("follow the count in a language with more than one plural", () => {
    speak("pl", {
      "{0} files": { one: "{0} plik", few: "{0} pliki", many: "{0} plików", other: "{0} pliku" },
    });
    expect([1, 3, 5, 12, 22].map((count) => t`${count} files`)).toEqual([
      "1 plik",
      "3 pliki",
      "5 plików",
      "12 plików",
      "22 pliki",
    ]);
    expect(t`${"1 022"} files`).toBe("1 022 pliki");
  });

  it("write a value as it is, even when it looks like a slot", () => {
    speak("nb", { "Open {0}": "Åpne {0}" });
    expect(t`Open ${"{0} $& notes"}`).toBe("Åpne {0} $& notes");
  });

  it("separate a number the way the language does", () => {
    expect(tNumber(12_345)).toBe("12,345");
    speak("de", {});
    expect(tNumber(12_345)).toBe("12.345");
  });
});

describe("a sentence a shared package wrote", () => {
  it("is found by its wording, its values kept", () => {
    speak("nb", {
      "The computer did not answer.": "Datamaskinen svarte ikke.",
      "{0} could not be reached just now.": "Fikk ikke kontakt med {0} akkurat nå.",
      "Update Octant on {0} to use this.": "Oppdater Octant på {0} for å bruke dette.",
    });
    expect(tShared("The computer did not answer.")).toBe("Datamaskinen svarte ikke.");
    expect(tShared("Studio Mac could not be reached just now.")).toBe(
      "Fikk ikke kontakt med Studio Mac akkurat nå.",
    );
    expect(tShared("Update Octant on Studio Mac to use this.")).toBe(
      "Oppdater Octant på Studio Mac for å bruke dette.",
    );
  });

  it("is left alone when nothing matches, a computer's own words among them", () => {
    speak("nb", { "{0} of {1}": "{0} av {1}" });
    expect(tShared("fatal: not a git repository")).toBe("fatal: not a git repository");
    expect(tShared("Head of Sales")).toBe("Head of Sales");
  });
});

describe("the phone's language", () => {
  it("is the first of its languages the app has", () => {
    expect(languageForPhone(["fi-FI", "sv-FI", "en-GB"])).toBe("sv");
    expect(languageForPhone(["no_NO"])).toBe("nb");
    expect(languageForPhone(["nn-NO"])).toBe("nb");
    expect(languageForPhone(["pt-PT"])).toBe("pt-BR");
    expect(languageForPhone(["fi-FI"])).toBe("en");
    expect(languageForPhone([])).toBe("en");
  });

  it("does not answer Traditional Chinese with the simplified script", () => {
    expect(languageForPhone(["zh-Hans-CN"])).toBe("zh-Hans");
    expect(languageForPhone(["zh-CN"])).toBe("zh-Hans");
    expect(languageForPhone(["zh-Hant-TW", "ja-JP"])).toBe("ja");
    expect(languageForPhone(["zh-HK"])).toBe("en");
  });

  it("is followed unless the person chose one the app has", () => {
    expect(parseLanguageChoice(null)).toBe("phone");
    expect(parseLanguageChoice("tlh")).toBe("phone");
    expect(parseLanguageChoice("ja")).toBe("ja");
  });

  it("counts by the rules of Polish and Russian", () => {
    expect([1, 2, 5, 11, 21, 22, 112].map((count) => pluralForm("ru", count))).toEqual([
      "one",
      "few",
      "many",
      "many",
      "one",
      "few",
      "many",
    ]);
    expect(pluralForm("pl", 21)).toBe("many");
    expect(pluralForm("fr", 0)).toBe("one");
    expect(pluralForm("de", 0)).toBe("other");
  });
});
