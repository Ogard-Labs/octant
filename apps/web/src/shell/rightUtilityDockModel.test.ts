import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeWorkspaceLayoutNode,
  MAX_CONTEXT_SIDEBAR_WIDTH,
  MIN_CONTEXT_SIDEBAR_WIDTH,
  type WorkspaceLayoutNode,
} from "@octant/contracts/shell";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { describe, expect, it } from "vitest";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  dockWidthCeiling,
  COMPACT_DOCK_WIDTH,
  dockColumnIsFixed,
  environmentWidths,
  FLEXIBLE_DOCK_MIN_WIDTH,
  flexibleDockMinimum,
  resolveDockPresentationWidth,
  resolveRightUtilityDockSurface,
  DOCK_COLUMN_MIN_WIDTH,
  TILED_DOCK_MIN_WIDTH,
  TILED_DOCK_WIDTH,
  WIDE_PRIMARY_MIN,
  resolveTwoColumnDockWidth,
  sideBySidePanes,
  splitPrimaryMinimum,
  threadBoxMinimum,
  WORKBENCH_DOCK_WIDTH,
  type RightUtilityDockResolutionInput,
  type RightUtilityDockSurfaceAvailability,
  MULTI_INSTANCE_DOCK_SURFACES,
} from "./rightUtilityDockModel";

const validInput = {
  activeMode: "code",
  activeThreadId: "30000000-0000-4000-8000-000000000003",
  connectionState: "connected",
  presentationAvailability: "available",
  savedSurface: "browser",
} as const satisfies RightUtilityDockResolutionInput;

function surface(id: (typeof RIGHT_UTILITY_DOCK_SURFACES)[number]["id"]) {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

describe("how wide the right utility dock is", () => {
  const narrow = { storedWidth: 360, widthChosen: false };

  it("stays one width from the empty launcher to any tool, so a click moves nothing", () => {
    expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces: [] })).toBe(360);
    expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces: ["environment"] })).toBe(360);
  });

  it("holds the workbench width for any open flexible tool, whichever tab is in front", () => {
    for (const tool of [
      "review",
      "artifacts",
      "files",
      "terminal",
      "browser",
      "document",
      "ios-simulator",
      "android-emulator",
      "desktop",
    ]) {
      expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces: ["environment", tool] })).toBe(
        WORKBENCH_DOCK_WIDTH,
      );
    }
  });

  it("opens a column of panel tools at 360 and never moves it, however wide the dock was dragged", () => {
    for (const tool of ["vitals", "plan", "agents", "delivery", "side-chat", "pull-requests"]) {
      const tabSurfaces = ["environment", tool];
      expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces })).toBe(COMPACT_DOCK_WIDTH);
      expect(
        resolveDockPresentationWidth({ storedWidth: 700, widthChosen: true, tabSurfaces }),
      ).toBe(COMPACT_DOCK_WIDTH);
      expect(dockColumnIsFixed(tabSurfaces)).toBe(true);
    }
    expect(COMPACT_DOCK_WIDTH).toBe(360);
  });

  it("gives a flexible tool beside a fixed one the flexible width and a handle", () => {
    const tabSurfaces = ["environment", "vitals", "browser"];
    expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces })).toBe(WORKBENCH_DOCK_WIDTH);
    expect(dockColumnIsFixed(tabSurfaces)).toBe(false);
    expect(dockColumnIsFixed(["environment"])).toBe(false);
  });

  it("holds a flexible column to a 480px minimum and the dock's ceiling as its maximum", () => {
    expect(
      resolveDockPresentationWidth({ storedWidth: 300, widthChosen: true, tabSurfaces: ["files"] }),
    ).toBe(FLEXIBLE_DOCK_MIN_WIDTH);
    expect(FLEXIBLE_DOCK_MIN_WIDTH).toBe(480);
    expect(flexibleDockMinimum(1000)).toBe(480);
    expect(flexibleDockMinimum(400)).toBe(400);
  });

  it("holds the Browser's width while its tab is open, whichever tab is in front", () => {
    expect(
      resolveDockPresentationWidth({ ...narrow, tabSurfaces: ["environment", "browser"] }),
    ).toBe(WORKBENCH_DOCK_WIDTH);
  });

  it("returns to the saved width once the Browser closes", () => {
    expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces: ["environment"] })).toBe(360);
  });

  it("leaves a wider saved dock alone", () => {
    expect(
      resolveDockPresentationWidth({
        storedWidth: 800,
        widthChosen: false,
        tabSurfaces: ["terminal"],
      }),
    ).toBe(800);
  });

  it("keeps a width the person dragged to, even narrower than a Browser asks for", () => {
    expect(
      resolveDockPresentationWidth({
        storedWidth: 420,
        widthChosen: true,
        tabSurfaces: ["browser"],
      }),
    ).toBe(FLEXIBLE_DOCK_MIN_WIDTH);
  });

  it("keeps one width for the tool columns however many tools stack in them", () => {
    const stacked = { ...narrow, tabSurfaces: ["ios-simulator", "artifacts", "files"] };
    expect(resolveDockPresentationWidth(stacked)).toBe(WORKBENCH_DOCK_WIDTH);
    expect(resolveDockPresentationWidth({ ...narrow, tabSurfaces: ["artifacts"] })).toBe(
      WORKBENCH_DOCK_WIDTH,
    );
  });

  it("asks for two usable columns side by side, or the wider width a person dragged to", () => {
    expect(TILED_DOCK_WIDTH).toBe(2 * FLEXIBLE_DOCK_MIN_WIDTH);
    expect(resolveTwoColumnDockWidth({ storedWidth: 420, widthChosen: false })).toBe(
      TILED_DOCK_WIDTH,
    );
    expect(resolveTwoColumnDockWidth({ storedWidth: 1100, widthChosen: true })).toBe(1100);
  });

  it("follows a drag that makes two columns narrower, down to the columns' floor", () => {
    // Raised back to 960px, the handle moved and the dock did not.
    expect(resolveTwoColumnDockWidth({ storedWidth: 700, widthChosen: true })).toBe(700);
    expect(resolveTwoColumnDockWidth({ storedWidth: 300, widthChosen: true })).toBe(
      TILED_DOCK_MIN_WIDTH,
    );
  });

  it("lets two columns stand side by side where the room holds each at its floor", () => {
    // Two columns at their floor, and the few pixels the dock keeps for its
    // own handle, so an offered place is never drawn stacked.
    expect(TILED_DOCK_MIN_WIDTH).toBeGreaterThanOrEqual(2 * DOCK_COLUMN_MIN_WIDTH + 7);
    expect(TILED_DOCK_MIN_WIDTH).toBeLessThan(600);
    // A 1920px screen with the sidebar open: 1276px of workspace leaves 716px
    // of tool room, under the 960px the dock asks for and over the two
    // columns' floor. Environment floats over the stage and takes none of it.
    const room = dockWidthCeiling(1276, { tileColumns: 2, viewportWidth: 1920 });
    expect(room).toBe(716);
    expect(room).toBeLessThan(TILED_DOCK_WIDTH);
    expect(room).toBeGreaterThanOrEqual(TILED_DOCK_MIN_WIDTH);
  });
});

