import { describe, expect, it } from "vitest";
import { SIDEBAR_DESTINATIONS, sidebarDestinationOrder } from "./navigationModel";
import {
  moveSidebarDestination,
  setSidebarDestinationVisibility,
  sidebarDestinationZones,
} from "./sidebarDestinationArranging";

const untouched = { order: [], visibility: [] } as const;

describe("arranging the sidebar's destinations", () => {
  it("records only deviations from the default visibility", () => {
    const hidden = setSidebarDestinationVisibility(untouched, "board", "hidden");
    expect(hidden.visibility).toEqual([{ id: "board", visibility: "hidden" }]);
    expect(setSidebarDestinationVisibility(hidden, "board", "shown").visibility).toEqual([]);

    const promoted = setSidebarDestinationVisibility(untouched, "agents", "shown");
    expect(promoted.visibility).toEqual([{ id: "agents", visibility: "shown" }]);
    expect(setSidebarDestinationVisibility(promoted, "agents", "menu").visibility).toEqual([]);
  });

  it("stores nothing when Inbox is asked to hide, and drops an older hidden Inbox on the next save", () => {
    expect(setSidebarDestinationVisibility(untouched, "inbox", "hidden")).toEqual(untouched);

    const older = {
      order: [],
      visibility: [
        { id: "inbox", visibility: "hidden" },
        { id: "todos", visibility: "hidden" },
      ],
    } as const;
    expect(setSidebarDestinationVisibility(older, "agents", "shown").visibility).toEqual([
      { id: "todos", visibility: "hidden" },
      { id: "agents", visibility: "shown" },
    ]);
    expect(moveSidebarDestination(older, "board", "todos").visibility).toEqual([
      { id: "todos", visibility: "hidden" },
    ]);
  });

  it("takes the target's place in either direction and stores only the arrangement that differs", () => {
    const ids = (customization: Parameters<typeof sidebarDestinationOrder>[0]) =>
      sidebarDestinationOrder(customization)
        .map((destination) => destination.id)
        .slice(0, 4);
    const down = moveSidebarDestination(untouched, "new-thread", "todos");
    expect(ids(down)).toEqual(["inbox", "todos", "new-thread", "board"]);
    expect(down.order).toEqual(["inbox", "todos", "new-thread"]);
    const up = moveSidebarDestination(down, "new-thread", "inbox");
    expect(ids(up)).toEqual(["new-thread", "inbox", "todos", "board"]);
    // Back at the untouched shell, nothing deviates from canonical order.
    expect(up.order).toEqual([]);
  });

  it("leaves an arrangement alone when the row or its target is unknown to it", () => {
    expect(moveSidebarDestination(untouched, "decisions", "inbox")).toBe(untouched);
    expect(moveSidebarDestination(untouched, "board", "board")).toBe(untouched);
  });

  it("lets every destination but Inbox be hidden, and only the workspace ones wait under More", () => {
    for (const { id, placement } of SIDEBAR_DESTINATIONS) {
      expect(sidebarDestinationZones(id)).toEqual(
        id === "inbox"
          ? ["shown"]
          : placement === "menu"
            ? ["shown", "menu", "hidden"]
            : ["shown", "hidden"],
      );
    }
  });
});
