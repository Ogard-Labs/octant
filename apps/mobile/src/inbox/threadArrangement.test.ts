import type { MobileInboxRow } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import {
  arrangeMobileThreads,
  drawsGroupHeading,
  flattenThreadGroups,
  offersSettleAll,
} from "./threadArrangement";

const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "host-1",
  mode: "work",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-11-14T09:00:00.000Z",
  ...fields,
});

const now = new Date("2026-11-14T12:00:00");
const names = (groups: ReturnType<typeof arrangeMobileThreads>) =>
  groups.map((group) => [group.label, group.rows.map((entry) => entry.threadId)]);

describe("arranging a mode's threads on the phone", () => {
  it("draws a shelf only while it holds something, counting the settled threads a computer holds back", () => {
    const arrange = (rows: ReadonlyArray<MobileInboxRow>, whole: boolean, olderSettled = 0) =>
      names(
        arrangeMobileThreads({
          rows,
          whole,
          olderSettled,
          arrangement: "status",
          projectName: () => undefined,
          now,
        }),
      );
    const quiet = [row("one"), row("two")];
    const idle = ["Idle", ["one", "two"]];
    expect(arrange(quiet, true)).toEqual([idle]);
    expect(arrange([...quiet, row("busy", { live: "working" })], true)).toEqual([
      idle,
      ["Working", ["busy"]],
    ]);
    // Settled is where the older ones are asked for, so it stands for them too.
    expect(arrange(quiet, true, 4)).toEqual([idle, ["Settled", []]]);
    // A narrowed list and an empty one offer them in a line of their own.
    expect(arrange(quiet, false, 4)).toEqual([idle]);
    expect(arrange([], true, 4)).toEqual([]);
  });

  it("orders Status by what the person does next, each thread once", () => {
    const groups = arrangeMobileThreads({
      arrangement: "status",
      projectName: () => undefined,
      rows: [
        row("idle"),
        row("running", { live: "working" }),
        row("asks", { live: "needs-input" }),
        row("running-ask", { live: "working", waitingAsk: { label: "Approval" } }),
        row("pinned-and-asks", { pinned: true, live: "needs-input" }),
        row("finished", { unread: true }),
        row("waits", { mode: "code", waitingSince: "2026-11-14T08:00:00.000Z" }),
      ],
    });
    expect(names(groups)).toEqual([
      ["Pinned", ["pinned-and-asks"]],
      ["Needs you", ["asks", "running-ask"]],
      ["Finished", ["finished"]],
      ["Waiting", ["waits"]],
      ["Idle", ["idle"]],
      ["Working", ["running"]],
    ]);
  });

  it("lists a finished turn under Finished until it is opened, and under Idle after", () => {
    const status = (unread: boolean) =>
      names(
        arrangeMobileThreads({
          arrangement: "status",
          projectName: () => undefined,
          rows: [row("turn", { unread })],
        }),
      );
    expect(status(true)).toEqual([["Finished", ["turn"]]]);
    expect(status(false)).toEqual([["Idle", ["turn"]]]);
  });

  it("lists a thread waiting on its pull request under Waiting, not Idle", () => {
    const groups = arrangeMobileThreads({
      arrangement: "status",
      projectName: () => undefined,
      rows: [
        row("on its pull request", { mode: "code", waitingSince: "2026-11-14T08:00:00.000Z" }),
      ],
    });
    expect(names(groups)).toEqual([["Waiting", ["on its pull request"]]]);
  });

  it("keeps unpinned running threads at the foot of List and Projects only once", () => {
    const rows = [
      row("running", { live: "working", projectId: "p-1" }),
      row("pinned-running", { live: "working", pinned: true }),
      row("quiet", { projectId: "p-1" }),
    ];
    const labels = (arrangement: "status" | "projects") =>
      names(arrangeMobileThreads({ arrangement, projectName: () => "Octant", rows, now }));
    expect(labels("status").at(-1)).toEqual(["Working", ["running"]]);
    expect(labels("status")[0]).toEqual(["Pinned", ["pinned-running"]]);
    expect(labels("projects")).toEqual([
      ["Octant", ["quiet"]],
      ["No Project", ["pinned-running"]],
      ["Working", ["running"]],
    ]);
  });

  it("groups by Project with chats that have no folder last, newest Project first", () => {
    const groups = arrangeMobileThreads({
      arrangement: "projects",
      projectName: (entry) => (entry.projectId === "p-1" ? "Octant" : "Site"),
      rows: [
        row("chat", { mode: "chat", freshness: "2026-11-14T11:00:00.000Z" }),
        row("old-site", { projectId: "p-2", freshness: "2026-11-10T09:00:00.000Z" }),
        row("octant", { projectId: "p-1", freshness: "2026-11-14T10:00:00.000Z" }),
      ],
    });
    expect(names(groups)).toEqual([
      ["Octant", ["octant"]],
      ["Site", ["old-site"]],
      ["No Project", ["chat"]],
    ]);
  });

  it("lists the pins first, and Working, Snoozed and Settled at the foot in that order", () => {
    const groups = arrangeMobileThreads({
      arrangement: "status",
      projectName: () => undefined,
      now,
      rows: [
        row("done", { completedAt: "2026-11-13T08:00:00" }),
        row("asleep", { snooze: { until: "2026-11-15T09:00:00", at: "2026-11-14T08:00:00" } }),
        row("running", { live: "working" }),
        row("quiet"),
        row("pinned", { pinned: true }),
      ],
    });
    expect(names(groups)).toEqual([
      ["Pinned", ["pinned"]],
      ["Idle", ["quiet"]],
      ["Working", ["running"]],
      ["Snoozed", ["asleep"]],
      ["Settled", ["done"]],
    ]);
  });

  it("shelves snoozed and put-away threads below the list, and wakes a snooze when the agent needs the person", () => {
    const groups = arrangeMobileThreads({
      arrangement: "status",
      projectName: () => undefined,
      now,
      rows: [
        row("open"),
        row("asleep", { snooze: { until: "2026-11-15T09:00:00", at: "2026-11-14T08:00:00" } }),
        row("asleep-but-asks", {
          live: "needs-input",
          snooze: { until: "2026-11-15T09:00:00", at: "2026-11-14T08:00:00" },
        }),
        row("done", { completedAt: "2026-11-13T08:00:00" }),
      ],
    });
    expect(names(groups)).toEqual([
      ["Needs you", ["asleep-but-asks"]],
      ["Idle", ["open"]],
      ["Snoozed", ["asleep"]],
      ["Settled", ["done"]],
    ]);
  });
});