describe("how wide Environment is", () => {
  const usualSize = DEFAULT_THEME_SETTINGS.typography.ui.size;

  it("is 280px as a card and 320px as a column, and the dock reserves neither", () => {
    expect(environmentWidths(usualSize)).toMatchObject({ card: 280, column: 320 });
    // The dock's room is the workspace less the thread's minimum, with or
    // without a card over the stage.
    expect(dockWidthCeiling(1268, { tileColumns: 2, viewportWidth: 1400 })).toBe(
      1268 - WIDE_PRIMARY_MIN,
    );
  });

  it("grows with the interface's text, and asks the pane for the column beside a readable thread", () => {
    expect(environmentWidths(usualSize).minimum).toBe(480 + 12 + 320);
    expect(environmentWidths(2 * usualSize)).toEqual({
      card: 560,
      column: 640,
      minimum: 960 + 12 + 640,
    });
    // Smaller text never makes the rows narrower than they are drawn.
    expect(environmentWidths(usualSize - 3)).toEqual(environmentWidths(usualSize));
  });
});

describe("how wide the right utility dock may get", () => {
  it("takes at most half the workspace, so a stored 960px cannot squeeze the thread", () => {
    expect(dockWidthCeiling(1268)).toBe(634);
    expect(dockWidthCeiling(2600)).toBe(MAX_CONTEXT_SIDEBAR_WIDTH);
  });

  it("keeps the minimum in a window too narrow for half to fit a tool", () => {
    expect(dockWidthCeiling(400)).toBe(MIN_CONTEXT_SIDEBAR_WIDTH);
  });

  it("leaves the thread's minimum out of what the tool columns may take", () => {
    expect(dockWidthCeiling(1268, { tileColumns: 2, viewportWidth: 1400 })).toBe(
      1268 - WIDE_PRIMARY_MIN,
    );
    // One column: the same room, and never past half.
    expect(dockWidthCeiling(1268, { viewportWidth: 1600 })).toBe(634);
  });

  it("does not guess before the workspace has been measured", () => {
    expect(dockWidthCeiling(undefined)).toBe(MAX_CONTEXT_SIDEBAR_WIDTH);
  });
});

