import type { WorkspaceLayoutNode, WorkspaceOperation } from "@octant/contracts/shell";
import type { PaneId } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";

type WorkspacePane = Extract<WorkspaceLayoutNode, { readonly kind: "pane" }>;

function firstPane(node: WorkspaceLayoutNode): WorkspacePane {
  return node.kind === "pane" ? node : firstPane(node.first);
}

/**
 * The steps that turn one start pane back into `layout`. They are the ordinary
 * open and split operations, so the host checks each pane it brings back as it
 * would one the person opened: a thread that has gone since stays gone. Every
 * pane keeps its id but the first, which is the start pane itself.
 */
export function layoutReplay(input: {
  readonly mode: ThreadRoute;
  readonly layout: WorkspaceLayoutNode;
  readonly activePaneId: PaneId;
  readonly startPaneId: PaneId;
}): ReadonlyArray<WorkspaceOperation> {
  const { mode, layout, startPaneId } = input;
  const steps: WorkspaceOperation[] = [];
  const first = firstPane(layout);
  if (first.surface.kind !== "welcome")
    steps.push({ kind: "open-surface", mode, paneId: startPaneId, surface: first.surface });
  const split = (node: WorkspaceLayoutNode, paneId: PaneId): void => {
    if (node.kind === "pane") return;
    const second = firstPane(node.second);
    steps.push({
      kind: "split-pane",
      mode,
      targetPaneId: paneId,
      surface: second.surface,
      splitNodeId: node.nodeId,
      newPaneNodeId: second.nodeId,
      newPaneId: second.paneId,
      orientation: node.orientation,
      placement: "after",
      ratio: node.ratio,
    });
    split(node.first, paneId);
    split(node.second, second.paneId);
  };
  split(layout, startPaneId);
  // The last split made its own pane the active one.
  const active = panes(layout).find((pane) => String(pane.paneId) === String(input.activePaneId));
  if (active !== undefined && active.surface.kind !== "welcome" && layout.kind === "split")
    steps.push({
      kind: "open-surface",
      mode,
      paneId: active === first ? startPaneId : active.paneId,
      surface: active.surface,
    });
  return steps;
}

function panes(node: WorkspaceLayoutNode): ReadonlyArray<WorkspacePane> {
  return node.kind === "pane" ? [node] : [...panes(node.first), ...panes(node.second)];
}
