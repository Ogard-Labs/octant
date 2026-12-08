import { describe, expect, it } from "vitest";
import { cleanLinkedPrompt } from "./linkedPromptPolicy";

describe("cleanLinkedPrompt", () => {
  it("removes and counts hidden characters, and keeps the joiners and selectors that draw an emoji", () => {
    const tagged = "Fix it\u{E0049}\u{E0047}\u{E004E}";
    expect(cleanLinkedPrompt(tagged)).toEqual({ text: "Fix it", removed: 3 });
    expect(cleanLinkedPrompt("a\u200Bb\u202Ec\u2066d\u00ADe\uFEFFf\u0007g\u200Eh\u2069")).toEqual({
      text: "abcdefgh",
      removed: 8,
    });
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(cleanLinkedPrompt(`Hi ${family}`)).toEqual({ text: `Hi ${family}`, removed: 0 });
    const tonedCoder = "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}";
    const tonedPair = "\u{1F9D1}\u{1F3FB}\u200D\u{1F91D}\u200D\u{1F9D1}\u{1F3FF}";
    const keycap = "1\uFE0F\u20E3";
    const pirateFlag = "\u{1F3F4}\u200D\u2620\uFE0F";
    expect(cleanLinkedPrompt(`${tonedCoder} ${tonedPair} ${keycap} ${pirateFlag}`)).toEqual({
      text: `${tonedCoder} ${tonedPair} ${keycap} ${pirateFlag}`,
      removed: 0,
    });
    expect(cleanLinkedPrompt("a\u200Db")).toEqual({ text: "ab", removed: 1 });
    expect(cleanLinkedPrompt("\u2764\uFE0F and x\uFE0F")).toEqual({
      text: "\u2764\uFE0F and x",
      removed: 1,
    });
  });

  it("removes and counts a selector after a digit unless a keycap follows", () => {
    expect(cleanLinkedPrompt("12\uFE0F3\u{E0101}4\uFE00")).toEqual({ text: "1234", removed: 3 });
    expect(cleanLinkedPrompt("#\uFE0F\u20E3 \u2764\uFE0F \u263A\uFE0E")).toEqual({
      text: "#\uFE0F\u20E3 \u2764\uFE0F \u263A\uFE0E",
      removed: 0,
    });
    expect(cleanLinkedPrompt("\u2764\uFE00\u2764\u{E0100}")).toEqual({
      text: "\u2764\u2764",
      removed: 2,
    });
  });

  it("keeps the joiner a Persian word or a Devanagari conjunct needs, and counts nothing", () => {
    const persian = "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645";
    const conjunct = "\u0915\u094D\u200D\u0937";
    expect(cleanLinkedPrompt(`${persian} ${conjunct}`)).toEqual({
      text: `${persian} ${conjunct}`,
      removed: 0,
    });
  });

  it("removes a run of joiners, joiners between Latin letters, and fillers that draw nothing", () => {
    expect(cleanLinkedPrompt("a\u200C\u200D\u200Cb c\u200Cd")).toEqual({
      text: "ab cd",
      removed: 4,
    });
    expect(cleanLinkedPrompt("\u0645\u200C\u200C\u062E e\u034Ff\u115F\u1160\u3164\uFFA0")).toEqual({
      text: "\u0645\u062E ef",
      removed: 7,
    });
  });

  it("keeps tabs and line breaks, and turns line separators into line breaks", () => {
    expect(cleanLinkedPrompt("one\ttwo\r\nthree\u2028four")).toEqual({
      text: "one\ttwo\r\nthree\nfour",
      removed: 0,
    });
  });

  it("leaves nothing of a prompt made only of hidden characters", () => {
    expect(cleanLinkedPrompt("\u200B\u{E0041}\u202E")).toEqual({ text: "", removed: 3 });
  });
});
