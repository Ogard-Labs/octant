// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mayDirectThreads } from "@octant/domain";
import { coordinatableThreads } from "../checkout/threadDirection";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import {
  resolveSidebarRowDropZone,
  runSidebarRowDrop,
  sidebarRowDropAction,
  sidebarRowDropDestination,
  visibleSidebarRowDropRect,
} from "./sidebarRowDropRules";
import {
  coordinatorDropTarget,
  lightSidebarRowDropZone,
  type SidebarRowDropState,
  type SidebarRowDropZone,
} from "./sidebarRowDrop";
import { openThreadGroups } from "./threadGroups.test-fixture";

const ROW = { mode: "code", threadId: "build" } as const;
const rect = (top: number, height: number) => ({ left: 0, top, width: 240, height });

describe("a thread dropped on a coordinator's row", () => {
  // Marked as the window marks them, from the host's own records.
  const lead = { id: "lead", projectId: "p", lifecycle: "active", coordinator: true };
  const listed = [lead, { id: "build", projectId: "p", lifecycle: "active" }];
  const thread = {
    ...ROW,
    projectId: "p",
    coordinatable: coordinatableThreads({ threads: listed as never }, new Set()).has("build"),
  } as const;
  const row = (id: string, project: string, top: number) => {
    const element = document.createElement("button");
    Object.assign(element.dataset, coordinatorDropData(id, project));
    element.dataset.sidebarRowDrop = `thread:code:${id}`;
    element.getBoundingClientRect = () => rect(top, 20) as DOMRect;
    document.body.append(element);
    return element;
  };
  const coordinatorDropData = (threadId: string, projectId: string) => {
    const mark = coordinatorDropTarget({
      threadId,
      projectId,
      mode: "code",
      title: "Lead",
      coordinator: true,
      takesThreads: mayDirectThreads(lead as never),
    } as ThreadNavigationItem);
    return {
      coordinatorDrop: mark["data-coordinator-drop"],
      coordinatorDropProject: mark["data-coordinator-drop-project"],
    };
  };
  afterEach(() => document.body.replaceChildren());

  it("opens the review with that coordinator chosen, over the group the row also takes", async () => {
    const lead = row("lead", "p", 0);
    const { groups } = await openThreadGroups();
    const over = sidebarRowDropDestination({
      point: { x: 5, y: 5 },
      row: thread,
      groups: groups(),
    });
    expect(over).toMatchObject({ action: "coordinate:lead", label: "Coordinate…" });
    lightSidebarRowDropZone(over?.zone);
    expect(lead.dataset.dropLit).toBe("true");
    lightSidebarRowDropZone(undefined);
    expect(lead.dataset.dropLit).toBe(undefined);
    // Outside the Groups view the row takes no group, and goes dark the same way.
    delete lead.dataset.sidebarRowDrop;
    lightSidebarRowDropZone(over?.zone);
    expect(lead.dataset.dropLit).toBe("true");
    lightSidebarRowDropZone(undefined);
    expect(lead.dataset.dropLit).toBe(undefined);
    const onCoordinateThreads = vi.fn();
    if (over !== null)
      runSidebarRowDrop(
        over.action,
        { ...thread, rowId: "build" },
        { onCoordinateThreads },
        groups(),
      );
    expect(onCoordinateThreads).toHaveBeenCalledExactlyOnceWith(["build"], "lead");
    expect(groups().groups).toEqual([]);
  });

  it("does nothing new for a thread that coordinator cannot take", () => {
    row("lead", "p", 0);
    const at = { x: 5, y: 5 };
    expect(
      sidebarRowDropDestination({ point: at, row: { ...thread, projectId: "q" } }),
    ).toMatchObject({ action: "group-with:code:lead" });
    expect(sidebarRowDropDestination({ point: at, row: { ...ROW, projectId: "p" } })).toMatchObject(
      { action: "group-with:code:lead" },
    );
  });

  it("marks a coordinator at work alone as such a place", () => {
    const item = {
      threadId: "t",
      projectId: "p",
      mode: "code",
      title: "T",
    } as ThreadNavigationItem;
    expect(coordinatorDropTarget(item)).toEqual({});
    // Marked Done, or its Project's planner: a drop goes to the shelf or group around it.
    expect(coordinatorDropTarget({ ...item, coordinator: true })).toEqual({});
    expect(
      coordinatorDropTarget({ ...item, coordinator: true, takesThreads: true, mode: "work" }),
    ).toEqual({});
    expect(coordinatorDropTarget({ ...item, takesThreads: true })).toMatchObject({
      "data-coordinator-drop": "t",
    });
  });
});