describe("resolving what the right utility dock shows", () => {
  it("publishes only the live thread-owned surfaces in stable order", () => {
    expect(RIGHT_UTILITY_DOCK_SURFACES).toEqual([
      {
        id: "environment",
        label: "Environment",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "side-chat",
        label: "Side Chat",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "navigator",
        label: "Navigator",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      {
        id: "browser",
        label: "Browser",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "files",
        label: "Files",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      {
        id: "document",
        label: "Document",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "plan",
        label: "Plan",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "delivery",
        label: "Delivery",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "agents",
        label: "Agents",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      {
        id: "review",
        label: "Review",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "pull-requests",
        label: "Pull requests",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "pull-request",
        label: "Pull request",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      {
        id: "terminal",
        label: "Terminal",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "tests",
        label: "Tests",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "ios-simulator",
        label: "iOS Simulator",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "android-emulator",
        label: "Android emulator",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "desktop",
        label: "Desktop",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "debug",
        label: "Run and debug",
        modes: ["code"],
        scope: "thread",
      },
      {
        id: "vitals",
        label: "Vitals",
        modes: ["work", "code"],
        scope: "thread",
      },
      {
        id: "artifacts",
        label: "Artifacts",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      {
        id: "tasks",
        label: "Tasks",
        modes: ["chat", "work", "code"],
        scope: "thread",
      },
      { id: "decisions", label: "Decisions", modes: ["chat", "work", "code"], scope: "thread" },
    ]);
  });

  it("opens a utility for the thread the active pane holds", () => {
    expect(resolveRightUtilityDockSurface(validInput)).toEqual({
      kind: "surface",
      surface: surface("browser"),
    });
  });

  it("keeps a thread utility selected but empty-handed when the active pane holds no thread", () => {
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "code",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "terminal",
      }),
    ).toMatchObject({
      kind: "unavailable",
      reason: "thread-required",
      surface: { id: "terminal" },
    });
  });

  it("opens Review without a thread when a Project pull request is selected in the central list", () => {
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "code",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "review",
        projectPullRequestReviewOpen: true,
      }),
    ).toEqual({
      kind: "surface",
      surface: surface("review"),
    });
  });

  it("a Work window offers the Project terminal with Developer tools off", () => {
    // Nothing about a folder Project's Developer tools switch reaches the dock:
    // the Terminal is offered to every folder thread, and opens its Project's.
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "work",
        activeThreadId: "30000000-0000-4000-8000-000000000003",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "terminal",
      }),
    ).toEqual({ kind: "surface", surface: surface("terminal") });
  });

  it("does not offer a mode-incompatible utility", () => {
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "chat",
        activeThreadId: "30000000-0000-4000-8000-000000000003",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "browser",
      }),
    ).toEqual({ kind: "closed", reason: "mode-invalid" });
  });

  it("offers Agents, Navigator, Files, Tasks, Artifacts, and a named Pull request tab for a text thread", () => {
    for (const { id } of RIGHT_UTILITY_DOCK_SURFACES) {
      expect(
        resolveRightUtilityDockSurface({
          activeMode: "chat",
          activeThreadId: "30000000-0000-4000-8000-000000000003",
          connectionState: "connected",
          presentationAvailability: "available",
          savedSurface: id,
        }),
      ).toEqual(
        id === "agents" ||
          id === "navigator" ||
          id === "files" ||
          id === "tasks" ||
          id === "decisions" ||
          id === "artifacts" ||
          id === "pull-request"
          ? { kind: "surface", surface: surface(id) }
          : { kind: "closed", reason: "mode-invalid" },
      );
    }
  });

  it("opens a pull-request tab even when the active pane holds no thread", () => {
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "code",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "pull-request",
      }),
    ).toEqual({
      kind: "surface",
      surface: surface("pull-request"),
    });
  });

  it("closes a restored pull-request list on a folder thread instead of promising a list", () => {
    // A folder Project has no authorized pull-request source, so the tool would
    // only ever render the dock's "no pull-request source" state there.
    expect(
      resolveRightUtilityDockSurface({
        activeMode: "work",
        activeThreadId: "30000000-0000-4000-8000-000000000003",
        connectionState: "connected",
        presentationAvailability: "available",
        savedSurface: "pull-requests",
      }),
    ).toEqual({ kind: "closed", reason: "mode-invalid" });
  });

  it("opens Review for a dock that still names the retired Changes id", () => {
    expect(
      resolveRightUtilityDockSurface({
        ...validInput,
        savedSurface: "changes",
      }),
    ).toEqual({
      kind: "surface",
      surface: surface("review"),
    });
  });

  it("opens Artifacts for a dock that still names the retired Canvas id", () => {
    expect(
      resolveRightUtilityDockSurface({
        ...validInput,
        savedSurface: "canvas",
      }),
    ).toEqual({
      kind: "surface",
      surface: surface("artifacts"),
    });
  });

  it.each(["context", "project-memory", "code-environment", "thread"] as const)(
    "refuses a restored %s tab and opens nothing",
    (savedSurface) => {
      expect(
        resolveRightUtilityDockSurface({
          ...validInput,
          savedSurface,
        }),
      ).toEqual({ kind: "closed", reason: "unknown-surface" });
    },
  );

  it.each([
    ["unknown", "unknown"],
    ["unavailable", "unavailable"],
    ["unauthorized", "unauthorized"],
  ] as const satisfies ReadonlyArray<readonly [RightUtilityDockSurfaceAvailability, string]>)(
    "fails closed when presentation availability is %s",
    (presentationAvailability, reason) => {
      expect(resolveRightUtilityDockSurface({ ...validInput, presentationAvailability })).toEqual({
        kind: "closed",
        reason,
      });
    },
  );

  it("fails closed while disconnected even when the saved surface was previously valid", () => {
    expect(
      resolveRightUtilityDockSurface({ ...validInput, connectionState: "disconnected" }),
    ).toEqual({ kind: "closed", reason: "disconnected" });
  });

  it.each([
    [null, "no-surface"],
    [undefined, "no-surface"],
    ["", "unknown-surface"],
    [{ id: "browser" }, "unknown-surface"],
    [1, "unknown-surface"],
  ] as const)("fails closed for malformed persisted surface %j", (savedSurface, reason) => {
    expect(resolveRightUtilityDockSurface({ ...validInput, savedSurface })).toEqual({
      kind: "closed",
      reason,
    });
  });

  it.each(["chat", "work", "code"] as const)(
    "does not let a %s Project keep a retired category tab open",
    (activeMode: ThreadRoute) => {
      expect(
        resolveRightUtilityDockSurface({
          activeMode,
          activeThreadId: "30000000-0000-4000-8000-000000000003",
          connectionState: "connected",
          presentationAvailability: "available",
          savedSurface: "project-memory",
        }),
      ).toEqual({ kind: "closed", reason: "unknown-surface" });
    },
  );
});

