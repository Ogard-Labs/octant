import { applyWorkspaceOperation, defaultWindowWorkspace } from "@octant/domain/shell-policy";
import {
  decodeLayoutNodeId,
  decodePaneId,
  decodeThreadId,
  decodeWindowId,
  decodeWorkspaceTabId,
  type SplitRatio,
  type WorkspaceLayoutNode,
  type WorkspaceTab,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { layoutReplay } from "./layoutReplay";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const thread = (n: number): WorkspaceTab =>
  ({
    kind: "thread",
    id: decodeWorkspaceTabId(id(n)),
    mode: "code",
    threadId: decodeThreadId(id(n + 100)),
    title: `Thread ${n}`,
  }) as WorkspaceTab;
const pane = (n: number, surface: WorkspaceTab = thread(n)): WorkspaceLayoutNode => ({
  kind: "pane",
  nodeId: decodeLayoutNodeId(id(n + 200)),
  paneId: decodePaneId(id(n + 300)),
  surface,
});
const split = (
  n: number,
  orientation: "horizontal" | "vertical",
  ratio: number,
  first: WorkspaceLayoutNode,
  second: WorkspaceLayoutNode,
): WorkspaceLayoutNode => ({
  kind: "split",
  nodeId: decodeLayoutNodeId(id(n + 400)),
  orientation,
  ratio: ratio as SplitRatio,
  first,
  second,
});

const start = defaultWindowWorkspace(decodeWindowId(id(1)));
const startPane = () => {
  const pane = start.layouts.code;
  if (pane.kind !== "pane") throw new Error("A new workspace starts on one pane.");
  return pane;
};

function replayed(layout: WorkspaceLayoutNode, activePane: number) {
  const first = startPane();
  const result = layoutReplay({
    mode: "code",
    layout,
    activePaneId: decodePaneId(id(activePane + 300)),
    start: first,
  }).steps.reduce((workspace, step) => applyWorkspaceOperation(workspace, step), start);
  return { layout: result.layouts.code, active: result.activePaneIds.code, startPane: first };
}

/** The layout as it comes back: the first pane is the start pane, every other keeps its ids. */
function inStartPane(node: WorkspaceLayoutNode, start: WorkspaceLayoutNode): WorkspaceLayoutNode {
  if (node.kind === "split") return { ...node, first: inStartPane(node.first, start) };
  return start.kind === "pane" ? { ...start, surface: node.surface } : node;
}

describe("layoutReplay", () => {
  it("puts nested splits back with their order, sizes, surfaces and active pane", () => {
    const layout = split(
      1,
      "horizontal",
      0.4,
      split(2, "vertical", 0.3, pane(1), pane(2)),
      split(3, "vertical", 0.7, pane(3), split(4, "horizontal", 0.5, pane(4), pane(5))),
    );
    const back = replayed(layout, 3);
    expect(back.layout).toEqual(inStartPane(layout, back.startPane));
    expect(String(back.active)).toBe(id(303));
  });

  it("puts a lone thread back in the start pane", () => {
    const back = replayed(pane(1), 1);
    expect(back.layout).toEqual({ ...back.startPane, surface: thread(1) });
    expect(back.active).toBe(back.startPane.paneId);
  });

  it("makes the first pane the active one again after the splits", () => {
    const back = replayed(split(1, "horizontal", 0.5, pane(1), pane(2)), 1);
    expect(back.active).toBe(back.startPane.paneId);
  });

  it.each([
    ["a thread", pane(1)],
    ["a start page", pane(1, { ...startPane().surface, id: decodeWorkspaceTabId(id(900)) })],
  ])("brings back the original pane when %s stands to its left", (_, left) => {
    // The reset hands the original pane's ids to the start pane it leaves.
    const original = startPane();
    const layout = split(1, "horizontal", 0.4, left, split(2, "vertical", 0.6, original, pane(3)));
    const replay = layoutReplay({
      mode: "code",
      layout,
      activePaneId: original.paneId,
      start: original,
    });
    const back = replay.steps.reduce(
      (workspace, step) => applyWorkspaceOperation(workspace, step),
      start,
    ).layouts.code;
    const shape = (node: WorkspaceLayoutNode): unknown =>
      node.kind === "pane"
        ? [node.surface.kind, node.surface.kind === "thread" ? node.surface.threadId : ""]
        : [node.orientation, node.ratio, shape(node.first), shape(node.second)];
    expect(shape(back)).toEqual(shape(layout));
    expect(String(replay.paneId(original.paneId))).toBe(id(301));
    expect(String(replay.paneId(decodePaneId(id(301))))).toBe(String(original.paneId));
    expect(String(replay.paneId(decodePaneId(id(303))))).toBe(id(303));
  });
});
