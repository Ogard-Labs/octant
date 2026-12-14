import { describe, expect, it } from "vitest";
import { MOBILE_KEYBOARD_SHORTCUTS, phonePlace, placeForShortcut } from "./keyboardShortcuts";

describe("mobile hardware keyboard shortcuts", () => {
  it("exposes navigation, composer, and inspector shortcuts for the system shortcut list", () => {
    const ids = MOBILE_KEYBOARD_SHORTCUTS.map((entry) => entry.id);
    expect(ids).toEqual([
      "new-thread",
      "search",
      "quick-open",
      "tab-home",
      "tab-threads",
      "tab-prs",
      "tab-inbox",
      "stop-turn",
      "toggle-inspector",
      "next-waiting-thread",
      "send",
    ]);
  });

  it("maps place shortcuts to shipped tab ids", () => {
    expect(placeForShortcut("tab-home")).toBe("home");
    expect(placeForShortcut("tab-threads")).toBe("threads");
    expect(placeForShortcut("tab-prs")).toBe("prs");
    expect(placeForShortcut("tab-inbox")).toBe("inbox");
    expect(placeForShortcut("new-thread")).toBeUndefined();
  });

  it("opens the thread list from the first place key on a phone, which has no overview", () => {
    expect(phonePlace("home")).toBe("threads");
    expect(phonePlace("inbox")).toBe("inbox");
  });
});