describe("multi-instance dock surfaces", () => {
  it("lets a reader keep several terminals and browsers open at once", () => {
    expect(MULTI_INSTANCE_DOCK_SURFACES.has("terminal")).toBe(true);
    expect(MULTI_INSTANCE_DOCK_SURFACES.has("browser")).toBe(true);
  });

  it("keeps a thread's single views single", () => {
    for (const surface of ["environment", "plan", "review", "files", "tests"]) {
      expect(MULTI_INSTANCE_DOCK_SURFACES.has(surface)).toBe(false);
    }
  });
});

describe("how wide the dock may get with two columns of tools", () => {
  // Workspace widths are the window less a 260px sidebar.
  it("keeps half of the workspace for one column where the thread's minimum leaves it", () => {
    expect(dockWidthCeiling(840, { tileColumns: 1, viewportWidth: 1100 })).toBe(280);
    expect(dockWidthCeiling(1180, { tileColumns: 1, viewportWidth: 1440 })).toBe(590);
    // From here up half the workspace is the stop.
    expect(dockWidthCeiling(1468, { tileColumns: 1, viewportWidth: 1728 })).toBe(734);
    expect(dockWidthCeiling(2068, { tileColumns: 1, viewportWidth: 2400 })).toBe(
      Math.min(MAX_CONTEXT_SIDEBAR_WIDTH, 1034),
    );
    expect(dockWidthCeiling(1180, { viewportWidth: 1440 })).toBe(590);
  });

  it("keeps the thread's 560px beside two columns too, from 1100px up", () => {
    // A second column never asks the thread for less than one column does.
    expect(dockWidthCeiling(840, { tileColumns: 2, viewportWidth: 1100 })).toBe(280);
    expect(dockWidthCeiling(1180, { tileColumns: 2, viewportWidth: 1440 })).toBe(620);
    expect(dockWidthCeiling(1468, { tileColumns: 2, viewportWidth: 1728 })).toBe(
      Math.min(MAX_CONTEXT_SIDEBAR_WIDTH, 1468 - WIDE_PRIMARY_MIN),
    );
    expect(dockWidthCeiling(2068, { tileColumns: 2, viewportWidth: 2400 })).toBe(
      Math.min(MAX_CONTEXT_SIDEBAR_WIDTH, 2068 - WIDE_PRIMARY_MIN),
    );
  });

  it("uses the smaller thread minimum below 1100px, as the stylesheet does", () => {
    expect(dockWidthCeiling(900, { tileColumns: 2, viewportWidth: 1000 })).toBe(540);
  });
});

