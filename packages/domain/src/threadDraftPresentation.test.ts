import { describe, expect, it } from "vitest";
import { draftThreadModePresentation } from "./threadDraftPresentation";

describe("draftThreadModePresentation", () => {
  it.each(["chat", "work", "code"] as const)(
    "names a restored %s draft like any new thread",
    (mode) => {
      const presentation = draftThreadModePresentation(mode);
      expect(presentation.eyebrow).toBe("New thread");
      expect(presentation.composerPlaceholder).toBeTruthy();
    },
  );
});
