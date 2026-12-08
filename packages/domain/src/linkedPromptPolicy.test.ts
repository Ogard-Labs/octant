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
