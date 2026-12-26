import { afterEach, describe, expect, it } from "vitest";
import { datesFor, languageForPhone, parseLanguageChoice } from "./languages";
import { routineScheduleLabel } from "@octant/domain/routine-presentation";
import {
  pluralForm,
  speak,
  spokenLabels,
  t,
  tNumber,
  tParts,
  tSense,
  tShared,
  tSpan,
} from "./translate";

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

  it("tell apart what English calls by one word", () => {
    expect(tSense("Open", "state")).toBe("Open");
    speak("nb", { Open: "Åpne", "Open (state)": "Åpen" });
    expect([t("Open"), tSense("Open", "state"), tSense("Open", "door")]).toEqual([
      "Åpne",
      "Åpen",
      "Open",
    ]);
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
    expect(tShared("3 of 5")).toBe("3 av 5");
  });

  it("takes a figure or a span where a short phrase holds one, and nothing else", () => {
    speak("nb", { "Worked for {0}": "Jobbet i {0}", "↑ {0} in": "↑ {0} inn", "{0}m": "{0} min" });
    expect(tShared("Worked for 5m")).toBe("Jobbet i 5 min");
    expect(tShared("↑ 41.2K in")).toBe("↑ 41.2K inn");
    expect(tShared("Worked for Ada")).toBe("Worked for Ada");
  });

  it("is translated sentence by sentence where it is made of several", () => {
    speak("nb", {
      "The thread could not be forked.": "Tråden kunne ikke forgrenes.",
      "The host returned an invalid response.": "Datamaskinen svarte noe ugyldig.",
    });
    expect(tShared("The thread could not be forked. The host returned an invalid response.")).toBe(
      "Tråden kunne ikke forgrenes. Datamaskinen svarte noe ugyldig.",
    );
    expect(tShared("The thread could not be forked. exit 128")).toBe(
      "The thread could not be forked. exit 128",
    );
  });

  it("has the shared words inside it translated too", () => {
    speak("nb", {
      "1 minute": "1 minutt",
      "{0} minutes": "{0} minutter",
      "Nothing has come back for {0}.": "Ingenting har kommet på {0}.",
      "Full access": "Full tilgang",
      shell: "skall",
    });
    expect(tShared("Nothing has come back for 12 minutes.")).toBe(
      "Ingenting har kommet på 12 minutter.",
    );
    expect(tParts("Full access · shell, git")).toBe("Full tilgang · skall, git");
  });
});

describe("a shared label", () => {
  it("writes a short span with the language's own units", () => {
    expect(["now", "9m", "2h 5m", "", "Tuesday"].map(tSpan)).toEqual([
      "now",
      "9m",
      "2h 5m",
      "",
      "Tuesday",
    ]);
    speak("nb", { now: "nå", "{0}h": "{0} t", "{0}m": "{0} min" });
    expect(["now", "2h 5m"].map(tSpan)).toEqual(["nå", "2 t 5 min"]);
  });

  it("builds a schedule from the language's words", () => {
    const trigger = {
      kind: "weekly-local",
      weekdays: [1, 3],
      localTime: "09:00",
      timeZone: "Europe/Oslo",
    } as const;
    expect(routineScheduleLabel(trigger as never, spokenLabels())).toBe(
      "Weekly on Mon, Wed at 9:00",
    );
    speak("nb", {
      "{0} at {1}": "{0} kl. {1}",
      "Weekly on {0}": "Hver uke {0}",
      Mon: "man",
      Wed: "ons",
    });
    expect(routineScheduleLabel(trigger as never, spokenLabels())).toBe(
      "Hver uke man, ons kl. 9:00",
    );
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

  it("keeps the phone's own dates and clock while the app speaks its first language", () => {
    expect(datesFor("nb", ["nn-NO", "en-NO"])).toBeUndefined();
    expect(datesFor("en", ["en-NO"])).toBeUndefined();
    expect(datesFor("en", [])).toBeUndefined();
  });

  it("writes dates in the language spoken, in the phone's region, when that is another", () => {
    expect(datesFor("en", ["fi-FI"])).toBe("en-FI");
    expect(datesFor("en", ["nb-NO"])).toBe("en-NO");
    expect(datesFor("en", ["zh-Hant-TW"])).toBe("en-TW");
    expect(datesFor("sv", ["fi-FI", "sv-FI"])).toBe("sv-FI");
    expect(datesFor("pt-BR", ["en-US"])).toBe("pt-BR");
    expect(datesFor("en", ["fi"])).toBe("en-GB");
    for (const [tag, clock] of [
      ["en-NO", "13:00"],
      ["en-US", "1:00 PM"],
    ] as const) {
      const at = new Date(2026, 11, 28, 13).toLocaleTimeString(tag, { timeStyle: "short" });
      expect(at.replace(/\s/g, " ")).toBe(clock);
    }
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
