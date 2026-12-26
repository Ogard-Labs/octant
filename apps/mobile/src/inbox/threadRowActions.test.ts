import { describe, expect, it } from "vitest";
import type { MobileInboxRow, MobileThreadRestResult } from "@octant/client-runtime";
import { settleableRows, threadSelectionActions, threadRowActions } from "./threadRowActions";
import { runThreadChanges, selectionNotice, undoThreadChanges } from "./threadChanges";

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
  it("offers Snooze, Settle and Pin on a quiet thread of every mode", () => {
    for (const mode of ["chat", "work", "code"] as const) {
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
  });

  it.each(["work", "code"] as const)(
    "reopens a legacy %s mark even when the thread stayed in the list",
    (mode) => {
      const marked = row({ mode, legacyDone: true, version: 3 });
      expect(said(marked)).toContain("Reopen");
      expect(said(marked)).not.toContain("Settle");
      expect(said({ ...marked, completedAt: now.toISOString() })).toContain("Un-settle");
      expect(threadRowActions(marked, now, { watchOnly: true })).toEqual([]);
      expect(settleableRows([marked], () => ({ accessLevel: "full" }))).toEqual([]);
      expect(threadSelectionActions([marked], now, () => ({ accessLevel: "full" }))).toContainEqual(
        expect.objectContaining({ run: { kind: "reopen" } }),
      );
    },
  );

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
    const outcome = await runThreadChanges(threads, host);
    expect(outcome.changed.map((entry) => entry.threadId)).toEqual(["a", "c"]);
    expect(outcome.refused.map((entry) => [entry.row.threadId, entry.message])).toEqual([
      ["b", "A turn is running."],
    ]);
    expect(selectionNotice("put-away", outcome).text).toBe("Settled 2 · 1 refused");
    expect(selectionNotice("put-away", { changed: threads, refused: [] }).text).toBe("Settled 3");
  });

  it("counts a computer that cannot be reached as refused rather than stopping", async () => {
    const outcome = await runThreadChanges(threads, async (entry) => {
      if (entry.threadId === "a") throw new Error("offline");
      return { status: "done" };
    });
    expect(outcome.changed.map((entry) => entry.threadId)).toEqual(["b", "c"]);
    expect(outcome.refused).toHaveLength(1);
  });

  it("re-opens exactly the threads that were settled", async () => {
    const outcome = await runThreadChanges(threads, host);
    const reopened: string[] = [];
    await runThreadChanges(outcome.changed, async (entry) => {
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

describe("selecting threads across computers", () => {
  const a = row({ hostId: "one", version: 2, lastSequence: 6, pinned: true });
  const b = row({ hostId: "two", mode: "work", version: 8, lastSequence: 4 });
  const c = row({ hostId: "three", mode: "code", version: 4, lastSequence: 9 });
  const actions = (rows: ReadonlyArray<MobileInboxRow>, watch = "") => [
    ...new Set(
      threadSelectionActions(rows, now, (id) => ({
        accessLevel: id === watch ? "read-only" : "approve-and-steer",
      })).map((action) => action.run.kind),
    ),
  ];

  it("offers Reopen for a mixed selection of legacy marks and settled rows in either order", () => {
    const settled = { ...a, completedAt: now.toISOString() };
    const marked = { ...b, legacyDone: true as const };
    for (const selection of [
      [settled, marked],
      [marked, settled],
    ]) {
      const offered = threadSelectionActions(selection, now, () => ({ accessLevel: "full" }));
      expect(offered.find((action) => action.run.kind === "reopen")?.label).toBe("Reopen");
      expect(offered.some((action) => action.run.kind === "put-away")).toBe(false);
    }
  });

  it("offers only what every selected thread allows", () => {
    expect(actions([])).toEqual([]);
    expect(actions([a, b, c])).toEqual([
      "snooze",
      "ask-wake-time",
      "put-away",
      "mark-unread",
      "archive",
    ]);
    expect(actions([a, { ...b, live: "working", unread: true }])).toEqual([
      "snooze",
      "ask-wake-time",
      "archive",
    ]);
    expect(actions([a, { ...b, live: "needs-input" }])).toEqual(["mark-unread", "archive"]);
    expect(actions([a, { ...b, completedAt: now.toISOString() }])).toEqual([
      "snooze",
      "ask-wake-time",
      "mark-unread",
      "archive",
    ]);
    const asleep = { at: now.toISOString(), until: "2026-11-26T08:00:00.000Z" };
    expect(
      actions([
        { ...a, snooze: asleep },
        { ...b, snooze: asleep },
      ]),
    ).toContain("wake");
    expect(actions([a, { ...b, snooze: asleep }])).toEqual(["put-away", "mark-unread", "archive"]);
    expect(actions([{ ...a, completedAt: now.toISOString() }])).toContain("reopen");
    expect(actions([a, { ...b, toolsOff: true }])).toEqual(["mark-unread"]);
  });

  it("offers only common read marks when a computer is watch-only", () => {
    expect(actions([a, b], "two")).toEqual(["mark-unread"]);
    expect(
      actions(
        [
          { ...a, unread: true },
          { ...b, unread: true },
        ],
        "one",
      ),
    ).toEqual(["mark-read"]);
    expect(actions([a, { ...b, unread: true }], "two")).toEqual([]);
    expect(actions([a, row()], "host")).toEqual([]);
  });

  it("snoozes in order with each thread's version and wakes only the successes", async () => {
    const sent: string[] = [];
    let active = 0;
    let peak = 0;
    const result = await runThreadChanges([a, b, c, { ...a, threadId: "last" }], async (entry) => {
      peak = Math.max(peak, ++active);
      sent.push(`${entry.hostId}:${entry.mode}:${entry.version}`);
      await Promise.resolve();
      active--;
      if (entry === b) throw new Error("disconnected");
      if (entry === c) return { status: "refused", message: "A question is waiting." };
      return { status: "done", version: 7 };
    });
    expect(peak).toBe(1);
    expect(sent).toEqual(["one:chat:2", "two:work:8", "three:code:4", "one:chat:2"]);
    expect(result.refused).toEqual([
      { row: b, message: "The computer didn’t confirm the change. Check the refreshed list." },
      { row: c, message: "A question is waiting." },
    ]);
    const notice = selectionNotice("snooze", result);
    expect(notice.text).toBe("Snoozed 2 · 2 refused");
    if (!notice.undo) throw new Error("Missing snooze Undo");
    const woke: string[] = [];
    await undoThreadChanges(notice.undo, async (entry, action) => {
      woke.push(`${action.kind}:${entry.threadId}:${entry.version}`);
      return { status: "done" };
    });
    expect(woke).toEqual(["wake:thread:7", "wake:last:7"]);
  });

  it("undoes the original pin on its own computer and stops on a stale version", async () => {
    const sent: unknown[] = [];
    for (const [verb, entry] of [
      ["pinned", b],
      ["unpinned", a],
    ] as const) {
      const result = await undoThreadChanges({ verb, rows: [entry] }, async (target, action) => {
        sent.push([target.hostId, target.version, action]);
        return { status: "refused", message: "Stale." };
      });
      expect(result.refused).toEqual([{ row: entry, message: "Stale." }]);
    }
    expect(sent).toEqual([
      ["two", 8, { kind: "pin", pinned: false }],
      ["one", 2, { kind: "pin", pinned: true }],
    ]);
  });

  it("restores a previous pin only after reopening, using the new version", async () => {
    const settledFrom = { at: now.toISOString(), activityAt: a.freshness };
    const result = await runThreadChanges([a, b], async () => ({
      status: "done",
      version: 12,
      settledFrom,
    }));
    const sent: unknown[] = [];
    const { undo } = selectionNotice("put-away", result);
    if (!undo) throw new Error("Missing settle Undo");
    await undoThreadChanges(undo, async (entry, action) => {
      sent.push([entry.hostId, entry.version, action]);
      if (action.kind === "reopen") expect(entry.settledFrom).toEqual(settledFrom);
      return { status: "done", version: 15 };
    });
    expect(sent).toEqual([
      ["one", 12, { kind: "reopen", undoesSettle: true }],
      ["one", 15, { kind: "pin", pinned: true }],
      ["two", 12, { kind: "reopen", undoesSettle: true }],
    ]);
  });

  it("skips the pin after a refused reopen and continues past a pin refusal", async () => {
    const sent: string[] = [];
    const result = await undoThreadChanges(
      { verb: "settled", rows: [a, { ...b, pinned: true }, c] },
      async (entry, action) => {
        sent.push(`${action.kind}:${entry.hostId}`);
        return entry === a || action.kind === "pin"
          ? { status: "refused", message: "Stale." }
          : { status: "done", version: 10 };
      },
    );
    expect(sent).toEqual(["reopen:one", "reopen:two", "pin:two", "reopen:three"]);
    expect(result.refused.map((entry) => entry.row.hostId)).toEqual(["one", "two"]);
    expect(result.refused[1]?.message).toMatch(/pin.*Stale/);
  });

  it("restores only accepted archives with their returned versions or a fresh lookup", async () => {
    const result = await runThreadChanges([a, b, c], async (entry) =>
      entry === a
        ? { status: "done", version: 6 }
        : entry === b
          ? { status: "refused", message: "Busy" }
          : { status: "done" },
    );
    const { undo } = selectionNotice("archive", result);
    if (!undo) throw new Error("Missing archive Undo");
    const sent: unknown[] = [];
    await undoThreadChanges(undo, async (entry, action) => {
      sent.push([action.kind, entry.hostId, entry.version]);
      return { status: "done" };
    });
    expect(sent).toEqual([
      ["unarchive", "one", 6],
      ["unarchive", "three", undefined],
    ]);
  });

  it("offers no Undo for read marks, Un-settle, Wake or fully refused changes", () => {
    for (const kind of ["mark-read", "mark-unread", "reopen", "wake"] as const) {
      expect(selectionNotice(kind, { changed: [a], refused: [] }).undo).toBeUndefined();
    }
    const refused = Array.from({ length: 7 }, (_, i) => ({
      row: row({ threadId: String(i) }),
      message: "Busy",
    }));
    const notice = selectionNotice("put-away", { changed: [], refused });
    expect(notice.text).toBe("Settled 0 · 7 refused");
    expect(notice.refused).toEqual(refused.slice(0, 5));
    expect(notice.undo).toBeUndefined();
  });
});
