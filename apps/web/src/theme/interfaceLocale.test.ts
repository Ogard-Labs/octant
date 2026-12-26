import { describe, expect, it } from "vitest";
import { englishLocaleFor } from "./interfaceLocale";

const at = new Date("2026-12-26T14:05:00Z");
const words = (locale: string | undefined) =>
  new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(at);

describe("the locale of a date in the interface", () => {
  it("leaves an English system as it is", () => {
    expect(englishLocaleFor("en-US")).toBeUndefined();
    expect(englishLocaleFor("en-GB")).toBeUndefined();
  });

  it("spells the day and month in English on a computer set to another language", () => {
    expect(words("nb-NO")).toMatch(/lørdag/);
    expect(words(englishLocaleFor("nb-NO"))).toMatch(/^Saturday.* 26 December.* 14:05$/);
  });

  it("keeps the person's own clock", () => {
    expect(words(englishLocaleFor("es-MX"))).toMatch(/Saturday.*2:05/);
    expect(words(englishLocaleFor("ja-JP"))).toMatch(/Saturday.*14:05/);
  });
});