describe("a thread row dropped within the sidebar", () => {
  it("pins a thread of any mode dropped on Pinned and unpins one dragged out", () => {
    expect(sidebarRowDropAction({ row: ROW, zone: "pinned" })).toBe("pin");
    expect(
      sidebarRowDropAction({
        row: { ...ROW, pinned: true, fromPinned: true },
        zone: "list",
      }),
    ).toBe("unpin");
    // A row already pinned asks nothing of Pinned.
    expect(sidebarRowDropAction({ row: { ...ROW, pinned: true }, zone: "pinned" })).toBe(null);
    // A pinned row dragged from Projects was never in the Pinned group.
    expect(sidebarRowDropAction({ row: { ...ROW, pinned: true }, zone: "list" })).toBe(null);
  });

  it("offers a Project conversation Pinned and nothing else, since its Project owns the rest", () => {
    const conversation = { ...ROW, pinOnly: true } as const;
    expect(sidebarRowDropAction({ row: conversation, zone: "pinned" })).toBe("pin");
    expect(
      sidebarRowDropAction({
        row: { ...conversation, pinned: true, fromPinned: true },
        zone: "list",
      }),
    ).toBe("unpin");
    for (const zone of ["completed", "ungrouped", "group:g1", "thread:code:other"] as const) {
      expect(sidebarRowDropAction({ row: conversation, zone })).toBe(null);
    }
  });

  it("settles a thread dropped on the Settled shelf and un-settles one dragged out", () => {
    expect(sidebarRowDropAction({ row: ROW, zone: "completed" })).toBe("settle");
    expect(sidebarRowDropAction({ row: { ...ROW, shelf: "completed" }, zone: "list" })).toBe(
      "reopen",
    );
    expect(sidebarRowDropAction({ row: { ...ROW, shelf: "completed" }, zone: "completed" })).toBe(
      null,
    );
  });

  it("wakes a snoozed thread dragged out of Snoozed and never snoozes by a drop", () => {
    expect(sidebarRowDropAction({ row: { ...ROW, shelf: "snoozed" }, zone: "list" })).toBe("wake");
    expect(sidebarRowDropAction({ row: ROW, zone: "snoozed" })).toBe(null);
  });

  it("groups a thread dropped on one in no group, and files, moves and takes out the rest", async () => {
    const { groups } = await openThreadGroups();
    const build = { mode: "code", rowId: "code:build", threadId: "build" } as const;
    const plan = { mode: "work", rowId: "work:plan", threadId: "plan" } as const;
    const drop = async (row: typeof build | typeof plan, zone: SidebarRowDropZone) => {
      const landed = sidebarRowDropDestination({
        point: { x: 10, y: 10 },
        row,
        groups: groups(),
        zones: [{ zone, rect: rect(0, 40) }],
      });
      if (landed === null) return null;
      runSidebarRowDrop(landed.action, row, {}, groups());
      // Changes are made one after another, so this waits for the drop's own.
      await groups().unfileThreads([]);
      return landed.label;
    };
    expect(await drop(build, "thread:code:build")).toBeNull();
    expect(await drop(build, "ungrouped")).toBeNull();
    expect(await drop(build, "thread:work:plan")).toBe("New group");
    const first = groups().groups[0];
    expect(first?.id).toBe(groups().unnamedGroupId);
    expect([groups().groupOf(build), groups().groupOf(plan)]).toEqual([first, first]);

    expect(await drop(plan, `group:${first?.id ?? ""}`)).toBeNull();
    expect(await drop(plan, "ungrouped")).toBe("Remove from group");
    expect(groups().groupOf(plan)).toBeUndefined();
    expect(await drop(plan, `group:${first?.id ?? ""}`)).toBe("Move to New group");
    expect(groups().groupOf(plan)?.id).toBe(first?.id);
  });

  it("only undoes the rest of a pinned or put-away row dropped among the threads in no group", async () => {
    const groups = (await openThreadGroups()).groups();
    const row = { ...ROW, pinned: true } as const;
    for (const zone of ["ungrouped", "thread:work:plan"] as const) {
      expect(sidebarRowDropAction({ row, zone, groups })).toBe("unpin");
      expect(sidebarRowDropAction({ row: { ...ROW, shelf: "snoozed" }, zone, groups })).toBe(
        "wake",
      );
    }
  });

  it("keeps the pin of a row the list draws in its group, and still unpins one dragged out of the pins", async () => {
    const { groups } = await openThreadGroups();
    const row = { ...ROW, rowId: "code:build", pinned: true, pinStays: true } as const;
    await groups().groupThreads([{ mode: "work", threadId: "plan" }]);
    const zone = `group:${groups().groups[0]?.id ?? ""}` as const;
    const onPinThread = vi.fn();
    const action = sidebarRowDropAction({ row, zone, groups: groups() });
    expect(action).toBe(`move-to-${zone}`);
    runSidebarRowDrop(action!, row, { onPinThread }, groups());
    await groups().unfileThreads([]);
    expect(groups().groupOf(row)?.id).toBe(groups().groups[0]?.id);
    expect(onPinThread).not.toHaveBeenCalled();
    expect(sidebarRowDropAction({ row, zone: "ungrouped", groups: groups() })).toBe("leave-group");
    await groups().unfileThreads([row]);
    expect(
      sidebarRowDropAction({
        row: { ...row, fromPinned: true },
        zone: "ungrouped",
        groups: groups(),
      }),
    ).toBe("unpin");
  });

  it("makes the group of two threads dropped together while groups are off", () => {
    const newGroup = vi.fn();
    const row = { ...ROW, rowId: "code:build" } as const;
    const action = sidebarRowDropAction({ row, zone: "thread:work:plan" });
    expect(action).toBe("group-with:work:plan");
    runSidebarRowDrop(action!, row, {}, undefined, newGroup);
    expect(newGroup).toHaveBeenCalledWith([
      { mode: "work", threadId: "plan" },
      { mode: "code", threadId: "build" },
    ]);
  });

  it("lifts the pin, snooze or settling of a row dropped into a group or out of its own", async () => {
    const { groups } = await openThreadGroups();
    const build = { mode: "code", rowId: "code:build", threadId: "build" } as const;
    await groups().groupThreads([{ mode: "work", threadId: "plan" }]);
    const zone = `group:${groups().groups[0]?.id ?? ""}` as const;
    const actions = {
      onPinThread: vi.fn(),
      onWakeThread: vi.fn(),
      onReopenThread: vi.fn(),
      onCompleteThread: vi.fn(),
    };
    const drop = async (row: typeof build & SidebarRowDropState, onto: SidebarRowDropZone) => {
      const action = sidebarRowDropAction({ row, zone: onto, groups: groups() });
      if (action !== null) runSidebarRowDrop(action, row, actions, groups());
      await groups().unfileThreads([]);
      return groups().groupOf(build)?.id;
    };
    expect(await drop({ ...build, pinned: true }, zone)).toBe(groups().groups[0]?.id);
    expect(actions.onPinThread).toHaveBeenCalledExactlyOnceWith("code:build", false);
    expect(await drop({ ...build, shelf: "snoozed" }, "ungrouped")).toBeUndefined();
    expect(actions.onWakeThread).toHaveBeenCalledExactlyOnceWith("code:build");
    expect(await drop({ ...build, shelf: "completed" }, zone)).toBe(groups().groups[0]?.id);
    expect(actions.onReopenThread).toHaveBeenCalledExactlyOnceWith("code:build");
    // Already in its group, a put-away thread only comes back to it.
    expect(await drop({ ...build, shelf: "completed" }, zone)).toBe(groups().groups[0]?.id);
    expect(actions.onReopenThread).toHaveBeenCalledTimes(2);
    expect(actions.onCompleteThread).not.toHaveBeenCalled();
  });

  it("makes nothing of a group drop when groups were turned off while the row was held", () => {
    const onPinThread = vi.fn();
    const row = { ...ROW, rowId: "code:build", pinned: true };
    runSidebarRowDrop("group-with:work:plan", row, { onPinThread });
    runSidebarRowDrop("leave-group", row, { onPinThread });
    expect(onPinThread).not.toHaveBeenCalled();
  });

  it("takes the thread under the pointer over the threads around it", () => {
    const zones = [
      { zone: "list" as const, rect: rect(0, 600) },
      { zone: "ungrouped" as const, rect: rect(200, 200) },
      { zone: "thread:code:build" as const, rect: rect(240, 40) },
    ];
    expect(resolveSidebarRowDropZone({ x: 20, y: 250 }, zones)).toBe("thread:code:build");
    expect(resolveSidebarRowDropZone({ x: 20, y: 300 }, zones)).toBe("ungrouped");
  });

  it("takes the shelf under the pointer over the list around it", () => {
    const zones = [
      { zone: "list" as const, rect: rect(0, 600) },
      { zone: "completed" as const, rect: rect(500, 80) },
    ];
    expect(resolveSidebarRowDropZone({ x: 20, y: 520 }, zones)).toBe("completed");
    expect(resolveSidebarRowDropZone({ x: 20, y: 100 }, zones)).toBe("list");
    expect(resolveSidebarRowDropZone({ x: 400, y: 100 }, zones)).toBe(null);
  });

  it("lets Settled take a drop where a Pinned group runs on hidden below the list", () => {
    // The list scrolls between 0 and 400; the dock with Settled sits below it.
    const list = rect(0, 400);
    const pinned = visibleSidebarRowDropRect(rect(300, 300), [list]);
    expect(pinned).toEqual(rect(300, 100));
    const zones = [
      { zone: "list" as const, rect: list },
      ...(pinned === null ? [] : [{ zone: "pinned" as const, rect: pinned }]),
      { zone: "completed" as const, rect: rect(420, 40) },
    ];
    expect(resolveSidebarRowDropZone({ x: 10, y: 430 }, zones)).toBe("completed");
    expect(visibleSidebarRowDropRect(rect(500, 40), [list])).toBeNull();
  });
});
