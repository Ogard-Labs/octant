import type { ThreadRoute } from "@octant/contracts/thread-route";
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  restoreArchivedMobileThread,
  setMobileThreadRest,
  setMobileUsageResume,
} from "./mobileThreadRestClient";

const threadId = "60000000-0000-4000-8000-000000000001";

function recordingTransport(answer: () => Response) {
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: async ({ path, body }) => {
      sent.push({ path, body: JSON.parse(String(body)) as Record<string, unknown> });
      return answer();
    },
  };
  return { transport, sent };
}

describe("changing a thread's place in the list from the phone", () => {
  it("keeps the settle record for Undo even if the thread leaves the list", async () => {
    const at = "2026-12-21T10:00:00.000Z";
    const settledFrom = { at, activityAt: "2026-12-18T09:00:00.000Z" };
    const { transport } = recordingTransport(() =>
      Response.json({
        kind: "thread-updated",
        thread: {
          id: threadId,
          title: "Schedule",
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          createdAt: settledFrom.activityAt,
          updatedAt: at,
          completedAt: at,
          settledFrom,
          version: 5,
        },
      }),
    );
    const result = await setMobileThreadRest({
      transport,
      row: { mode: "chat", threadId, version: 4 },
      action: { kind: "put-away" },
    });
    expect(result).toEqual({ status: "done", version: 5, settledFrom });
  });

  it("snoozes a folder thread with the version the phone read", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "Snoozing is paused." }), { status: 400 }),
    );
    const result = await setMobileThreadRest({
      transport,
      row: { mode: "work", threadId, version: 7 },
      action: { kind: "snooze", until: "2026-11-15T09:00:00.000Z" },
    });
    expect(sent).toEqual([
      {
        path: "/api/work/threads/commands",
        body: {
          kind: WIRE_THREAD_COMMAND.folder.snooze,
          threadId,
          expectedVersion: 7,
          until: "2026-11-15T09:00:00.000Z",
        },
      },
    ]);
    expect(result).toEqual({ status: "refused", message: "Snoozing is paused." });
  });

  it("pins a Chat and a folder thread through their own commands, and shows an older host's refusal in its words", async () => {
    const { transport, sent } = recordingTransport(
      () =>
        new Response(JSON.stringify({ message: "This computer does not know that command." }), {
          status: 400,
        }),
    );
    const chat = await setMobileThreadRest({
      transport,
      row: { mode: "chat", threadId, version: 1 },
      action: { kind: "pin", pinned: true },
    });
    await setMobileThreadRest({
      transport,
      row: { mode: "work", threadId, version: 2 },
      action: { kind: "pin", pinned: false },
    });
    expect(sent).toEqual([
      {
        path: "/api/chat/commands",
        body: { kind: WIRE_THREAD_COMMAND.text.pin, pinned: true, threadId, expectedVersion: 1 },
      },
      {
        path: "/api/work/threads/commands",
        body: { kind: WIRE_THREAD_COMMAND.folder.pin, pinned: false, threadId, expectedVersion: 2 },
      },
    ]);
    expect(chat).toEqual({
      status: "refused",
      message: "This computer does not know that command.",
    });
  });

  it("marks the Undo of a Settle only where the computer recorded that Settle", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "This thread is archived." }), { status: 400 }),
    );
    const settledFrom = { at: "2026-12-21T10:00:00.000Z", activityAt: "2026-12-18T09:00:00.000Z" };
    const marked = await setMobileThreadRest({
      transport,
      row: { mode: "code", threadId, version: 3, settledFrom },
      action: { kind: "reopen", undoesSettle: true },
    });
    // A computer that predates the mark records no Settle, and refuses a field it does not know.
    await setMobileThreadRest({
      transport,
      row: { mode: "work", threadId, version: 4 },
      action: { kind: "reopen", undoesSettle: true },
    });
    await setMobileThreadRest({
      transport,
      row: { mode: "chat", threadId, version: 1, settledFrom },
      action: { kind: "reopen" },
    });
    expect(sent.map((entry) => entry.body)).toEqual([
      {
        kind: WIRE_THREAD_COMMAND.checkout.reopen,
        undoesSettle: true,
        threadId,
        expectedVersion: 3,
      },
      { kind: WIRE_THREAD_COMMAND.folder.reopen, threadId, expectedVersion: 4 },
      { kind: WIRE_THREAD_COMMAND.text.reopen, threadId, expectedVersion: 1 },
    ]);
    // A refused Undo shows the computer's own words and is not sent again.
    expect(marked).toEqual({ status: "refused", message: "This thread is archived." });
  });

  it.each([
    [409, "The thread changed on the host. Refresh and try again."],
    [403, "This host does not let this device change that."],
  ])("sends a refused Undo once and shows its own sentence (%s)", async (status, message) => {
    const { transport, sent } = recordingTransport(() => new Response("{}", { status }));
    const result = await setMobileThreadRest({
      transport,
      row: {
        mode: "work",
        threadId,
        version: 2,
        settledFrom: { at: "2026-12-21T10:00:00.000Z", activityAt: "2026-12-18T09:00:00.000Z" },
      },
      action: { kind: "reopen", undoesSettle: true },
    });
    expect(sent).toHaveLength(1);
    expect(result).toEqual({ status: "refused", message });
  });

  it("says the thread changed when the host answers that the version is stale", async () => {
    const { transport } = recordingTransport(() => new Response("{}", { status: 409 }));
    const result = await setMobileThreadRest({
      transport,
      row: { mode: "code", threadId, version: 3 },
      action: { kind: "put-away" },
    });
    expect(result).toEqual({
      status: "refused",
      message: "The thread changed on the host. Refresh and try again.",
    });
  });

  it("binds a Code resume to the stopped operation and a Work resume to the stopped turn", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "No usage-limited stop." }), { status: 400 }),
    );
    await setMobileUsageResume({
      transport,
      row: { mode: "code", threadId, version: 2 },
      action: { kind: "schedule", turnId: "op-1" },
    });
    await setMobileUsageResume({
      transport,
      row: { mode: "work", threadId, version: 4 },
      action: { kind: "schedule", turnId: "turn-1" },
    });
    expect(sent.map((entry) => entry.body)).toEqual([
      {
        kind: WIRE_THREAD_COMMAND.checkout.scheduleUsageResume,
        operationId: "op-1",
        threadId,
        expectedVersion: 2,
      },
      {
        kind: WIRE_THREAD_COMMAND.folder.scheduleUsageResume,
        turnId: "turn-1",
        threadId,
        expectedVersion: 4,
      },
    ]);
  });

  it("renames, archives and restores through the commands the desktop sends", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "No." }), { status: 400 }),
    );
    const send = (mode: ThreadRoute, action: Parameters<typeof setMobileThreadRest>[0]["action"]) =>
      setMobileThreadRest({ transport, row: { mode, threadId, version: 5 }, action });
    await send("chat", { kind: "rename", title: "New name" });
    await send("work", { kind: "archive" });
    await send("code", { kind: "unarchive" });
    expect(sent.map((entry) => [entry.path, entry.body])).toEqual([
      [
        "/api/chat/commands",
        { kind: WIRE_THREAD_COMMAND.text.rename, title: "New name", threadId, expectedVersion: 5 },
      ],
      [
        "/api/work/threads/commands",
        {
          kind: WIRE_THREAD_COMMAND.folder.changeLifecycle,
          lifecycle: "archived",
          threadId,
          expectedVersion: 5,
        },
      ],
      [
        "/api/code/commands",
        {
          kind: WIRE_THREAD_COMMAND.checkout.changeLifecycle,
          lifecycle: "active",
          threadId,
          expectedVersion: 5,
        },
      ],
    ]);
  });

  it.each(["code", "work"] as const)(
    "settles and reopens %s threads using only the versioned rest commands",
    async (mode) => {
      const { transport, sent } = recordingTransport(() => new Response("{}", { status: 400 }));
      const row = { mode, threadId, version: 5 };
      await setMobileThreadRest({ transport, row, action: { kind: "put-away" } });
      await setMobileThreadRest({ transport, row, action: { kind: "reopen" } });
      expect(sent.map((entry) => entry.body)).toEqual([
        { kind: `complete-${mode}-thread`, threadId, expectedVersion: 5 },
        { kind: `reopen-${mode}-thread`, threadId, expectedVersion: 5 },
      ]);
    },
  );

  it("shows the host's refusal when an archive carries a stale version", async () => {
    const { transport } = recordingTransport(() => new Response("{}", { status: 409 }));
    const result = await setMobileThreadRest({
      transport,
      row: { mode: "chat", threadId, version: 2 },
      action: { kind: "archive" },
    });
    expect(result).toEqual({
      status: "refused",
      message: "The thread changed on the host. Refresh and try again.",
    });
  });

  it("restores an archived thread with the version the archive now holds", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "No." }), { status: 400 }),
    );
    await restoreArchivedMobileThread({
      transport,
      row: { mode: "code", threadId },
      readArchive: async () => ({
        rows: [
          {
            hostId: "h",
            mode: "code",
            threadId,
            title: "t",
            status: "active",
            freshness: "",
            version: 9,
          },
        ],
      }),
    });
    expect(sent.map((entry) => entry.body)).toEqual([
      {
        kind: WIRE_THREAD_COMMAND.checkout.changeLifecycle,
        lifecycle: "active",
        threadId,
        expectedVersion: 9,
      },
    ]);
    const gone = await restoreArchivedMobileThread({
      transport,
      row: { mode: "code", threadId },
      readArchive: async () => ({ rows: [] }),
    });
    expect(gone.status).toBe("refused");
  });

  it("restores an archived thread without reading the computer's list when the archive named the new version", async () => {
    const { transport, sent } = recordingTransport(
      () => new Response(JSON.stringify({ message: "No." }), { status: 400 }),
    );
    await restoreArchivedMobileThread({
      transport,
      row: { mode: "code", threadId, version: 12 },
      readArchive: async () => {
        throw new Error("The thread list is not read.");
      },
    });
    expect(sent.map((entry) => entry.body)).toEqual([
      {
        kind: WIRE_THREAD_COMMAND.checkout.changeLifecycle,
        lifecycle: "active",
        threadId,
        expectedVersion: 12,
      },
    ]);
  });

  it("reports the version a Code archive left the thread at", async () => {
    const { transport } = recordingTransport(
      () =>
        new Response(
          JSON.stringify({
            kind: "thread-lifecycle-changed",
            threadId,
            lifecycle: "archived",
            version: 9,
          }),
        ),
    );
    const result = await setMobileThreadRest({
      transport,
      row: { mode: "code", threadId, version: 8 },
      action: { kind: "archive" },
    });
    expect(result).toEqual({ status: "done", version: 9 });
  });
});
