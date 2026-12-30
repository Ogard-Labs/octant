import type {
  WorkspaceLayoutNode,
  WorkspaceOperation,
  WorkspaceTab,
} from "@octant/contracts/shell";
import type { PaneId } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";

type WorkspacePane = Extract<WorkspaceLayoutNode, { readonly kind: "pane" }>;

function firstPane(node: WorkspaceLayoutNode): WorkspacePane {
  return node.kind === "pane" ? node : firstPane(node.first);
}

/** Trades two ids for each other, so a set of ids that was unique stays unique. */
function swapped<Id extends string>(a: Id, b: Id): (id: Id) => Id {
  return (id) => (id === a ? b : id === b ? a : id);
}

export interface LayoutReplay {
  readonly steps: ReadonlyArray<WorkspaceOperation>;
  /** The pane that stands where the replaced layout's `paneId` stood. */
  readonly paneId: (paneId: PaneId) => PaneId;
}

/**
 * The steps that turn one start pane back into `layout`. They are the ordinary
 * open and split operations, so the host checks each pane it brings back as it
 * would one the person opened: a thread that has gone since stays gone.
 *
 * The layout's first pane goes into the start pane. A reset gives that pane the
 * ids a workspace is born with, which another pane of the layout may hold, when
 * the original pane was split to its left or above. The two trade ids then;
 * every other pane keeps its own.
 */
export function layoutReplay(input: {
  readonly mode: ThreadRoute;
  readonly layout: WorkspaceLayoutNode;
  readonly activePaneId: PaneId;
  readonly start: WorkspacePane;
}): LayoutReplay {
  const { mode, layout, start } = input;
  const first = firstPane(layout);
  const paneId = swapped(first.paneId, start.paneId);
  const nodeId = swapped(first.nodeId, start.nodeId);
  const surfaceId = swapped(first.surface.id, start.surface.id);
  // A start page in the first pane is the one the reset left there, id and all.
  const surfaceOf = (pane: WorkspacePane): WorkspaceTab =>
    first.surface.kind === "welcome"
      ? { ...pane.surface, id: surfaceId(pane.surface.id) }
      : pane.surface;

  const steps: WorkspaceOperation[] = [];
  if (first.surface.kind !== "welcome")
    steps.push({ kind: "open-surface", mode, paneId: start.paneId, surface: first.surface });
  const split = (node: WorkspaceLayoutNode, targetPaneId: PaneId): void => {
    if (node.kind === "pane") return;
    const second = firstPane(node.second);
    const newPaneId = paneId(second.paneId);
    steps.push({
      kind: "split-pane",
      mode,
      targetPaneId,
      surface: surfaceOf(second),
      splitNodeId: nodeId(node.nodeId),
      newPaneNodeId: nodeId(second.nodeId),
      newPaneId,
      orientation: node.orientation,
      placement: "after",
      ratio: node.ratio,
    });
    split(node.first, targetPaneId);
    split(node.second, newPaneId);
  };
  split(layout, start.paneId);
  // The last split made its own pane the active one.
  const active = panes(layout).find((pane) => pane.paneId === input.activePaneId);
  if (active !== undefined && active.surface.kind !== "welcome" && layout.kind === "split")
    steps.push({
      kind: "open-surface",
      mode,
      paneId: paneId(active.paneId),
      surface: active.surface,
    });
  return { steps, paneId };
}

function panes(node: WorkspaceLayoutNode): ReadonlyArray<WorkspacePane> {
  return node.kind === "pane" ? [node] : [...panes(node.first), ...panes(node.second)];
}
