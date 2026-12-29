import { describe, expect, it } from "vitest";
import { MOBILE_KEYBOARD_SHORTCUTS, placeForShortcut } from "./keyboardShortcuts";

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

  it("names the shared summary in the keyboard shortcut list", () => {
    expect(MOBILE_KEYBOARD_SHORTCUTS.find((item) => item.id === "tab-home")?.title).toBe(
      "Overview",
    );
  });
});
