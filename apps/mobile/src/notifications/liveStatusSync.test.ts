import { describe, expect, it, vi } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import {
  LIVE_STATUS_LIMITS,
  isLiveStatusRowOutOfDate,
} from "@octant/domain/push-notification-policy";
import { forgetPhoneNotificationsForHost } from "./enablePhoneNotifications";
import { createLiveStatusPreferencesStore } from "./liveStatusPreferences";
import { buildMobileLiveStatusPayload, buildMobileWidgetSnapshot } from "./liveStatusSync";
import { createUnavailableNotificationPermissionPort } from "./notificationPermissionPort";
import { createPushRegistrationBook } from "./pushRegistrationBook";

const hostA = "11111111-1111-4111-8111-111111111111";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    deleteItem: async (key: string) => {
      map.delete(key);
    },
  };
}

describe("liveStatusSync & preferences", () => {
  it("uses the current turn start and counts during work and waits, never the thread update or ask text", () => {
    const turnStartedAt = "2026-11-28T11:40:00.000Z";
    const turnProgress = { completed: 1, total: 4 };
    const row: MobileInboxRow = {
      hostId: hostA,
      mode: "work",
      threadId: "busy",
      title: "Private",
      status: "running",
      freshness: "2026-11-28T11:58:00.000Z",
      turnStartedAt,
      turnProgress,
    };
    const { payload } = buildMobileLiveStatusPayload({
      hostId: hostA,
      computerName: "Home",
      threadTitles: false,
      projectName: () => "Hidden",
      sequence: 3,
      nowMs: Date.parse("2026-11-28T12:00:00.000Z"),
      rows: [
        row,
        {
          ...row,
          threadId: "ask",
          waitingAsk: { label: "Question", question: true, text: "Private" },
        },
        { ...row, threadId: "approval", live: "needs-input", awaitingKind: "approval" },
        { ...row, threadId: "finished", status: "active", unread: true },
        { ...row, threadId: "future", turnStartedAt: "2026-11-28T13:00:00.000Z" },
      ],
    });
    expect(payload.rows.slice(0, 3)).toMatchObject([
      { status: "approval-needed", turnStartedAt, turnProgress },
      { status: "needs-input", turnStartedAt, turnProgress },
      { status: "working", turnStartedAt, turnProgress },
    ]);
    expect(payload.rows.at(-1)).not.toHaveProperty("turnProgress");
    expect(payload.rows.at(-1)).not.toHaveProperty("turnStartedAt");
    expect(payload.rows.find((item) => item.threadId === "future")).not.toHaveProperty(
      "turnStartedAt",
    );
    expect(JSON.stringify(payload)).not.toMatch(/private|hidden/i);
  });
  it("applies each widget view before the row limit and keeps hidden names out of its identity", () => {
    const row: MobileInboxRow = {
      hostId: hostA,
      mode: "code",
      threadId: "picked",
      projectId: "private-id",
      title: "Details",
      status: "running",
      freshness: "2026-11-28T11:58:00.000Z",
    };
    const id = "70000000-1111-4111-8111-111111111111";
    const input = {
      hosts: [{ hostId: hostA, label: "Home" }],
      rows: [
        ...Array.from({ length: 6 }, (_, i) => ({
          ...row,
          threadId: String(i),
          projectId: "other",
          status: "failed" as const,
        })),
        row,
        { ...row, mode: "work" as const, threadId: "work" },
        { ...row, hostId: "elsewhere", threadId: "different" },
      ],
      projectName: () => "Private project",
      threadTitlesForHost: () => false,
      nowMs: 1000,
      viewsByHost: new Map([
        [
          hostA,
          {
            hidden: { projects: [], activity: [] },
            filters: [{ id, name: "Personal", mode: "code" as const, projectIds: ["private-id"] }],
          },
        ],
      ]),
    };
    const snapshot = buildMobileWidgetSnapshot(input);
    expect(snapshot.hosts[0]?.rows).toHaveLength(5);
    expect(snapshot.filters?.[0]?.host.rows.map((r) => r.threadId)).toEqual(["picked"]);
    expect(snapshot.filters?.[0]?.host.counts).toEqual({
      needsYou: 0,
      working: 1,
      done: 0,
      failed: 0,
    });
    expect(JSON.stringify(snapshot.filters)).not.toMatch(/private|personal|details/i);
    const shown = buildMobileWidgetSnapshot({ ...input, threadTitlesForHost: () => true });
    expect(shown.filters?.[0]?.name).toBe("Personal");
    expect(shown.filters?.[0]?.id).toBe(snapshot.filters?.[0]?.id);
    expect(buildMobileWidgetSnapshot({ ...input, viewsByHost: new Map() }).filters ?? []).toEqual(
      [],
    );
  });

  it("fills the widget's free rows with open threads at rest, named, newest first and never counted", () => {
    const rest = (threadId: string, minute: number, extra: Partial<MobileInboxRow> = {}) =>
      ({
        hostId: hostA,
        mode: "work",
        threadId,
        title: `Thread ${threadId}`,
        status: "ready",
        freshness: `2026-11-28T11:${minute}:00.000Z`,
        ...extra,
      }) satisfies MobileInboxRow;
    const input = {
      hosts: [{ hostId: hostA, label: "Home" }],
      rows: [
        rest("a", 10),
        rest("b", 20),
        rest("c", 30),
        rest("d", 40),
        rest("e", 50),
        rest("f", 55),
        rest("run", 12, { status: "running" }),
        rest("settled", 58, { completedAt: "2026-11-28T11:58:00.000Z" }),
        rest("archived", 59, { status: "archived" }),
        rest("asleep", 57, { snooze: { until: "2026-12-28T11:58:00.000Z" } as never }),
        rest("elsewhere", 58, { hostId: "elsewhere" }),
      ],
      projectName: () => "Atlas",
      threadTitlesForHost: () => true,
      nowMs: Date.parse("2026-11-28T12:00:00.000Z"),
    };
    const shown = buildMobileWidgetSnapshot(input).hosts[0];
    expect(shown?.rows.map((row) => `${row.threadId} ${row.status}`)).toEqual([
      "run working",
      "f recent",
      "e recent",
      "d recent",
      "c recent",
      "b recent",
    ]);
    expect(shown?.rows[1]).toMatchObject({ title: "Thread f", projectName: "Atlas" });
    expect(shown?.counts).toEqual({ needsYou: 0, failed: 0, working: 1, done: 0 });
    expect(shown).not.toHaveProperty("namesHidden");

    // Without its name such a row says nothing: the widget says why instead.
    const hidden = buildMobileWidgetSnapshot({ ...input, threadTitlesForHost: () => false });
    expect(hidden.hosts[0]).toMatchObject({ rows: [{ threadId: "run" }], namesHidden: true });
    expect(JSON.stringify(hidden)).not.toMatch(/Thread|Atlas/);
    const bare = buildMobileWidgetSnapshot({
      ...input,
      rows: [rest("run", 12, { status: "running" })],
      threadTitlesForHost: () => false,
    });
    expect(bare.hosts[0]).not.toHaveProperty("namesHidden");
  });

  it("omits thread titles and project names when Show thread names is off and orders at most five rows", () => {
    const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
    const rows: ReadonlyArray<MobileInboxRow> = [
      {
        hostId: hostA,
        threadId: "t-done",
        mode: "chat",
        title: "Done one",
        status: "active",
        unread: true,
        freshness: "2026-11-28T11:59:00.000Z",
      },
      {
        hostId: hostA,
        threadId: "t-work-1",
        mode: "code",
        title: "Build feature",
        projectId: "p1",
        status: "running",
        freshness: "2026-11-28T11:58:00.000Z",
      },
      {
        hostId: hostA,
        threadId: "t-fail",
        mode: "work",
        title: "Failed job",
        projectId: "p1",
        status: "failed",
        freshness: "2026-11-28T11:57:00.000Z",
      },
      {
        hostId: hostA,
        threadId: "t-approve",
        mode: "code",
        title: "Needs approval",
        projectId: "p1",
        status: "waiting-approval",
        freshness: "2026-11-28T11:56:00.000Z",
      },
      {
        hostId: hostA,
        threadId: "t-input",
        mode: "work",
        title: "Needs answer",
        projectId: "p1",
        status: "needs-input",
        freshness: "2026-11-28T11:55:00.000Z",
      },
      {
        hostId: hostA,
        threadId: "t-work-2",
        mode: "code",
        title: "Extra working",
        projectId: "p1",
        status: "running",
        freshness: "2026-11-28T11:54:00.000Z",
      },
    ];

    const namesOff = buildMobileLiveStatusPayload({
      hostId: hostA,
      computerName: "Studio Mac",
      rows,
      projectName: () => "Octant",
      threadTitles: false,
      sequence: 1,
      nowMs,
    });

    expect(namesOff.hasActiveTurn).toBe(true);
    // The computer's rule: work that is running or waiting keeps a card, and a
    // finished or failed run alone starts none.
    const turnOf = (...threadIds: ReadonlyArray<string>) =>
      buildMobileLiveStatusPayload({
        hostId: hostA,
        computerName: "Studio Mac",
        rows: rows.filter((row) => threadIds.includes(row.threadId)),
        projectName: () => "Octant",
        threadTitles: false,
        sequence: 1,
        nowMs,
      });
    expect(turnOf("t-work-1").hasActiveTurn).toBe(true);
    expect(turnOf("t-approve").hasActiveTurn).toBe(true);
    expect(turnOf("t-input").hasActiveTurn).toBe(true);
    expect(turnOf("t-fail").hasActiveTurn).toBe(false);
    expect(turnOf("t-fail").payload.counts).toEqual({
      needsYou: 0,
      failed: 1,
      working: 0,
      done: 0,
    });
    expect(turnOf("t-done", "t-fail").hasActiveTurn).toBe(false);
    expect(turnOf().hasActiveTurn).toBe(false);
    expect(namesOff.payload.counts).toEqual({ needsYou: 2, failed: 1, working: 2, done: 1 });
    expect(namesOff.payload.rows.map((entry) => entry.threadId)).toEqual([
      "t-approve",
      "t-input",
      "t-fail",
      "t-work-1",
      "t-work-2",
    ]);
    expect(
      namesOff.payload.rows.every(
        (entry) => entry.title === undefined && entry.projectName === undefined,
      ),
    ).toBe(true);

    // Unfinished rows go out of date exactly 10 minutes after last refresh; done/failed stay settled.
    expect(
      isLiveStatusRowOutOfDate(
        "working",
        namesOff.payload.staleAt,
        nowMs + LIVE_STATUS_LIMITS.staleAfterMs - 1,
      ),
    ).toBe(false);
    expect(
      isLiveStatusRowOutOfDate(
        "working",
        namesOff.payload.staleAt,
        nowMs + LIVE_STATUS_LIMITS.staleAfterMs,
      ),
    ).toBe(true);
    expect(
      isLiveStatusRowOutOfDate(
        "approval-needed",
        namesOff.payload.staleAt,
        nowMs + LIVE_STATUS_LIMITS.staleAfterMs,
      ),
    ).toBe(true);
    expect(
      isLiveStatusRowOutOfDate(
        "done",
        namesOff.payload.staleAt,
        nowMs + LIVE_STATUS_LIMITS.staleAfterMs,
      ),
    ).toBe(false);
    expect(
      isLiveStatusRowOutOfDate(
        "failed",
        namesOff.payload.staleAt,
        nowMs + LIVE_STATUS_LIMITS.staleAfterMs,
      ),
    ).toBe(false);

    // Widget snapshot honors Show thread names per computer and scrubs secret-shaped labels.
    const widgetSnapshot = buildMobileWidgetSnapshot({
      hosts: [{ hostId: hostA, label: "Studio Mac" }],
      rows: [
        {
          hostId: hostA,
          threadId: "t-secret",
          mode: "code",
          title: "Use sk-ant-api03-123456789012345678901234567890",
          status: "running",
          freshness: "2026-11-28T11:58:00.000Z",
        },
        {
          hostId: hostA,
          threadId: "t-clean",
          mode: "code",
          title: "Refactor parser",
          projectId: "p1",
          status: "running",
          freshness: "2026-11-28T11:59:00.000Z",
        },
      ],
      projectName: () => "Octant",
      threadTitlesForHost: () => true,
      nowMs,
    });
    expect(widgetSnapshot.hosts[0]?.rows[0]?.title).toBe("Refactor parser");
    expect(widgetSnapshot.hosts[0]?.rows[0]?.projectName).toBe("Octant");
    expect(widgetSnapshot.hosts[0]?.rows[1]?.title).toBeUndefined();
  });

  it("clears notifications, Live Activities, widget rows, and live-status tokens when removing or revoking a computer", async () => {
    const endLiveStatus = vi.fn(async () => undefined);
    const removeWidgetHost = vi.fn(async () => undefined);
    const forgetHost = vi.fn(async () => undefined);
    const permission = {
      ...createUnavailableNotificationPermissionPort("ios"),
      endLiveStatus,
      removeWidgetHost,
      forgetHost,
    };
    const book = createPushRegistrationBook(memoryStorage());
    const livePrefs = createLiveStatusPreferencesStore(memoryStorage());
    await livePrefs.set(hostA, { liveStatus: true, threadTitles: true });

    const paths: Array<string> = [];
    await forgetPhoneNotificationsForHost({
      hostId: hostA,
      permission,
      book,
      liveStatusPreferences: livePrefs,
      transport: {
        hostId: hostA,
        authenticatedFetch: async ({ path }) => {
          paths.push(path);
          return Response.json({ result: "cleared", occurredAt: "2026-11-28T12:00:00.000Z" });
        },
      },
    });

    expect(paths).toContain("/api/remote/auth/push-token");
    expect(paths).toContain("/api/remote/auth/live-status-token");
    expect(endLiveStatus).toHaveBeenCalledWith(hostA);
    expect(removeWidgetHost).toHaveBeenCalledWith(hostA);
    expect(forgetHost).toHaveBeenCalledWith(hostA);
    // A removed computer's choices are forgotten with it.
    await expect(livePrefs.get(hostA)).resolves.toEqual({ hostId: hostA, threadTitles: false });
    await expect(livePrefs.list()).resolves.toEqual([]);

    // One that stays paired has live status turned off: with no choice left
    // it would be on again wherever the computer can send to this phone. The
    // off is marked as going with the notifications.
    await livePrefs.set(hostA, { liveStatus: true, threadTitles: true });
    await forgetPhoneNotificationsForHost({
      hostId: hostA,
      permission,
      book,
      liveStatusPreferences: livePrefs,
      liveStatusChoice: "off",
    });
    await expect(livePrefs.get(hostA)).resolves.toEqual({
      hostId: hostA,
      liveStatus: false,
      offWithNotifications: true,
      threadTitles: false,
    });

    // An off the person chose with the switch stays theirs.
    await livePrefs.set(hostA, { liveStatus: false, threadTitles: true });
    await forgetPhoneNotificationsForHost({
      hostId: hostA,
      permission,
      book,
      liveStatusPreferences: livePrefs,
      liveStatusChoice: "off",
    });
    await expect(livePrefs.get(hostA)).resolves.toEqual({
      hostId: hostA,
      liveStatus: false,
      threadTitles: false,
    });
  });
});

