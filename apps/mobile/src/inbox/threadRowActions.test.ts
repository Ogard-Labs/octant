import { describe, expect, it } from "vitest";
import type { MobileInboxRow } from "@octant/client-runtime";
import type { MobileThreadRestResult } from "@octant/client-runtime";
import {
  reopenSettledThreads,
  settleAllSummary,
  settleableRows,
  settleThreads,
  threadRowActions,
} from "./threadRowActions";

const now = new Date("2026-11-25T08:00:00.000Z");
const row = (fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "host",
  mode: "chat",
  threadId: "thread",
  title: "Thread",
  status: "active",
  freshness: "2026-11-25T07:00:00.000Z",
  ...fields,
});
const said = (entry: MobileInboxRow) =>
  threadRowActions(entry, now).map((offer) =>
    offer.kind === "action"
      ? offer.action.label
      : offer.kind === "choice"
        ? `${offer.label} ▸`
        : `${offer.label}: ${offer.reason}`,
  );

describe("a thread row's actions", () => {
  it("offers Snooze, Settle and Pin on a quiet thread of every mode, and Mark done on a Code thread only", () => {
    for (const mode of ["chat", "work"] as const) {
      expect(said(row({ mode }))).toEqual([
        "Snooze ▸",
        "Settle",
        "Pin",
        "Never settle automatically",
        "Rename",
        "More ▸",
      ]);
      expect(said(row({ mode, pinned: true }))).toContain("Unpin");
    }
    expect(said(row({ mode: "code" }))).toEqual([
      "Snooze ▸",
      "Settle",
      "Pin",
      "Mark done",
      "Never settle automatically",
      "Rename",
      "More ▸",
    ]);
    expect(said(row({ mode: "code", pinned: true }))).toContain("Unpin");
  });

  it("offers Never, and Default on a thread already set to Never, as the host's own command", () => {
    const offer = (entry: MobileInboxRow) =>
      threadRowActions(entry, now).find(
        (item) => item.kind === "action" && item.action.id === "auto-settle",
      );
    expect(offer(row())).toMatchObject({
      action: { run: { kind: "auto-settle", autoSettle: "never" } },
    });
    expect(offer(row({ autoSettle: "never" }))).toMatchObject({
      action: {
        label: "Settle automatically by default",
        run: { kind: "auto-settle", autoSettle: "default" },
      },
    });
  });

  it("says why a thread cannot be settled instead of offering it", () => {
    expect(said(row({ live: "working" }))).toContain(
      "Settle: A turn is running. Settle it when it finishes.",
    );
    expect(said(row({ live: "needs-input" }))).toContain(
      "Settle: The agent is waiting on you. Answer it first.",
    );
  });

  it("offers the way back on a thread that is put away or asleep", () => {
    expect(said(row({ completedAt: "2026-11-25T07:30:00.000Z" }))).toContain("Un-settle");
    expect(
      said(
        row({
          snooze: { until: "2026-11-26T08:00:00.000Z", at: "2026-11-25T07:30:00.000Z" },
        }),
      ),
    ).toContain("Wake now");
  });
});

describe("a thread row's triage actions", () => {
  it("keeps only read marks and skips Tools off in a bulk settle even at Full", () => {
    const chat = row({ toolsOff: true, lastSequence: 4 });
    const ordinary = row({ threadId: "ordinary" });
    expect(said(chat)).toEqual(["Mark as unread"]);
    expect(settleableRows([chat, ordinary], () => ({ accessLevel: "full" }))).toEqual([ordinary]);
  });

  const more = (entry: MobileInboxRow) =>
    threadRowActions(entry, now).flatMap((offer) =>
      offer.kind === "choice" && offer.label === "More" ? offer.actions.map((a) => a.label) : [],
    );

  it("puts Archive last, alone under More, and Unarchive on an archived thread", () => {
    const offers = threadRowActions(row(), now);
    expect(offers.at(-1)).toMatchObject({ kind: "choice", label: "More" });
    expect(more(row())).toEqual(["Archive"]);
    expect(said(row({ status: "archived" }))).toContain("Unarchive");
    expect(more(row({ status: "archived" }))).toEqual([]);
  });

  it("offers Mark as unread on a read thread and Mark as read on an unread one, where a position is known", () => {
    expect(said(row({ lastSequence: 4 }))).toContain("Mark as unread");
    expect(said(row({ lastSequence: 4, unread: true }))).toContain("Mark as read");
    expect(said(row())).not.toContain("Mark as unread");
  });

  it("offers a session that may only watch nothing that changes the thread on its computer", () => {
    const offers = threadRowActions(row({ lastSequence: 4 }), now, { watchOnly: true });
    expect(
      offers.map((offer) => (offer.kind === "action" ? offer.action.label : offer.kind)),
    ).toEqual(["Mark as unread"]);
  });
});

describe("settling every thread under a heading", () => {
  const threads = ["a", "b", "c"].map((threadId) => row({ threadId, version: 3 }));
  const host = async (entry: MobileInboxRow): Promise<MobileThreadRestResult> =>
    entry.threadId === "b"
      ? { status: "refused", message: "A turn is running." }
      : { status: "done" };

  it("settles each thread the host accepts and names the ones it refused", async () => {
    const outcome = await settleThreads(threads, host);
    expect(outcome.settled.map((entry) => entry.threadId)).toEqual(["a", "c"]);
    expect(outcome.refused.map((entry) => [entry.row.threadId, entry.message])).toEqual([
      ["b", "A turn is running."],
    ]);
    expect(settleAllSummary(outcome)).toBe("Settled 2 · 1 refused");
    expect(settleAllSummary({ settled: threads, refused: [] })).toBe("Settled 3");
  });

  it("counts a computer that cannot be reached as refused rather than stopping", async () => {
    const outcome = await settleThreads(threads, async (entry) => {
      if (entry.threadId === "a") throw new Error("offline");
      return { status: "done" };
    });
    expect(outcome.settled.map((entry) => entry.threadId)).toEqual(["b", "c"]);
    expect(outcome.refused).toHaveLength(1);
  });

  it("re-opens exactly the threads that were settled", async () => {
    const outcome = await settleThreads(threads, host);
    const reopened: string[] = [];
    await reopenSettledThreads(outcome.settled, async (entry) => {
      reopened.push(entry.threadId);
      return { status: "done" };
    });
    expect(reopened).toEqual(["a", "c"]);
  });
});

describe("settling under a heading on a session that may only watch", () => {
  it("leaves out the rows of a computer this phone may only watch", () => {
    const rows = [
      row({ threadId: "a", hostId: "watching" }),
      row({ threadId: "b", hostId: "acting" }),
    ];
    const kept = settleableRows(rows, (hostId) =>
      hostId === "watching" ? { accessLevel: "read-only" } : { accessLevel: "full" },
    );
    expect(kept.map((entry) => entry.threadId)).toEqual(["b"]);
    expect(settleableRows(rows, () => undefined)).toHaveLength(2);
  });
});