describe("the narrowest the thread box gets", () => {
  // The thread header's lead ends on this line, so it is the one number every
  // dock state has to respect for the header to stay where it is.
  it("is the thread's own minimum where a 640px tool region fits beside it", () => {
    expect(threadBoxMinimum(1500, 1836)).toBe(WIDE_PRIMARY_MIN);
    expect(threadBoxMinimum(2068, 2400)).toBe(WIDE_PRIMARY_MIN);
  });

  it("is the thread's minimum in a workspace between 1200px and 1500px too", () => {
    expect(threadBoxMinimum(1464, 1800)).toBe(WIDE_PRIMARY_MIN);
    expect(threadBoxMinimum(1200, 1536)).toBe(WIDE_PRIMARY_MIN);
  });

  it("is the thread's own minimum under that, less only where a 280px tool column would not fit", () => {
    expect(threadBoxMinimum(1064, 1400)).toBe(WIDE_PRIMARY_MIN);
    expect(threadBoxMinimum(764, 1100)).toBe(484);
    expect(threadBoxMinimum(600, 1100)).toBe(360);
    // Under 1100px the thread's minimum is the smaller one.
    expect(threadBoxMinimum(900, 1000)).toBe(360);
  });
});

describe("what the panes of a split keep beside the dock", () => {
  const pane = (id: number) =>
    decodeWorkspaceLayoutNode({
      kind: "pane",
      nodeId: `00000000-0000-4000-8000-00000000070${String(id)}`,
      paneId: `00000000-0000-4000-8000-00000000071${String(id)}`,
      surface: {
        kind: "thread",
        id: `00000000-0000-4000-8000-00000000072${String(id)}`,
        threadId: `00000000-0000-4000-8000-00000000073${String(id)}`,
        mode: "chat",
        title: `Chat ${String(id)}`,
      },
    });
  const split = (
    orientation: "horizontal" | "vertical",
    first: WorkspaceLayoutNode,
    second: WorkspaceLayoutNode,
    id: number,
  ): WorkspaceLayoutNode =>
    decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: `00000000-0000-4000-8000-00000000074${String(id)}`,
      orientation,
      ratio: 0.5,
      first,
      second,
    });

  it("counts the panes standing side by side, not the ones stacked", () => {
    expect(sideBySidePanes(pane(1))).toBe(1);
    expect(sideBySidePanes(split("horizontal", pane(1), pane(2), 1))).toBe(2);
    expect(sideBySidePanes(split("vertical", pane(1), pane(2), 1))).toBe(1);
    expect(
      sideBySidePanes(split("horizontal", pane(1), split("vertical", pane(2), pane(3), 2), 1)),
    ).toBe(2);
  });

  it("keeps 440px for each pane and the line between them, and nothing extra for one pane", () => {
    expect(splitPrimaryMinimum(pane(1))).toBeUndefined();
    expect(splitPrimaryMinimum(undefined)).toBeUndefined();
    expect(splitPrimaryMinimum(split("horizontal", pane(1), pane(2), 1))).toBe(881);
  });

  it("makes the tool columns give first, so two threads keep their tool buttons at 1800px", () => {
    // 1464px of workspace: one pane leaves the tools half of it, two leave 583px.
    expect(dockWidthCeiling(1464, { viewportWidth: 1800 })).toBe(732);
    expect(dockWidthCeiling(1464, { viewportWidth: 1800, primaryMinimum: 881 })).toBe(583);
    // Never under the tool column's own minimum: then the panes give.
    expect(dockWidthCeiling(1464, { viewportWidth: 1800, primaryMinimum: 1300 })).toBe(
      MIN_CONTEXT_SIDEBAR_WIDTH,
    );
  });
});