it("orders the widget before limiting rows, keeping questions and failures first without leaking private project order", () => {
  const common = {
    hostId: hostA,
    mode: "code",
    title: "Private",
    status: "active",
    unread: true,
  } as const;
  const rows: MobileInboxRow[] = Array.from({ length: 7 }, (_, i) => ({
    ...common,
    threadId: String(i),
    freshness: `2026-12-01T10:0${i}:00.000Z`,
  }));
  rows.push(
    {
      ...common,
      threadId: "settled",
      freshness: "2026-12-02T00:00:00Z",
      latestTurnFailed: true,
      completedAt: "2026-12-02T00:00:00Z",
    },
    { ...common, threadId: "failure", freshness: "2026-11-01T00:00:00Z", latestTurnFailed: true },
    {
      ...common,
      threadId: "question",
      freshness: "2026-11-01T00:00:00Z",
      waitingAsk: { label: "Answer", question: true },
    },
    {
      ...common,
      threadId: "run",
      freshness: "2026-11-02T00:00:00Z",
      live: "working",
      latestTurnFailed: true,
    },
  );
  const list = (arrangement: "status" | "projects", names = true) =>
    buildMobileWidgetSnapshot({
      hosts: [{ hostId: hostA, label: "Studio" }],
      rows,
      arrangement,
      nowMs: 0,
      threadTitlesForHost: () => names,
      projectName: (row) => (row.threadId === "0" ? "Alpha" : "Zulu"),
    }).hosts[0]?.rows.map((r) => r.threadId);
  expect(list("status")).toEqual(["question", "failure", "run", "6", "5"]);
  expect(list("projects")).toEqual(["question", "failure", "0", "6", "5"]);
  // With names hidden, the Projects order falls back to newest first.
  expect(list("projects", false)).toEqual(["question", "failure", "6", "5", "4"]);
});
