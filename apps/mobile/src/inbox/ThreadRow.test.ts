// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { decodeUtcTimestamp, type MobileThreadDetail } from "@octant/contracts";
import type { MobileInboxRow, MobileThreadRestResult } from "@octant/client-runtime";
import { parseHexColor } from "@octant/theme/color";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { lightColors, openRowColors } from "../../design-system/tokens";
import { ThreadRow } from "./ThreadRow";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";
import type { ThreadRowMenuProps } from "./ThreadRowMenu";
import type { ThreadRowSwipeProps } from "./ThreadRowSwipe";
import { threadRowKey } from "./threadArrangement";
import { useThreadSelection, type ThreadSelection } from "./useThreadSelection";

const session = vi.hoisted(() => ({
  density: "comfortable",
  health: "ready",
  level: "full",
  connected: true,
  open: vi.fn(),
  select: vi.fn(),
  read: vi.fn(),
  undo: vi.fn(),
  alert: vi.fn(),
  command: vi.fn(async (): Promise<MobileThreadRestResult> => ({ status: "done", version: 8 })),
  refresh: vi.fn(async () => undefined),
  menu: vi.fn((props: ThreadRowMenuProps) => props.children({ onOffer: () => undefined })),
  tray: vi.fn((props: ThreadRowSwipeProps) => props.children),
}));

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Alert: { alert: session.alert },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  usePreventRemove: () => undefined,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../outbox/OutboxContext", () => ({ useOutbox: () => ({ waitingFor: () => [] }) }));
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({ preferences: { threadDensity: session.density } }),
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ health: [{ hostId: row({}).hostId, kind: session.health }] }),
}));
vi.mock("@octant/client-runtime", async (original) => ({
  ...(await original<typeof import("@octant/client-runtime")>()),
  setMobileThreadRest: session.command,
}));
vi.mock("./ThreadRowSwipe", () => ({ ThreadRowSwipe: session.tray }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly children: ReactNode; readonly visible: boolean }) =>
    props.visible ? props.children : null,
}));
vi.mock("./MobileThreadsContext", () => ({
  useMobileThreadActions: () => ({
    transportFor: (hostId: string) => (session.connected ? { hostId } : undefined),
    lastStanding: () => ({ accessLevel: session.level }),
    hostLabel: () => "Studio Mac",
    projectName: () => "Octant",
    provider: () => undefined,
    refresh: session.refresh,
    setRead: session.read,
    showThreadNotice: session.undo,
  }),
}));
vi.mock("./ThreadRowMenu", () => ({ ThreadRowMenu: session.menu }));
const { picture } = vi.hoisted(() => ({ picture: { uri: undefined as string | undefined } }));
vi.mock("./projectIcons", () => ({ useProjectIcon: () => picture.uri }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const row = (fields: Partial<MobileInboxRow>): MobileInboxRow => ({
  hostId: "11111111-1111-4111-8111-111111111111",
  mode: "code",
  threadId: "t",
  title: "Speed up the sync worker",
  status: "active",
  freshness: new Date(Date.now() - 11 * 60_000).toISOString(),
  ...fields,
});

let mounted: { readonly root: ReturnType<typeof createRoot>; readonly host: HTMLElement } | null =
  null;
async function draw(
  shown: MobileInboxRow,
  inset = false,
  hidden: ReadonlyArray<MobileThreadDetail> = [],
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  await renderRow(shown, inset, hidden);
  return host;
}
async function renderRow(
  shown: MobileInboxRow,
  inset = false,
  hidden: ReadonlyArray<MobileThreadDetail> = [],
  checked?: boolean,
  stateSaid?: boolean,
  progressAllowWorkerTitles?: boolean,
) {
  await act(async () => {
    mounted?.root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadRow, {
          row: shown,
          inset,
          hidden,
          last: true,
          onOpen: session.open,
          ...(progressAllowWorkerTitles === undefined ? {} : { progressAllowWorkerTitles }),
          checked,
          stateSaid,
          onSelect: session.select,
        }),
      ),
    );
  });
}
afterEach(async () => {
  vi.clearAllMocks();
  Object.assign(session, {
    density: "comfortable",
    health: "ready",
    level: "full",
    connected: true,
  });
  const held = mounted;
  mounted = null;
  if (held === null) return;
  await act(async () => held.root.unmount());
  held.host.remove();
});

