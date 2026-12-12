import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserRefusesBanners,
  showBrowserAttentionNotification,
} from "./browserAttentionNotification";

class FakeNotification {
  static permission: NotificationPermission = "granted";
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  closed = false;
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.shown.push(this);
  }
  close(): void {
    this.closed = true;
  }
}

const failed = {
  threadId: "thread-a",
  reason: "turn-failed",
  title: "Port the parser",
  source: "chat",
} as const;

describe("a browser whose Notification constructor refuses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.removeItem("octant.notifications.browser-banners-refused.v1");
  });

  it("remembers on this device that it cannot show banners, and stops trying", () => {
    let attempts = 0;
    vi.stubGlobal(
      "Notification",
      class {
        static permission: NotificationPermission = "granted";
        constructor() {
          attempts += 1;
          throw new TypeError("Illegal constructor.");
        }
      },
    );
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    expect(browserRefusesBanners()).toBe(false);
    showBrowserAttentionNotification(failed, false);
    expect(browserRefusesBanners()).toBe(true);
    showBrowserAttentionNotification(failed, false);
    expect(attempts).toBe(1);
  });
});

describe("a browser banner", () => {
  let inFront = false;
  beforeEach(() => {
    FakeNotification.permission = "granted";
    FakeNotification.shown = [];
    inFront = false;
    vi.stubGlobal("Notification", FakeNotification);
    vi.spyOn(document, "hasFocus").mockImplementation(() => inFront);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a browser banner in fixed words only when permission is granted and the page is not in front, and focuses the window on click", () => {
    const focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
    showBrowserAttentionNotification(failed, false);
    showBrowserAttentionNotification(
      {
        threadId: "thread-b",
        reason: "usage-limited",
        title: "Draft the memo",
        detail: "Resets in 2 hours",
        source: "work",
      },
      true,
    );
    showBrowserAttentionNotification(
      { threadId: "thread-c", reason: "approval-required", title: "Deploy", source: "code" },
      false,
    );
    expect(
      FakeNotification.shown.map(({ title, options }) => ({
        title,
        body: options.body,
        tag: options.tag,
        silent: options.silent,
        // A newer banner replaces the thread's older one and still alerts.
        renotify: (options as { readonly renotify?: boolean }).renotify,
      })),
    ).toEqual([
      {
        title: "Turn failed",
        body: "Port the parser",
        tag: "octant-thread:thread-a",
        silent: true,
        renotify: true,
      },
      {
        title: "Usage limit reached",
        body: "Draft the memo — Resets in 2 hours",
        tag: "octant-thread:thread-b",
        silent: true,
        renotify: true,
      },
      {
        title: "Approval needed",
        body: "Deploy",
        tag: "octant-thread:thread-c",
        silent: false,
        renotify: true,
      },
    ]);

    FakeNotification.shown[0]?.onclick?.();
    expect(focus).toHaveBeenCalled();
    expect(FakeNotification.shown[0]?.closed).toBe(true);

    FakeNotification.shown = [];
    inFront = true;
    showBrowserAttentionNotification(failed, false);
    inFront = false;
    FakeNotification.permission = "default";
    showBrowserAttentionNotification(failed, false);
    FakeNotification.permission = "denied";
    showBrowserAttentionNotification(failed, false);
    expect(FakeNotification.shown).toEqual([]);
  });
});
