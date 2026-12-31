import type { ProjectId } from "@octant/contracts/projects";
import type { ThreadBoardReason } from "@octant/contracts/thread-board";
import {
  deriveThreadBoardStatus,
  THREAD_BOARD_GROUP_ORDER,
  THREAD_BOARD_OPEN_GROUP_ORDER,
  type ThreadBoardGroup,
} from "@octant/domain/thread-board-policy";
import { SIDEBAR_THREAD_STATUS_LABEL } from "@octant/domain/sidebar-thread-status-policy";
import { subagentStatusWord } from "@octant/domain/subagent-words";
import { THREAD_STATUS_PRESENTATION } from "@octant/theme/status-presentation";
import { RUN_STATUS_PRESENTATION, WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { describe, expect, it } from "vitest";
import {
  groupThreadBoardCards,
  needsYouColumnOldestFirst,
  threadBoardFilterKeeps,
  threadBoardGroupLabel,
  threadBoardGroupNote,
  threadBoardGroupsFiltered,
  threadBoardQueryStatuses,
  threadBoardReasonBesideGroup,
  threadBoardStatusReasonLabel,
  type ThreadBoardGroupableCard,
  type ThreadBoardProjectRef,
} from "./threadBoardGrouping";

const projectA = "00000000-0000-4000-8000-0000000040a1" as ProjectId;
const projectB = "00000000-0000-4000-8000-0000000040a2" as ProjectId;

const STATUS_OF = {
  "delivery-satisfied": "done",
  executing: "in-progress",
  "awaiting-input": "waiting",
  "decision-pending": "waiting",
  interrupted: "waiting",
  recovering: "waiting",
  "delivery-waiting": "waiting",
  "idle-unmet-delivery": "ready",
} as const satisfies Readonly<Record<ThreadBoardReason, ThreadBoardGroupableCard["status"]>>;

function card(
  threadId: string,
  statusReason: ThreadBoardReason,
  overrides: {
    readonly projectId?: ProjectId;
    readonly activity?: string;
  } = {},
): ThreadBoardGroupableCard {
  return {
    threadId,
    projectId: overrides.projectId ?? projectA,
    status: STATUS_OF[statusReason],
    statusReason,
    lastMeaningfulActivityAt: overrides.activity ?? null,
  };
}

const projects: readonly ThreadBoardProjectRef[] = [
  { id: projectA, name: "Project A" },
  { id: projectB, name: "Project B" },
];

function laneIds(cards: readonly ThreadBoardGroupableCard[], group: ThreadBoardGroup) {
  return groupThreadBoardCards(cards, "status", { projects })
    .find((column) => column.group === group)
    ?.cards.map((entry) => entry.threadId);
}

describe("grouping the board by state", () => {
  it("draws Needs you, Working, Finished, Waiting and Paused in that order", () => {
    const columns = groupThreadBoardCards([], "status", { projects });
    expect(columns.map((column) => column.label)).toEqual([
      "Needs you",
      "Working",
      "Finished",
      "Waiting",
      "Paused",
    ]);
    expect(columns.map((column) => column.group)).toEqual([...THREAD_BOARD_OPEN_GROUP_ORDER]);
  });

  it("adds Settled last, only while a thread carries an old Done mark", () => {
    const columns = groupThreadBoardCards(
      [card("marked", "delivery-satisfied"), card("idle", "idle-unmet-delivery")],
      "status",
      { projects },
    );
    expect(columns.map((column) => column.group)).toEqual([...THREAD_BOARD_GROUP_ORDER]);
    expect(columns.at(-1)).toMatchObject({ group: "done", label: "Settled" });
    expect(columns.at(-1)?.cards.map((entry) => entry.threadId)).toEqual(["marked"]);
  });

  it("splits what the host holds under Waiting by its reason", () => {
    const cards = [
      card("asks", "awaiting-input"),
      card("decides", "decision-pending"),
      card("finished", "delivery-waiting"),
      card("recovers", "recovering"),
      card("cut-off", "interrupted"),
      card("idle", "idle-unmet-delivery"),
    ];
    expect(laneIds(cards, "needs-you")).toEqual(["asks", "decides"]);
    expect(laneIds(cards, "finished")).toEqual(["finished"]);
    expect(laneIds(cards, "waiting")).toEqual(["recovers"]);
    expect(laneIds(cards, "paused")).toEqual(["cut-off", "idle"]);
  });

  it("sorts a lane by recent activity and keeps an old Done mark in a lane of its own", () => {
    const cards = [
      card("done", "delivery-satisfied", { activity: "2026-07-22T10:00:00.000Z" }),
      card("old", "delivery-waiting", { activity: "2026-07-22T09:00:00.000Z" }),
      card("new", "delivery-waiting", { activity: "2026-07-22T11:00:00.000Z" }),
    ];
    expect(laneIds(cards, "finished")).toEqual(["new", "old"]);
    expect(laneIds(cards, "done")).toEqual(["done"]);
  });

  it("leads Needs you with the longest wait and leaves the other lanes alone", () => {
    const columns = groupThreadBoardCards(
      [
        card("late", "awaiting-input", { activity: "2026-07-22T11:00:00.000Z" }),
        card("early", "awaiting-input", { activity: "2026-07-22T10:00:00.000Z" }),
        card("finished", "delivery-waiting", { activity: "2026-07-22T09:00:00.000Z" }),
      ],
      "status",
      { projects },
    );
    const ordered = needsYouColumnOldestFirst(
      columns,
      new Map([
        ["late", "2026-07-22T11:00:00.000Z"],
        ["early", "2026-07-22T10:00:00.000Z"],
      ]),
    );
    expect(ordered[0]?.cards.map((entry) => entry.threadId)).toEqual(["early", "late"]);
    expect(ordered.slice(1)).toEqual(columns.slice(1));
  });

  it("says why once in the heading, and on a card only what the heading leaves out", () => {
    expect(threadBoardGroupNote("finished")).toBe("Not settled yet");
    expect(threadBoardGroupNote("paused")).toBe("Ready for another message");
    expect(threadBoardReasonBesideGroup("delivery-waiting")).toBeUndefined();
    expect(threadBoardReasonBesideGroup("idle-unmet-delivery")).toBeUndefined();
    expect(threadBoardReasonBesideGroup("delivery-waiting", true)).toBe("Waiting for its agents");
    expect(threadBoardReasonBesideGroup("interrupted")).toBe("The agent stopped partway through");
    expect(threadBoardReasonBesideGroup("recovering")).toBe("Catching up after a restart");
    expect(threadBoardStatusReasonLabel("awaiting-input")).toBe("Waiting for a decision or answer");
    expect(threadBoardStatusReasonLabel("delivery-waiting")).toBe("Finished, not settled yet");
    expect(threadBoardStatusReasonLabel("delivery-satisfied")).toBe("Previously marked done");
  });
});

describe("grouping the board by Project", () => {
  it("makes one column per represented Project in configured order, most pressing group first", () => {
    const columns = groupThreadBoardCards(
      [
        card("a-done", "delivery-satisfied", { activity: "2026-07-22T12:00:00.000Z" }),
        card("a-finished", "delivery-waiting", { activity: "2026-07-22T11:00:00.000Z" }),
        card("a-asks", "awaiting-input", { activity: "2026-07-22T09:00:00.000Z" }),
        card("b-paused", "idle-unmet-delivery", { projectId: projectB }),
      ],
      "project",
      { projects },
    );
    expect(columns.map((column) => column.label)).toEqual(["Project A", "Project B"]);
    expect(columns[0]?.cards.map((entry) => entry.threadId)).toEqual([
      "a-asks",
      "a-finished",
      "a-done",
    ]);
  });

  it("puts threads with no listed Project together under No Project, last", () => {
    const columns = groupThreadBoardCards(
      [
        card("loose", "idle-unmet-delivery", { projectId: projectB }),
        card("listed", "idle-unmet-delivery"),
      ],
      "project",
      { projects: projects.slice(0, 1) },
    );
    expect(columns.map((column) => column.label)).toEqual(["Project A", "No Project"]);
    expect(columns[1]?.cards.map((entry) => entry.threadId)).toEqual(["loose"]);
  });
});

describe("asking the host for some groups", () => {
  it("names no status when every group is chosen", () => {
    expect(threadBoardQueryStatuses(new Set(THREAD_BOARD_OPEN_GROUP_ORDER))).toBeUndefined();
  });

  it("keeps an old Done mark on the board until the filter leaves a group out", () => {
    const every = new Set(THREAD_BOARD_OPEN_GROUP_ORDER);
    expect(threadBoardGroupsFiltered(every)).toBe(false);
    expect(threadBoardFilterKeeps(every, "done")).toBe(true);
    const some = new Set<ThreadBoardGroup>(["needs-you", "finished"]);
    expect(threadBoardGroupsFiltered(some)).toBe(true);
    expect(threadBoardFilterKeeps(some, "finished")).toBe(true);
    expect(threadBoardFilterKeeps(some, "done")).toBe(false);
    expect(threadBoardFilterKeeps(some, "paused")).toBe(false);
  });

  it("names each status the chosen groups are held under once", () => {
    expect(threadBoardQueryStatuses(new Set(["finished"]))).toEqual(["waiting"]);
    expect(threadBoardQueryStatuses(new Set(["needs-you", "finished", "working"]))).toEqual([
      "waiting",
      "in-progress",
    ]);
    expect(threadBoardQueryStatuses(new Set(["paused"]))).toEqual(["ready", "waiting"]);
  });
});

/**
 * The domain names a state for the host and for what an agent reads; the theme
 * names it for the screen. Neither package can import the other, so the one
 * table is held together here.
 */
describe("one name for one state", () => {
  it("gives every group the domain orders a mark and a word", () => {
    expect(Object.keys(WORK_GROUP_PRESENTATION)).toEqual([...THREAD_BOARD_GROUP_ORDER]);
  });

  it("calls a sidebar heading what the Board calls its lane", () => {
    expect(SIDEBAR_THREAD_STATUS_LABEL.attention).toBe(threadBoardGroupLabel("needs-you"));
    expect(SIDEBAR_THREAD_STATUS_LABEL.working).toBe(threadBoardGroupLabel("working"));
    expect(SIDEBAR_THREAD_STATUS_LABEL.unread).toBe(threadBoardGroupLabel("finished"));
    expect(SIDEBAR_THREAD_STATUS_LABEL.waiting).toBe(threadBoardGroupLabel("waiting"));
    for (const status of ["working", "limited", "failed", "waiting", "woke", "unread"] as const)
      expect(THREAD_STATUS_PRESENTATION[status].label).toBe(SIDEBAR_THREAD_STATUS_LABEL[status]);
  });

  it("calls a run what the host's own words call it", () => {
    for (const status of [
      "queued",
      "starting",
      "running",
      "waiting",
      "completed",
      "failed",
      "interrupted",
      "cancelled",
    ] as const)
      expect(RUN_STATUS_PRESENTATION[status].label).toBe(subagentStatusWord(status));
  });

  it("puts a thread the host derives as Finished where the Board says Finished", () => {
    const derived = deriveThreadBoardStatus({
      deliverySatisfaction: "waiting",
      executing: false,
      awaitingInput: false,
      interrupted: false,
      recovering: false,
    });
    expect(laneIds([card("finished", derived.reason)], "finished")).toEqual(["finished"]);
  });
});