const byId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`);

/** A colour as the page's computed style writes it. */
const rgb = (hex: string) => {
  const { r, g, b } = parseHexColor(hex);
  return `rgb(${r}, ${g}, ${b})`;
};

const press = async (host: HTMLElement, id: string) => {
  const button = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  expect(button).not.toBeNull();
  await act(async () => button?.click());
};

/** What the row's menu offers for its details. */
const details = () => session.menu.mock.lastCall?.[0].details;

it("fills the row that is open or picked, in the open row's own colour", async () => {
  const host = await draw(row({ live: "working" }), true);
  const drawn = () => {
    const button = byId(host, "mobile-home-thread-row-code-t");
    const word = byId(host, "mobile-thread-row-state-code-t");
    if (button === null || word === null) throw new Error("The row is not drawn.");
    return [getComputedStyle(button).backgroundColor, getComputedStyle(word).color];
  };
  const open = openRowColors(lightColors, "light");
  expect(drawn()).toEqual(["rgba(0, 0, 0, 0)", rgb(lightColors.textSecondary)]);
  await renderRow(row({ live: "working" }), true, [], true);
  expect(drawn()).toEqual([rgb(open.selection), rgb(open.textSecondary)]);
});

it("expands compact rows from their menu without opening the thread or exposing hidden fields", async () => {
  session.density = "compact";
  const host = await draw(
    row({
      live: "working",
      branch: "feature/sync",
      pullRequests: { state: "open", number: 42, count: 1 },
    }),
    true,
    ["computer", "age", "pullRequest"],
  );
  expect(details()?.shown).toBe(false);
  expect(host.textContent).toContain("Working");
  expect(host.textContent).not.toContain("feature/sync");
  await act(async () => details()?.toggle());
  expect(session.open).not.toHaveBeenCalled();
  expect(details()?.shown).toBe(true);
  expect(host.textContent).toContain("Octant");
  expect(host.textContent).toContain("feature/sync");
  expect(host.textContent).not.toContain("Code");
  expect(host.textContent).not.toMatch(/Studio Mac|11m|42/);
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).not.toMatch(
    /Studio Mac|11m|42/,
  );
  await act(async () => details()?.toggle());
  expect(host.textContent).not.toContain("feature/sync");
  await press(host, "mobile-home-thread-row-code-t");
  expect(session.open).toHaveBeenCalledOnce();
});

it("offers no details in the menu when all of them are hidden", async () => {
  await draw(row({ branch: "feature/private" }), false, [
    "computer",
    "mode",
    "branch",
    "pullRequest",
    "project",
    "provider",
  ]);
  expect(details()).toBeUndefined();
});

it("names the menu's details entry for what it does next", async () => {
  const toggle = vi.fn();
  await draw(row({ version: 2 }));
  for (const [shown, label] of [
    [false, "Show details"],
    [true, "Hide details"],
  ] as const) {
    await act(async () =>
      mounted?.root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRowActionsSheet, {
            row: row({ version: 2 }),
            transport: undefined,
            details: { shown, toggle },
            onChanged: () => undefined,
            onClose: () => undefined,
          }),
        ),
      ),
    );
    const entry = byId(mounted?.host as HTMLElement, "mobile-thread-action-details");
    expect(entry?.textContent).toContain(label);
    if (shown) await act(async () => (entry as HTMLElement).click());
  }
  expect(toggle).toHaveBeenCalledOnce();
});

const tray = () => session.tray.mock.lastCall?.[0];
const swipes = () => ({
  leading: tray()?.leading.map((action) => action.label),
  trailing: tray()?.trailing.map((action) => action.label),
});

it("turns off swipes, details and the long-press menu while selecting", async () => {
  const shown = row({ version: 2 });
  const host = await draw(shown);
  expect(swipes().leading).toContain("Pin");
  session.menu.mockClear();
  await renderRow(shown, false, [], false);
  expect(session.menu).not.toHaveBeenCalled();
  expect(swipes()).toEqual({ leading: [], trailing: [] });
  const label = () => byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label");
  expect(label()).toContain("not selected");
  await press(host, "mobile-home-thread-row-code-t");
  expect(session.select).toHaveBeenCalledWith(shown);
  expect(session.open).not.toHaveBeenCalled();
  await renderRow(shown, false, [], true);
  expect(label()).not.toContain("not selected");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-selected")).toBe("true");
});

it("starts selection from the first row menu action with that thread", async () => {
  const shown = row({ version: 2 });
  const host = await draw(shown);
  const onSelect = session.menu.mock.lastCall?.[0].onSelect;
  await act(async () => {
    mounted?.root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadRowActionsSheet, {
          row: shown,
          transport: undefined,
          onChanged: vi.fn(),
          onClose: vi.fn(),
          onSelect,
        }),
      ),
    );
  });
  expect(host.textContent?.startsWith("Select")).toBe(true);
  await press(host, "mobile-thread-action-select");
  expect(session.select).toHaveBeenCalledWith(shown);
  expect(session.command).not.toHaveBeenCalled();
});

async function drawSelection(rows: ReadonlyArray<MobileInboxRow>) {
  const items = rows.map((entry) => ({
    kind: "row" as const,
    key: threadRowKey(entry),
    row: entry,
    last: true,
  }));
  let current: ThreadSelection | undefined;
  function List() {
    current = useThreadSelection(items);
    return null;
  }
  const selection = () => {
    if (!current) throw new Error("The list has no selection controls.");
    return current;
  };
  const host = document.createElement("div");
  const root = createRoot(host);
  mounted = { host, root };
  await act(async () => root.render(createElement(List)));
  await act(async () => selection().all());
  return selection;
}

it("sends grouped read marks down the existing read path without a thread command", async () => {
  const rows = [
    row({ lastSequence: 3, unread: true, version: 2 }),
    row({ lastSequence: 9, unread: true, version: 4, mode: "chat", toolsOff: true }),
  ];
  const selection = await drawSelection(rows);
  expect(selection().count).toBe(2);
  expect(selection().actions.map((action) => action.id)).toEqual(["mark-read"]);
  await act(async () => selection().perform("mark-read"));
  expect(selection().active).toBe(false);
  expect(session.read).toHaveBeenNthCalledWith(1, rows[0], true);
  expect(session.read).toHaveBeenNthCalledWith(2, rows[1], true);
  expect(session.command).not.toHaveBeenCalled();
  expect(session.undo).toHaveBeenCalledWith({ text: "Marked as read 2" });
});

it("counts a selection snooze from the press and reports an unavailable computer alongside the success", async () => {
  const online = row({ version: 4 });
  const offline = row({ hostId: "22222222-2222-4222-8222-222222222222", version: 7 });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-17T10:00:00.000Z"));
    const selection = await drawSelection([offline, online]);
    vi.setSystemTime(new Date("2026-12-17T10:12:00.000Z"));
    await act(async () => selection().perform("snooze-hour"));
    expect(session.command).toHaveBeenCalledOnce();
    expect(session.command).toHaveBeenCalledWith({
      transport: { hostId: online.hostId },
      row: online,
      action: { kind: "snooze", until: "2026-12-17T11:12:00.000Z" },
    });
    expect(session.undo).toHaveBeenCalledWith({
      text: "Snoozed 1 · 1 refused",
      refused: [{ row: offline, message: expect.any(String) }],
      undo: { verb: "snoozed", rows: [expect.objectContaining({ hostId: online.hostId })] },
    });
  } finally {
    vi.useRealTimers();
  }
});

it("opens only snooze times and waits for a choice before changing the thread", async () => {
  const host = await draw(row({ version: 2 }));
  expect(swipes()).toEqual({ leading: ["Pin", "Snooze"], trailing: ["Settle"] });
  await act(async () => tray()?.leading[1]?.onPress());
  expect(session.command).not.toHaveBeenCalled();
  expect(host.textContent).toContain("In 1 hour");
  expect(host.textContent).not.toMatch(/Settle|Archive/);
  await press(host, "mobile-thread-action-snooze-hour");
  expect(session.command).toHaveBeenCalledWith(
    expect.objectContaining({
      action: { kind: "snooze", until: expect.any(String) },
      row: expect.objectContaining({ version: 2 }),
    }),
  );
});

it.each(["work", "chat", "code"] as const)(
  "offers Undo for a %s pin and unpin at the host's returned version",
  async (mode) => {
    const shown = row({ version: 5, mode });
    await draw(shown);
    for (const pinned of [true, false]) {
      if (!pinned) await renderRow({ ...shown, pinned: true });
      await act(async () => tray()?.leading[0]?.onPress());
      expect(session.command).toHaveBeenLastCalledWith(
        expect.objectContaining({ action: { kind: "pin", pinned } }),
      );
      expect(session.undo).toHaveBeenLastCalledWith({
        text: pinned ? "Pinned. This thread won’t settle from inactivity." : "Unpinned.",
        undo: {
          verb: pinned ? "pinned" : "unpinned",
          rows: [
            expect.objectContaining({
              threadId: shown.threadId,
              hostId: shown.hostId,
              mode,
              version: 8,
              ...(!pinned ? { pinned: true } : {}),
            }),
          ],
        },
      });
    }
  },
);

it.each(["refused", "lost"] as const)(
  "refreshes without offering Undo when a pin reply is %s",
  async (reply) => {
    await draw(row({ version: 5, mode: "work" }));
    if (reply === "refused") {
      session.command.mockResolvedValueOnce({ status: "refused", message: "Access changed." });
    } else {
      session.command.mockRejectedValueOnce(new Error("Disconnected"));
    }
    await act(async () => tray()?.leading[0]?.onPress());
    expect(session.alert).toHaveBeenCalledWith(
      expect.any(String),
      reply === "refused" ? "Access changed." : expect.stringContaining("didn’t confirm"),
    );
    expect(session.refresh).toHaveBeenCalledOnce();
    expect(session.command).toHaveBeenCalledOnce();
    expect(session.undo).not.toHaveBeenCalled();
    expect(swipes().leading?.[0]).toBe("Pin");
  },
);

it("keeps the way back after settling from the swipe tray", async () => {
  const shown = row({
    version: 5,
    pinned: true,
    snooze: { at: new Date().toISOString(), until: new Date(Date.now() + 3600000).toISOString() },
  });
  await draw(shown);
  expect(swipes()).toEqual({ leading: ["Unpin", "Wake now"], trailing: ["Settle"] });
  await act(async () => tray()?.trailing[0]?.onPress());
  expect(session.undo).toHaveBeenCalledWith(
    expect.objectContaining({
      undo: { verb: "settled", rows: [expect.objectContaining({ pinned: true })] },
    }),
  );
});

it("closes the snooze picker when the host goes stale and leaves it closed on reconnect", async () => {
  const shown = row({ version: 5 });
  const host = await draw(shown);
  await act(async () => tray()?.leading[1]?.onPress());
  expect(host.textContent).toContain("In 1 hour");
  session.health = "stale";
  await renderRow({ ...shown });
  expect(host.textContent).not.toContain("In 1 hour");
  session.health = "ready";
  await renderRow({ ...shown });
  expect(host.textContent).not.toContain("In 1 hour");
  expect(session.command).not.toHaveBeenCalled();
});

it("offers a settled folder thread the way back and its pin", async () => {
  await draw(row({ version: 3, mode: "work", completedAt: new Date().toISOString() }));
  expect(swipes()).toEqual({ leading: ["Pin", "Snooze"], trailing: ["Un-settle"] });
  await act(async () => tray()?.trailing[0]?.onPress());
  expect(session.command).toHaveBeenCalledWith(
    expect.objectContaining({ action: { kind: "reopen" } }),
  );
});

it("lets a running Chat pin and snooze but never settle", async () => {
  await draw(row({ version: 2, live: "working", mode: "chat" }));
  expect(swipes()).toEqual({ leading: ["Pin", "Snooze"], trailing: [] });
});

it("lets a Chat that asks the person be pinned, and neither snoozed nor settled", async () => {
  await draw(row({ version: 2, mode: "chat", live: "needs-input" }));
  expect(swipes()).toEqual({ leading: ["Pin"], trailing: [] });
});

it.each([
  ["read-only", { level: "read-only" }, { version: 2 }],
  ["stale", { health: "stale" }, { version: 2 }],
  ["disconnected", { connected: false }, { version: 2 }],
  ["unversioned", {}, {}],
  ["archived", {}, { version: 2, status: "archived" }],
] as const)("offers no swipe mutations for a %s thread", async (_reason, connection, fields) => {
  Object.assign(session, connection);
  await draw(row(fields));
  expect(swipes()).toEqual({ leading: [], trailing: [] });
});

it("shows a thread in play with its state, where it runs, its branch and its age", async () => {
  const host = await draw(row({ live: "needs-input", branch: "feature/sync-worker" }));
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Needs you");
  expect(byId(host, "mobile-thread-row-branch-code-t")?.textContent).toBe("feature/sync-worker");
  expect(host.textContent).toContain("Studio Mac");
  expect(host.textContent).toContain("11m");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Needs you, Octant, Studio Mac, Branch feature/sync-worker",
  );
});

it("shows a quiet thread's age in the same column, with no state beside its place", async () => {
  const host = await draw(row({}));
  expect(byId(host, "mobile-thread-row-state-code-t")).toBeNull();
  expect(host.textContent).toContain("Studio Mac");
  expect(host.textContent).toContain("11m");
});

it("leaves the computer out where a list runs on one, and says it to a screen reader still", async () => {
  const oneComputer = async (fields: Partial<MobileInboxRow>) => {
    await act(async () =>
      mounted?.root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRow, {
            row: row(fields),
            namesComputer: false,
            last: true,
            onOpen: session.open,
          }),
        ),
      ),
    );
    return mounted?.host as HTMLElement;
  };
  await draw(row({}));
  // A quiet thread is then its title and its age, on one line.
  const quiet = await oneComputer({});
  expect(quiet.textContent).not.toContain("Studio Mac");
  expect(byId(quiet, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Studio Mac",
  );
  // The branch takes the room beside the state.
  const working = await oneComputer({ live: "working", branch: "feature/sync-worker" });
  const branch = byId(working, "mobile-thread-row-branch-code-t");
  expect(branch?.textContent).toBe("feature/sync-worker");
  expect(
    branch?.parentElement?.contains(byId(working, "mobile-thread-row-state-code-t") ?? null),
  ).toBe(true);
  expect(working.textContent).not.toContain("Studio Mac");
});

it("keeps the Project visible in the sidebar while the thread is working", async () => {
  const host = await draw(row({ live: "working", projectId: "p" }), true);
  expect(byId(host, "mobile-thread-row-project-mark-code-t")).not.toBeNull();
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Working");
  expect(host.textContent).toContain("Studio Mac");
  // Eight turning dots, which the word beside them says aloud.
  expect([...host.querySelectorAll("div")].some((box) => box.childElementCount === 8)).toBe(true);
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Octant, Studio Mac",
  );
});

it("shows a settled thread as one line: its title and how long ago it settled", async () => {
  const host = await draw(
    row({
      branch: "feature/sync-worker",
      completedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    }),
  );
  expect(byId(host, "mobile-thread-row-title-code-t")?.textContent).toBe(
    "Speed up the sync worker",
  );
  expect(host.textContent).toContain("2d");
  expect(host.textContent).not.toContain("Studio Mac");
  expect(byId(host, "mobile-thread-row-branch-code-t")).toBeNull();
  // What the line leaves out is still spoken.
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Settled 2 days ago, Octant, Studio Mac",
  );
});

it("draws the Project's own icon in place of its landscape, where it has one", async () => {
  const drawn = await draw(row({ projectId: "p" }));
  expect(byId(drawn, "mobile-thread-row-project-mark-code-t")).not.toBeNull();
  expect(byId(drawn, "mobile-thread-row-project-icon-code-t")).toBeNull();
  await act(async () => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;

  picture.uri = "data:image/png;base64,iVBORw0KGgo=";
  try {
    const pictured = await draw(row({ projectId: "p" }));
    expect(byId(pictured, "mobile-thread-row-project-icon-code-t")).not.toBeNull();
    expect(byId(pictured, "mobile-thread-row-project-mark-code-t")).toBeNull();
    // The picture adds nothing a screen reader needs: the row still names the Project.
    expect(byId(pictured, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
      "Octant",
    );
  } finally {
    picture.uri = undefined;
  }
});

it("keeps the title and request visible when all other details are hidden", async () => {
  const host = await draw(row({ live: "needs-input", branch: "feature/private" }), true, [
    "project",
    "computer",
    "age",
    "branch",
  ]);
  expect(host.textContent).toBe("Speed up the sync workerNeeds you");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Needs you",
  );
});

it("keeps the running status without announcing a hidden timestamp", async () => {
  const host = await draw(row({ live: "working" }), false, ["age"]);
  expect(host.textContent).not.toContain("11m");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Working, Octant, Studio Mac",
  );
});

it("moves its age and ends its snooze as the minutes pass, with no new data", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-17T10:00:20.000Z") });
  try {
    const shown = row({
      freshness: "2026-12-17T09:55:20.000Z",
      snooze: { at: "2026-12-17T09:55:20.000Z", until: "2026-12-17T10:02:00.000Z" },
    });
    const label = () => byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label");
    const host = await draw(shown);
    expect(label()).toContain("Wakes in 2 minutes");
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(label()).toContain("Wakes in 1 minute");
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Snooze ended");
    expect(host.textContent).toContain("6m");
  } finally {
    vi.useRealTimers();
  }
});

it("leaves Finished to the heading over it, and still says it to a screen reader", async () => {
  const finished = row({ unread: true });
  const host = await draw(finished);
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Finished");
  await renderRow(finished, false, [], undefined, true);
  expect(byId(host, "mobile-thread-row-state-code-t")).toBeNull();
  expect(byId(host, "mobile-thread-row-unread-code-t")).not.toBeNull();
  expect(host.textContent).toContain("Studio Mac");
  expect(host.textContent).toContain("11m");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Finished",
  );
  // The heading says nothing of a thread that reads something else.
  await renderRow({ ...finished, latestTurnFailed: true }, false, [], undefined, true);
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Failed");
});

it("shows a timestamped host-derived progress line on coordinator rows only", async () => {
  const progress = {
    text: "Installer review is waiting on checks",
    updatedAt: decodeUtcTimestamp("2026-12-17T09:58:00.000Z"),
    kind: "waiting" as const,
  };
  const host = await draw(
    row({
      coordinator: true,
      coordinatorProgress: progress,
    }),
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).toContain(
    "Installer review is waiting on checks",
  );
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Installer review is waiting on checks",
  );

  await renderRow(
    row({
      coordinatorProgress: progress,
    }),
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")).toBeNull();

  // Default (omitted progressAllowWorkerTitles) fails closed to genericText so hidden workers never leak.
  await renderRow(
    row({
      coordinator: true,
      coordinatorProgress: {
        text: "Secret payroll worker is running",
        genericText: "1 worker running",
        updatedAt: decodeUtcTimestamp("2026-12-17T09:58:00.000Z"),
        kind: "working" as const,
      },
    }),
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).toContain(
    "1 worker running",
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).not.toContain(
    "Secret payroll worker",
  );

  // When worker titles are explicitly allowed, displays detailed text.
  await renderRow(
    row({
      coordinator: true,
      coordinatorProgress: {
        text: "Secret payroll worker is running",
        genericText: "1 worker running",
        updatedAt: decodeUtcTimestamp("2026-12-17T09:58:00.000Z"),
        kind: "working" as const,
      },
    }),
    false,
    [],
    undefined,
    undefined,
    true,
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).toContain(
    "Secret payroll worker is running",
  );

  // When worker titles are disallowed, falls back to genericText without leaking worker names.
  await renderRow(
    row({
      coordinator: true,
      coordinatorProgress: {
        text: "Secret payroll worker is running",
        genericText: "1 worker running",
        updatedAt: decodeUtcTimestamp("2026-12-17T09:58:00.000Z"),
        kind: "working" as const,
      },
    }),
    false,
    [],
    undefined,
    undefined,
    false,
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).toContain(
    "1 worker running",
  );
  expect(byId(host, "mobile-thread-row-progress-code-t")?.textContent).not.toContain(
    "Secret payroll worker",
  );
});
