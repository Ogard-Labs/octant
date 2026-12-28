import { describe, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts/shell";
import { decodeUtcTimestamp } from "@octant/contracts";
import type { FleetActivity, FleetActivityThread } from "@octant/contracts/fleet-activity";
import {
  buildMenuBarItems,
  openMenuBarOffer,
  decodeMenuBarOpenThread,
  formatRedactedHostDiagnostics,
  MenuBarFleet,
  menuBarIndicator,
} from "./menuBar";

it("opens an offer in its own Project window, never the main window as a fallback", () => {
  const main = { windowId: "main", window: { id: 1 } };
  const secondary = {
    windowId: decodeWindowId("00000000-0000-4000-8000-000000000802"),
    window: { id: 2 },
  };
  const fleet = new MenuBarFleet();
  fleet.observe(
    activity([{ ...needsYou("thread", "Generate an image?"), offerWindowId: secondary.windowId }]),
  );
  const owner = fleet.threads()[0]?.offerWindowId;
  expect(owner).toBe(secondary.windowId);
  if (owner === undefined) throw new Error("Missing offer window");
  const open = vi.fn();
  expect(openMenuBarOffer(owner, [main, secondary], () => true, open)).toBe("opened");
  expect(open).toHaveBeenCalledExactlyOnceWith(secondary.window);
  open.mockClear();
  expect(openMenuBarOffer(owner, [main], () => true, open)).toBe("offer-window-unavailable");
  expect(openMenuBarOffer(owner, [main, secondary], () => false, open)).toBe(
    "offer-window-unavailable",
  );
  expect(open).not.toHaveBeenCalled();
  fleet.observe(activity([]));
  expect(fleet.threads()[0]).not.toHaveProperty("offerWindowId");
});

function working(
  threadId: string,
  title: string,
  mode: FleetActivityThread["mode"] = "code",
): FleetActivityThread {
  return {
    mode,
    threadId,
    title,
    projectName: "Reports",
    state: "working",
    activitySource: "journal",
  };
}

function needsYou(threadId: string, title: string): FleetActivityThread {
  return {
    mode: "work",
    threadId,
    title,
    projectName: "Reports",
    state: "needs-you",
    activitySource: "session",
  };
}

function activity(threads: ReadonlyArray<FleetActivityThread>): FleetActivity {
  return { threads, truncated: false };
}

describe("macOS menu-bar host controls", () => {
  it("masks before shortening the menu label and preserves the original fleet and offer target", () => {
    const snapshot = {
      state: "running",
      ownership: "desktop-owned",
      activeAgentCount: 1,
      attentionRequired: false,
    } as const;
    const row = {
      ...needsYou("open-this", "Review " + "a".repeat(42) + "@example.com"),
      projectName: "Sam " + "b".repeat(32) + "@example.net",
      offerWindowId: decodeWindowId("00000000-0000-4000-8000-000000000802"),
    };
    const fleet = new MenuBarFleet();
    fleet.observe(activity([row]));
    const normal = buildMenuBarItems(snapshot, fleet.threads());
    const items = buildMenuBarItems(snapshot, fleet.threads(), {
      enabled: true,
      identities: ["Sam"],
    });
    expect(items.find((item) => item.id === "thread")).toMatchObject({
      label: "Review •••• — Work · •••• ••••",
      thread: { threadId: row.threadId, mode: "work", offerWindowId: row.offerWindowId },
    });
    expect(JSON.stringify(items)).not.toMatch(/Sam|example|aaaaaa|bbbbbb/);
    expect(fleet.threads()[0]).toMatchObject(row);
    expect(buildMenuBarItems(snapshot, fleet.threads(), { enabled: false })).toEqual(normal);
    expect(normal.find((item) => item.id === "thread")?.label).toContain("aaaaaa");
    fleet.observe(activity([]));
    expect(
      buildMenuBarItems(snapshot, fleet.threads(), { enabled: true }).find(
        (item) => item.id === "thread",
      )?.label,
    ).toContain("Review ••••");
  });

  it("keeps everyday actions above host controls and hides empty activity", () => {
    const items = buildMenuBarItems({
      state: "running",
      ownership: "desktop-owned",
      activeAgentCount: 0,
      attentionRequired: false,
    });
    expect(items.map((item) => item.label).filter(Boolean)).toEqual([
      "Bots",
      "Navigator",
      "Open Octant",
      "New thread…",
      "Search threads…",
      "Local host",
      "Quit Octant",
    ]);
    expect(
      items
        .find((item) => item.id === "local-host")
        ?.submenu?.map((item) => item.label)
        .filter(Boolean),
    ).toEqual([
      "Status: Running",
      "Open local web app",
      "Stop local host",
      "Restart local host",
      "Open redacted diagnostics",
    ]);
  });

  it("shows the lead bot's status in words and omits unavailable shortcuts", () => {
    const host = {
      state: "running",
      ownership: "desktop-owned",
      activeAgentCount: 0,
      attentionRequired: false,
    } as const;
    for (const [status, text] of [
      ["needs-you", "Needs you"],
      ["working", "Replying…"],
      ["unread", "New reply"],
      ["failed", "Reply failed"],
    ] as const) {
      expect(buildMenuBarItems(host, [], undefined, [], 0, status)).toContainEqual({
        id: "navigator",
        label: `Navigator · ${text}`,
        enabled: true,
      });
    }
    for (const items of [
      buildMenuBarItems(host, [], undefined, [], 0, "unsupported"),
      buildMenuBarItems({ ...host, state: "stopped" }),
      buildMenuBarItems({ ...host, state: "starting" }),
    ])
      expect(items.some((item) => item.id === "navigator" || item.label === "Bots")).toBe(false);
  });

  it("disables lifecycle mutations for a separately managed host", () => {
    const root = buildMenuBarItems({
      state: "running",
      ownership: "managed",
      activeAgentCount: 0,
      attentionRequired: false,
    });

    const items = [...root, ...(root.find((item) => item.id === "local-host")?.submenu ?? [])];
    expect(items.find((item) => item.id === "stop-host")).toMatchObject({ enabled: false });
    expect(items.find((item) => item.id === "restart-host")).toMatchObject({ enabled: false });
    expect(items.find((item) => item.id === "open-web")).toMatchObject({ enabled: true });
    expect(items.find((item) => item.id === "start-new-agent")).toMatchObject({ enabled: true });
  });

  it("groups the fleet as needs you, working, and done since you looked, and keeps stopped hosts free of stale rows", () => {
    const snapshot = {
      state: "running" as const,
      ownership: "desktop-owned" as const,
      activeAgentCount: 1,
      attentionRequired: false,
    };
    const fleet = new MenuBarFleet();
    fleet.observe(activity([working("a", "Fix startup"), needsYou("b", "Review plan")]));
    fleet.observe(activity([needsYou("b", "Review plan"), working("c", "Draft notes", "work")]));
    const items = buildMenuBarItems(snapshot, fleet.threads());
    expect(items.map((item) => item.label).filter(Boolean)).toEqual([
      "Needs you · 1",
      "Review plan — Work · Reports",
      "Open Inbox",
      "Bots",
      "Navigator",
      "Open Octant",
      "New thread…",
      "Search threads…",
      "Working · 1",
      "Draft notes — Work · Reports",
      "Finished since you looked · 1",
      "Fix startup — Code · Reports",
      "Local host",
      "Quit Octant",
    ]);
    expect(items.find((item) => item.label.startsWith("Fix startup"))).toMatchObject({
      thread: { mode: "code", threadId: "a", state: "done", activitySource: "journal" },
      toolTip: "Finished since you last opened it · read from the journal",
    });
    expect(items.find((item) => item.label.startsWith("Review plan"))?.toolTip).toBe(
      "Waiting on you · read from the live session",
    );
    expect(
      buildMenuBarItems({ ...snapshot, state: "stopped" }, fleet.threads()).some(
        (item) => item.thread !== undefined,
      ),
    ).toBe(false);
    const host = buildMenuBarItems({ ...snapshot, state: "stopped" }).find(
      (item) => item.id === "local-host",
    );
    expect(host?.submenu?.filter((item) => item.enabled).map((item) => item.label)).toEqual([
      "Start local host",
      "Open redacted diagnostics",
    ]);
  });

  it("clears a done row once the thread is opened, and again when it runs anew", () => {
    const fleet = new MenuBarFleet();
    fleet.observe(activity([working("a", "Fix startup"), working("b", "Ship")]));
    fleet.observe(activity([]));
    expect(fleet.threads().map((thread) => [thread.threadId, thread.state])).toEqual([
      ["a", "done"],
      ["b", "done"],
    ]);
    fleet.looked({ mode: "code", threadId: "a" });
    expect(fleet.threads().map((thread) => thread.threadId)).toEqual(["b"]);
    fleet.observe(activity([working("b", "Ship")]));
    expect(fleet.threads()).toMatchObject([{ threadId: "b", state: "working" }]);
  });

  it("never reports done for a thread the person is watching", () => {
    const fleet = new MenuBarFleet();
    fleet.observe(activity([working("a", "Fix startup")]));
    fleet.observe(activity([]), [{ mode: "code", threadId: "a" }]);
    expect(fleet.threads()).toEqual([]);
  });

  it("labels a terminal-only observation, never turns it into done, and leaves it out of the count", () => {
    const fleet = new MenuBarFleet();
    const seen = { ...working("t", "claude in a pane"), activitySource: "screen" as const };
    fleet.observe(activity([seen, needsYou("b", "Review plan")]));
    const snapshot = {
      state: "running" as const,
      ownership: "desktop-owned" as const,
      activeAgentCount: 0,
      attentionRequired: false,
    };
    const row = buildMenuBarItems(snapshot, fleet.threads()).find(
      (item) => item.thread?.threadId === "t",
    );
    expect(row).toMatchObject({
      label: "claude in a pane — Code · Reports · seen in terminal",
      toolTip: "Looks busy in a terminal pane · Octant does not notify for it",
    });
    expect(menuBarIndicator(snapshot, fleet.threads()).title).toBe("1");
    fleet.observe(activity([]));
    expect(fleet.threads().map((thread) => thread.threadId)).toEqual(["b"]);
  });

  it("infers nothing from a read that was cut or that failed", () => {
    const fleet = new MenuBarFleet();
    fleet.observe(activity([working("a", "Fix startup")]));
    fleet.observe({ threads: [], truncated: true });
    expect(fleet.threads()).toMatchObject([{ threadId: "a", state: "working" }]);
    fleet.clear();
    expect(fleet.threads()).toEqual([]);
  });

  it("shows the host's own trouble before the needs-you count in the menu-bar title", () => {
    const snapshot = {
      state: "running" as const,
      ownership: "desktop-owned" as const,
      activeAgentCount: 0,
      attentionRequired: false,
    };
    const fleet = new MenuBarFleet();
    expect(menuBarIndicator(snapshot, fleet.threads()).title).toBe("");
    fleet.observe(activity([needsYou("a", "One"), needsYou("b", "Two"), working("c", "Three")]));
    expect(menuBarIndicator(snapshot, fleet.threads()).title).toBe("2");
    expect(menuBarIndicator({ ...snapshot, attentionRequired: true }, fleet.threads()).title).toBe(
      "!",
    );
  });

  const running = {
    state: "running",
    ownership: "desktop-owned",
    activeAgentCount: 0,
    attentionRequired: false,
  } as const;

  it("uses a steady dot only for confirmed work and describes every group on hover", () => {
    const fleet = new MenuBarFleet();
    fleet.observe(activity([{ ...working("t", "Pane"), activitySource: "screen" }]));
    expect(menuBarIndicator(running, fleet.threads())).toEqual({
      title: "",
      toolTip: "Octant — Running",
    });
    fleet.observe(activity([working("a", "Private"), working("b", "Other")]));
    expect(menuBarIndicator(running, fleet.threads())).toEqual({
      title: "•",
      toolTip: "Octant — 2 working",
    });
    fleet.observe(activity([working("b", "Other"), needsYou("c", "Plan")]));
    expect(menuBarIndicator(running, fleet.threads())).toEqual({
      title: "1",
      toolTip: "Octant — 1 needs you · 1 working · 1 finished since you looked",
    });
    expect(menuBarIndicator({ ...running, state: "stopped" }, fleet.threads())).toEqual({
      title: "",
      toolTip: "Octant — Stopped",
    });
  });

  it("shows the reason and age of a live wait, without carrying either into finished rows", () => {
    const since = decodeUtcTimestamp("2026-12-27T12:00:00.000Z");
    const fleet = new MenuBarFleet();
    fleet.observe(
      activity([
        { ...needsYou("a", "Publish"), waitKind: "permission", since },
        { ...needsYou("b", "Question"), waitKind: "input" },
        { ...working("c", "Draft"), since },
      ]),
    );
    const labels = () =>
      buildMenuBarItems(running, fleet.threads(), undefined, [], Date.parse(since) + 8 * 60000)
        .filter((row) => row.thread)
        .map((row) => row.label);
    expect(labels()).toEqual([
      "Publish — Work · Reports · Permission · 8m",
      "Question — Work · Reports · Input",
      "Draft — Code · Reports · 8m",
    ]);
    fleet.observe(activity([]));
    expect(labels()).toEqual([
      "Publish — Work · Reports",
      "Question — Work · Reports",
      "Draft — Code · Reports",
    ]);
  });

  it("keeps Inbox within reach even when waiting rows overflow the menu", () => {
    const fleet = new MenuBarFleet();
    fleet.observe(activity(Array.from({ length: 8 }, (_, i) => needsYou(String(i), "Plan"))));
    const items = buildMenuBarItems(running, fleet.threads());
    expect(items.filter((item) => item.thread)).toHaveLength(6);
    expect(items[0]?.label).toBe("Needs you · 8");
    expect(items[7]).toMatchObject({ id: "inbox", enabled: true });
  });

  it("keeps shortcuts current in the background without letting another window take over", () => {
    const fleet = new MenuBarFleet();
    const recent = { mode: "chat", threadId: "a", title: "Draft" } as const;
    fleet.reportRecents(1, true, [recent]);
    fleet.reportRecents(2, false, []);
    expect(fleet.recents()).toEqual([recent]);
    fleet.reportRecents(1, false, []);
    expect(fleet.recents()).toEqual([]);
    fleet.reportRecents(2, true, [recent]);
    fleet.reportRecents(1, false, []);
    expect(fleet.recents()).toEqual([recent]);
    fleet.clear();
    fleet.reportRecents(2, false, [recent]);
    expect(fleet.recents()).toEqual([]);
  });

  it("offers two masked, routable recents only when idle", () => {
    const recent = ["a", "b", "c"].map((threadId) => ({
      mode: "work" as const,
      threadId,
      title: "Draft for Sam",
      projectName: "Sam",
    }));
    const items = buildMenuBarItems(running, [], { enabled: true, identities: ["Sam"] }, recent);
    expect(items.filter((item) => item.thread).map((item) => item.thread?.threadId)).toEqual([
      "a",
      "b",
    ]);
    expect(JSON.stringify(items)).not.toContain("Sam");
    expect(items.find((item) => item.id === "search-threads")?.enabled).toBe(true);
    const stopped = buildMenuBarItems({ ...running, state: "stopped" }, [], undefined, recent);
    expect(stopped.some((row) => row.thread)).toBe(false);
    expect(stopped.find((row) => row.id === "search-threads")?.enabled).toBe(false);
    const fleet = new MenuBarFleet();
    fleet.observe(activity([working("a", "Draft")]));
    const showsRecents = () =>
      buildMenuBarItems(running, fleet.threads(), undefined, recent).some(
        (item) => item.label === "Recent threads",
      );
    expect(showsRecents()).toBe(false);
    fleet.observe(activity([]));
    expect(showsRecents()).toBe(false);
  });

  it("puts the reason and the matching recovery action above the usual controls", () => {
    const host = { ...running, state: "attention-required", attentionRequired: true } as const;
    for (const attentionReason of ["provider-not-ready", "provider-stopped"] as const) {
      const items = buildMenuBarItems({ ...host, attentionReason });
      expect(items[0]?.label).toContain("provider");
      expect(items[1]).toMatchObject({ id: "providers", enabled: true });
    }
    const lost = buildMenuBarItems({ ...host, activityUnconfirmed: true });
    expect(lost[0]?.label).toBe("The host did not answer");
    expect(lost[1]).toMatchObject({ id: "diagnostics", enabled: true });
  });

  it("accepts only a well-formed open-thread report from a window", () => {
    expect(decodeMenuBarOpenThread(null)).toBeUndefined();
    expect(decodeMenuBarOpenThread({ mode: "work", threadId: "a" })).toEqual({
      mode: "work",
      threadId: "a",
    });
    expect(() => decodeMenuBarOpenThread({ mode: "shell", threadId: "a" })).toThrow();
    expect(() => decodeMenuBarOpenThread({ mode: "code", threadId: "" })).toThrow();
    expect(() => decodeMenuBarOpenThread({ mode: "code", threadId: "a", extra: 1 })).toThrow();
  });

  it("emits bounded redacted diagnostics", () => {
    const diagnostics = formatRedactedHostDiagnostics({
      state: "running",
      ownership: "desktop-owned",
      url: "http://127.0.0.1:13773/private-token",
      activeAgentCount: 2,
      attentionRequired: false,
    });

    expect(diagnostics).toContain("desktop-owned");
    expect(diagnostics).toContain("Active agents: 2");
    expect(diagnostics).not.toContain("private-token");
    expect(diagnostics).not.toMatch(/prompt|thread|credential|secret/i);
  });

  it("says why the host needs a look, in the status line and the diagnostics", () => {
    const needsSetup = {
      state: "attention-required",
      ownership: "desktop-owned",
      activeAgentCount: 0,
      attentionRequired: true,
      attentionReason: "provider-not-ready",
    } as const;
    const status = (snapshot: Parameters<typeof buildMenuBarItems>[0]) =>
      buildMenuBarItems(snapshot)
        .find((item) => item.id === "local-host")
        ?.submenu?.find((item) => item.id === "status")?.label;

    // The menu opens the page itself, and a native menu would swallow the "&".
    expect(status(needsSetup)).toBe("Status: A provider needs setup");
    expect(buildMenuBarItems(needsSetup).find((item) => item.id === "providers")?.enabled).toBe(
      true,
    );
    expect(formatRedactedHostDiagnostics(needsSetup)).toContain(
      "Attention needed: A provider needs setup (Settings › Providers & Models)",
    );
    expect(status({ ...needsSetup, attentionReason: "provider-stopped" })).toBe(
      "Status: A provider stopped during a task",
    );
    expect(
      status({
        state: "attention-required",
        ownership: "desktop-owned",
        activeAgentCount: 0,
        attentionRequired: true,
        activityUnconfirmed: true,
      }),
    ).toBe("Status: The host did not answer");
  });

  it("always offers an explicit full application shutdown", () => {
    const items = buildMenuBarItems({
      state: "running",
      ownership: "desktop-owned",
      activeAgentCount: 1,
      attentionRequired: false,
    });

    expect(items.at(-1)).toEqual({
      id: "fully-quit",
      label: "Quit Octant",
      enabled: true,
    });
  });
});
