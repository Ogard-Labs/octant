import { describe, expect, it } from "vitest";
import {
  resolveSidebarRowDropZone,
  sidebarRowDropAction,
  sidebarRowDropDestination,
  visibleSidebarRowDropRect,
} from "./sidebarRowDropRules";

const rect = (top: number, height: number) => ({ left: 0, top, width: 240, height });

describe("a thread row dropped within the sidebar", () => {
  it("pins a thread of any mode dropped on Pinned and unpins one dragged out", () => {
    expect(sidebarRowDropAction({ row: {}, zone: "pinned" })).toBe("pin");
    expect(
      sidebarRowDropAction({
        row: { pinned: true, fromPinned: true },
        zone: "list",
      }),
    ).toBe("unpin");
    // A row already pinned asks nothing of Pinned.
    expect(sidebarRowDropAction({ row: { pinned: true }, zone: "pinned" })).toBe(null);
    // A pinned row dragged from the Project tree was never in the Pinned group.
    expect(sidebarRowDropAction({ row: { pinned: true }, zone: "list" })).toBe(null);
  });

  it("settles a thread dropped on the Settled shelf and un-settles one dragged out", () => {
    expect(sidebarRowDropAction({ row: {}, zone: "completed" })).toBe("settle");
    expect(sidebarRowDropAction({ row: { shelf: "completed" }, zone: "list" })).toBe("reopen");
    expect(sidebarRowDropAction({ row: { shelf: "completed" }, zone: "completed" })).toBe(null);
  });

  it("wakes a snoozed thread dragged out of Snoozed and never snoozes by a drop", () => {
    expect(sidebarRowDropAction({ row: { shelf: "snoozed" }, zone: "list" })).toBe("wake");
    expect(sidebarRowDropAction({ row: {}, zone: "snoozed" })).toBe(null);
  });

  it("does not unpin a row when it lands on a folder of another kind", () => {
    expect(
      sidebarRowDropDestination({
        point: { x: 20, y: 120 },
        row: { pinned: true, fromPinned: true },
        zones: [
          { zone: "list", rect: rect(0, 600) },
          { zone: "blocked", rect: rect(80, 80) },
        ],
      }),
    ).toBeNull();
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