describe("flattening grouped threads into one virtualized list", () => {
  const group = (
    id: string,
    label: string | undefined,
    ids: ReadonlyArray<string>,
    folded = false,
  ) => ({
    id,
    ...(label === undefined ? {} : { label }),
    rows: ids.map((threadId) => row(threadId)),
    folded,
    foldable: false,
  });

  it("gives every heading and row one unique key, a row's naming its computer, mode and thread", () => {
    const items = flattenThreadGroups([
      group("a", undefined, ["t1", "t2"]),
      group("b", "Today", ["t3"]),
    ]);
    expect(items.map((item) => item.key)).toEqual([
      "host-1:work:t1",
      "host-1:work:t2",
      "heading:b",
      "host-1:work:t3",
    ]);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it("leaves only the heading of a folded group, and counts every group folded or open", () => {
    const items = flattenThreadGroups([
      group("working", "Working", ["t1"]),
      group("settled", "Settled", ["t2", "t3", "t4"], true),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["heading", "row", "heading"]);
    expect(items[0]).toMatchObject({ kind: "heading", label: "Working", count: 1 });
    expect(items[2]).toMatchObject({ kind: "heading", label: "Settled", count: 3, folded: true });
  });

  it("marks the rows under a drawn Finished or Needs you heading, which says their state for them", () => {
    const said = (id: string, label: string | undefined) =>
      flattenThreadGroups([group(id, label, ["t1"])]).flatMap((item) =>
        item.kind === "row" ? [item.stateSaid] : [],
      );
    expect(said("ready-for-review", "Finished")).toEqual([true]);
    // Activity heads its finished threads with the same word.
    expect(said("finished", "Finished")).toEqual([true]);
    // First in the list with no heading, the row is the only one to say it.
    expect(said("ready-for-review", undefined)).toEqual([undefined]);
    // In Threads, the Inbox and Activity alike, the row says what is asked instead.
    for (const id of ["needs-input", "needs-attention", "asking"])
      expect(said(id, "Needs you")).toEqual([true]);
    expect(said("needs-input", undefined)).toEqual([undefined]);
    expect(said("working", "Working")).toEqual([undefined]);
  });

  it("marks the last row of each group, and the row above the selected one", () => {
    const items = flattenThreadGroups(
      [group("a", "A", ["t1", "t2", "t3"]), group("b", "B", ["t4"])],
      "host-1:work:t3",
    );
    const last = items.flatMap((item) => (item.kind === "row" && item.last ? [item.key] : []));
    expect(last).toEqual(["host-1:work:t2", "host-1:work:t3", "host-1:work:t4"]);
  });

  it("ends an unfolded Settled shelf with the older threads the computers hold back, and a folded one with nothing more", () => {
    const groups = [group("a", "A", ["t1"]), group("settled", "Settled", ["t2"])];
    expect(flattenThreadGroups(groups, undefined, 7).at(-1)).toEqual({
      kind: "older-settled",
      key: "older-settled",
      count: 7,
    });
    expect(flattenThreadGroups(groups, undefined, 0).at(-1)).toMatchObject({ kind: "row" });
    expect(flattenThreadGroups(groups).at(-1)).toMatchObject({ kind: "row" });
    const folded = [group("a", "A", ["t1"]), group("settled", "Settled", ["t2"], true)];
    expect(flattenThreadGroups(folded, undefined, 7).at(-1)).toMatchObject({ kind: "heading" });
    // No Settled shelf, no older threads to offer.
    expect(flattenThreadGroups([group("a", "A", ["t1"])], undefined, 7).at(-1)).toMatchObject({
      kind: "row",
    });
  });
});

describe("settling a whole heading", () => {
  it("offers Settle all on Finished and Idle, with the threads it would settle", () => {
    const groups = arrangeMobileThreads({
      arrangement: "status",
      projectName: () => undefined,
      rows: [
        row("finished one", { unread: true }),
        row("finished two", { unread: true }),
        row("quiet one"),
        row("asks", { live: "needs-input" }),
        row("asks too", { live: "needs-input" }),
      ],
    });
    const items = flattenThreadGroups(
      groups.map((group) => ({ ...group, folded: false, foldable: true })),
    );
    const settleRows = (id: string) =>
      items.flatMap((item) =>
        item.kind === "heading" && item.groupId === id
          ? [item.settleRows?.map((entry) => entry.threadId)]
          : [],
      );
    expect(settleRows("ready-for-review")).toEqual([["finished one", "finished two"]]);
    // One thread is just a swipe.
    expect(settleRows("idle")).toEqual([undefined]);
    expect(settleRows("needs-input")).toEqual([undefined]);
  });
});

describe("offering Settle all on the first Status group", () => {
  it("offers it on Finished or Idle, which Status may put first, when there is more than one thread", () => {
    expect(offersSettleAll("ready-for-review", 2)).toBe(true);
    expect(offersSettleAll("idle", 5)).toBe(true);
    expect(offersSettleAll("idle", 1)).toBe(false);
    expect(offersSettleAll("needs-input", 4)).toBe(false);
  });
});

describe("heading the groups of a list", () => {
  const first = (id: string, count = 1) =>
    drawsGroupHeading({ index: 0, id, count, arrangement: "status" });

  it("leaves the first group of List unheaded, since each row says its own state", () => {
    expect(first("needs-input")).toBe(false);
    expect(first("waiting")).toBe(false);
    expect(first("ready-for-review")).toBe(false);
    expect(first("idle")).toBe(false);
  });

  it("heads Pinned when the pins lead, so it is plain where they end", () => {
    expect(first("pinned")).toBe(true);
    expect(first("pinned", 3)).toBe(true);
  });

  it("heads a first group that is a shelf or offers Settle all", () => {
    expect(first("working")).toBe(true);
    expect(first("snoozed")).toBe(true);
    expect(first("settled")).toBe(true);
    expect(first("idle", 2)).toBe(true);
    expect(first("ready-for-review", 2)).toBe(true);
  });

  it("heads every later group, and every group of Projects", () => {
    const later = { index: 1, id: "needs-input", count: 1, arrangement: "status" } as const;
    const project = { index: 0, id: "host:octant", count: 1, arrangement: "projects" } as const;
    expect(drawsGroupHeading(later)).toBe(true);
    expect(drawsGroupHeading(project)).toBe(true);
  });
});
