import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { UtcTimestamp } from "@octant/contracts";
import {
  RECENT_NOTIFICATION_UNAVAILABLE_TITLE,
  buildRecentNotificationsSnapshot,
  fetchAllHostsRecentNotifications,
} from "./recentNotifications";

const hostA = "11111111-1111-4111-8111-111111111111";
const hostB = "22222222-2222-4222-8222-222222222222";

function row(hostId: string, threadId: string, title: string): MobileInboxRow {
  return {
    hostId,
    threadId,
    mode: "code",
    title,
    status: "active",
    freshness: "2026-11-28T12:00:00.000Z",
  };
}

describe("recentNotifications", () => {
  it("merges recent notifications across computers newest first, resolves titles from session rows, and marks removed threads no longer available", () => {
    const knownRows = [
      row(hostA, "thread-a1", "Fix release build"),
      row(hostB, "thread-b1", "Deploy check"),
    ];
    const snapshot = buildRecentNotificationsSnapshot({
      knownRows,
      hosts: [
        {
          hostId: hostA,
          hostLabel: "Studio Mac",
          state: "loaded",
          deliveries: [
            {
              threadId: "thread-a1",
              kind: "approval-needed",
              outcome: "delivered",
              recordedAt: "2026-11-28T11:50:00.000Z" as UtcTimestamp,
            },
            {
              threadId: "thread-deleted",
              kind: "completion",
              outcome: "delivered",
              recordedAt: "2026-11-28T12:05:00.000Z" as UtcTimestamp,
            },
          ],
        },
        {
          hostId: hostB,
          hostLabel: "Build Mini",
          state: "push-unavailable",
          blocked: "host-no-credentials",
          deliveries: [
            {
              threadId: "thread-b1",
              kind: "failure",
              taskUpdate: "checks-failed",
              outcome: "failed",
              recordedAt: "2026-11-28T12:00:00.000Z" as UtcTimestamp,
            },
          ],
        },
      ],
    });

    expect(snapshot.rows.map((entry) => entry.threadId)).toEqual([
      "thread-deleted",
      "thread-b1",
      "thread-a1",
    ]);
    expect(snapshot.rows[0]?.available).toBe(false);
    expect(snapshot.rows[0]?.title).toBe(RECENT_NOTIFICATION_UNAVAILABLE_TITLE);
    expect(snapshot.rows[0]?.row).toBeUndefined();

    expect(snapshot.rows[1]?.available).toBe(true);
    expect(snapshot.rows[1]?.title).toBe("Deploy check");
    expect(snapshot.rows[1]?.kindLabel).toBe("Pull request checks failed");
    expect(snapshot.rows[1]?.row?.threadId).toBe("thread-b1");

    expect(snapshot.rows[2]?.available).toBe(true);
    expect(snapshot.rows[2]?.title).toBe("Fix release build");
    expect(snapshot.rows[2]?.kindLabel).toBe("Approval needed");

    expect(snapshot.notices).toEqual([
      {
        hostId: hostB,
        hostLabel: "Build Mini",
        kind: "push-unavailable",
        message:
          "Add an Apple push key or Google service account in Settings › Notifications on Build Mini.",
      },
    ]);
  });

  it("marks computers with no active transport as stale or unreachable", async () => {
    const results = await fetchAllHostsRecentNotifications({
      hosts: [
        { hostId: hostA, label: "Studio Mac" },
        { hostId: hostB, label: "Offline Mini" },
      ],
      platform: "ios",
      transports: [
        {
          hostId: hostA,
          authenticatedFetch: async ({ path }) => {
            if (path === "/api/remote/auth/push-deliveries") {
              return Response.json({ hostId: hostA, deliveries: [] });
            }
            return Response.json({ status: "unavailable", reason: "off" });
          },
        },
      ],
    });

    expect(results).toEqual([
      {
        hostId: hostA,
        hostLabel: "Studio Mac",
        deliveries: [],
        state: "push-unavailable",
        blocked: "host-push-off",
      },
      { hostId: hostB, hostLabel: "Offline Mini", deliveries: [], state: "stale-or-unreachable" },
    ]);
  });
});
