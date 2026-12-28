import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import {
  inboxFilterCounts,
  MOBILE_INBOX_FILTERS,
  nextThreadNeedingYou,
  offeredInboxFilters,
  rowsForInboxFilter,
} from "./inboxFilters";

const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-11-25T08:00:00.000Z",
  ...fields,
});

const rows = [
  row("approval", { live: "needs-input", waitingAsk: { label: "Approval" } }),
  row("decision", {
    live: "needs-input",
    waitingAsk: { label: "Decision", decision: true },
  }),
  row("urgent", {
    live: "needs-input",
    waitingAsk: { label: "Decision", decision: true, urgent: true },
  }),
  row("working", { live: "working" }),
  row("interrupted", { status: "interrupted" }),
  row("in review", { reviewState: "pending" }),
  row("finished", { unread: true }),
  row("finished and put away", { unread: true, completedAt: "2026-11-25T08:30:00.000Z" }),
  row("running again", { unread: true, live: "working" }),
  row("turn failed", { latestTurnFailed: true }),
  row("turn failed and put away", {
    latestTurnFailed: true,
    completedAt: "2026-11-25T08:30:00.000Z",
  }),
  row("turn failed and running again", { latestTurnFailed: true, live: "working" }),
];
const ids = (filter: Parameters<typeof rowsForInboxFilter>[1]) =>
  rowsForInboxFilter(rows, filter).map((item) => item.threadId);

describe("Inbox", () => {
  it("lists what waits on the person, and nothing that is only working or in review", () => {
    expect(ids("all")).toEqual(["approval", "decision", "urgent", "interrupted"]);
  });

  it("lists a finished turn under Finished alone, until it runs again or is put away", () => {
    expect(ids("finished")).toEqual(["finished"]);
  });

  it("puts a decision under Decide, an urgent one under Urgent too, and every other wait under Stuck", () => {
    expect(ids("decide")).toEqual(["decision", "urgent"]);
    expect(ids("urgent")).toEqual(["urgent"]);
    expect(ids("stuck")).toEqual(["approval", "interrupted"]);
  });

  it("lists under Failed exactly the active threads whose latest turn failed and that still read Failed", () => {
    expect(ids("failed")).toEqual(["turn failed"]);
  });

  it("counts each filter from the rows that filter lists", () => {
    const counts = inboxFilterCounts(rows);
    for (const { id } of MOBILE_INBOX_FILTERS) expect(counts[id]).toBe(ids(id).length);
  });

  it("offers only the filters that hold something, and none that would only show the same again", () => {
    const offered = (
      held: ReadonlyArray<MobileInboxRow>,
      chosen: Parameters<typeof offeredInboxFilters>[1] = "all",
    ) => offeredInboxFilters(inboxFilterCounts(held), chosen);
    const [approval, decision, urgent] = rows as [MobileInboxRow, MobileInboxRow, MobileInboxRow];
    expect(offered([])).toEqual([]);
    expect(offered([approval])).toEqual([]);
    expect(offered([approval, decision])).toEqual(["all", "decide", "stuck"]);
    expect(offered([decision, urgent])).toEqual(["all", "urgent", "decide"]);
    // All leaves these out, so their word is the only way to them.
    expect(offered([row("finished", { unread: true })])).toEqual(["all", "finished"]);
    expect(offered([approval, row("failed", { latestTurnFailed: true })])).toEqual([
      "all",
      "stuck",
      "failed",
    ]);
    // The chosen one stays once it has emptied, or nothing would lead back.
    expect(offered([approval], "decide")).toEqual(["all", "decide", "stuck"]);
  });

  it("leaves out a thread the person settled or snoozed", () => {
    const shelved = [
      row("settled", { status: "failed", completedAt: "2026-11-25T07:00:00.000Z" }),
      row("snoozed", {
        status: "failed",
        snooze: { until: "2099-01-01T00:00:00.000Z", at: "2026-11-25T07:00:00.000Z" },
      }),
    ];
    expect(rowsForInboxFilter(shelved, "all")).toEqual([]);
  });
});

describe("Next thread that needs you", () => {
  const approval = (threadId: string, fields: Partial<MobileInboxRow> = {}) =>
    row(threadId, { live: "needs-input", waitingAsk: { label: "Approval" }, ...fields });
  const question = (threadId: string) =>
    row(threadId, { live: "needs-input", waitingAsk: { label: "Question", question: true } });
  const queue = [
    row("finished", { unread: true }),
    row("failed", { latestTurnFailed: true }),
    approval("approval one"),
    question("question"),
    approval("approval two"),
    row("quiet"),
    row("running", { live: "working", unread: true }),
  ];
  const after = (
    current: string | undefined,
    list = queue,
    reachable?: (hostId: string) => boolean,
  ) =>
    nextThreadNeedingYou(
      list,
      current === undefined ? undefined : { hostId: "studio", mode: "code", threadId: current },
      {
        now: new Date("2026-11-25T09:00:00.000Z"),
        ...(reachable === undefined ? {} : { reachable }),
      },
    )?.threadId;

  it("goes approvals first, then questions, then failed turns, then finished turns, and wraps to the first", () => {
    expect(after("approval one")).toBe("approval two");
    expect(after("approval two")).toBe("question");
    expect(after("question")).toBe("failed");
    expect(after("failed")).toBe("finished");
    expect(after("finished")).toBe("approval one");
  });

  it("starts at the first when the open thread waits on nothing", () => {
    expect(after("quiet")).toBe("approval one");
    expect(after(undefined)).toBe("approval one");
  });

  it("passes over the thread a Side Chat stands beside", () => {
    const beside = (list: ReadonlyArray<MobileInboxRow>) =>
      nextThreadNeedingYou(
        list,
        { hostId: "studio", mode: "chat", threadId: "side chat" },
        {
          now: new Date("2026-11-25T09:00:00.000Z"),
          except: { hostId: "studio", mode: "code", threadId: "approval one" },
        },
      )?.threadId;
    expect(beside(queue)).toBe("approval two");
    expect(beside([approval("approval one")])).toBeUndefined();
  });

  it("is absent when nothing else waits", () => {
    expect(after("quiet", [row("quiet"), row("running", { live: "working" })])).toBeUndefined();
    expect(after("approval one", [approval("approval one")])).toBeUndefined();
  });

  it("skips a thread that is put away and one on a computer the phone cannot reach", () => {
    const list = [
      row("away", { unread: true, completedAt: "2026-11-25T08:30:00.000Z" }),
      approval("asleep", { hostId: "laptop" }),
      row("finished", { unread: true }),
    ];
    expect(after("quiet", list, (hostId) => hostId !== "laptop")).toBe("finished");
  });
});
