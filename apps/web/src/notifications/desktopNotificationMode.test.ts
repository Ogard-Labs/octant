import { describe, expect, it } from "vitest";
import {
  desktopNotificationDelivery,
  readDesktopNotificationMode,
  readInAppNotices,
  writeDesktopNotificationMode,
  writeInAppNotices,
} from "./desktopNotificationMode";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

const finished = { reason: "turn-finished", threadId: "a" } as const;
const approval = { reason: "approval-required", threadId: "b" } as const;
const failed = { reason: "turn-failed", threadId: "c" } as const;
const limited = { reason: "usage-limited", threadId: "d" } as const;

describe("the Desktop notifications mode", () => {
  it("shows banners as today until the person chooses another mode, starts a browser client at Off, and remembers the choice on this device", () => {
    const storage = memoryStorage();
    expect(readDesktopNotificationMode(true, storage)).toBe("banner");
    expect(readDesktopNotificationMode(false, storage)).toBe("off");
    writeDesktopNotificationMode("banner-and-sound", storage);
    expect(readDesktopNotificationMode(true, storage)).toBe("banner-and-sound");
    expect(readDesktopNotificationMode(false, storage)).toBe("banner-and-sound");

    const unknown = memoryStorage();
    unknown.setItem("octant.notifications.desktop-mode.v1", "loud");
    expect(readDesktopNotificationMode(true, unknown)).toBe("banner");
    expect(readDesktopNotificationMode(false, unknown)).toBe("off");
    const refused = {
      getItem: () => {
        throw new DOMException("Access denied", "SecurityError");
      },
    };
    expect(readDesktopNotificationMode(true, refused)).toBe("banner");
  });

  it("banners every event in Banner mode, plays Octant's sounds and shows silent banners in Banner and sound, plays the sounds and shows nothing in Sound, and does nothing in Off", () => {
    const announced = [finished, approval, failed, limited];
    expect(desktopNotificationDelivery("banner", announced)).toEqual({
      banners: announced.map((item) => ({ item, silent: false })),
      notices: [],
      sounds: [],
    });
    expect(desktopNotificationDelivery("banner-and-sound", announced)).toEqual({
      banners: announced.map((item) => ({ item, silent: true })),
      notices: [],
      sounds: ["finished", "needs-you"],
    });
    expect(desktopNotificationDelivery("sound", announced)).toEqual({
      banners: [],
      notices: [],
      sounds: ["finished", "needs-you"],
    });
    expect(desktopNotificationDelivery("off", announced)).toEqual({
      banners: [],
      notices: [],
      sounds: [],
    });
  });

  it("plays the finished sound for a finished turn and the needs-you sound for anything else, each once, whether or not the window is focused", () => {
    for (const windowFocused of [true, false]) {
      expect(
        desktopNotificationDelivery("sound", [finished, { ...finished, threadId: "e" }], {
          windowFocused,
        }).sounds,
      ).toEqual(["finished"]);
      expect(
        desktopNotificationDelivery("sound", [approval, failed, limited], { windowFocused }).sounds,
      ).toEqual(["needs-you"]);
    }
    expect(desktopNotificationDelivery("sound", []).sounds).toEqual([]);
  });

  it("shows a notice in place of a banner while the window is in front, only when the person turned notices on, in every mode", () => {
    const storage = memoryStorage();
    expect(readInAppNotices(storage)).toBe(false);
    writeInAppNotices(true, storage);
    expect(readInAppNotices(storage)).toBe(true);

    for (const mode of ["banner", "sound", "banner-and-sound", "off"] as const) {
      const shown = desktopNotificationDelivery(mode, [failed], {
        windowFocused: true,
        inAppNotices: true,
      });
      expect(shown.notices).toEqual([failed]);
      expect(shown.banners).toEqual([]);
      expect(desktopNotificationDelivery(mode, [failed], { windowFocused: true }).notices).toEqual(
        [],
      );
      expect(
        desktopNotificationDelivery(mode, [failed], { windowFocused: false, inAppNotices: true })
          .notices,
      ).toEqual([]);
    }
    expect(
      desktopNotificationDelivery("sound", [failed], { windowFocused: true, inAppNotices: true })
        .sounds,
    ).toEqual(["needs-you"]);
  });
});
