import { isThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadRowActions } from "./ThreadRowMenu";
import type { SidebarThreadDragRow } from "../shell/useWorkspaceTabDrag";
import type { GroupThread, ThreadGroupsController } from "./threadGroupStore";
import type {
  SidebarRowDropAction,
  SidebarRowDropState,
  SidebarRowDropZone,
} from "./sidebarRowDrop";
import "./sidebar-row-drop.css";

/**
 * What a row dragged within the sidebar does, loaded with the first drag so
 * the window's first load does not carry it.
 */
export const SIDEBAR_ROW_DROP_LABELS: Readonly<
  Record<"pin" | "unpin" | "settle" | "reopen" | "wake" | "leave-group", string>
> = {
  pin: "Pin",
  unpin: "Unpin",
  settle: "Settle",
  reopen: "Un-settle",
  wake: "Wake",
  "leave-group": "Remove from group",
};

const TO_GROUP = "move-to-group:";
const WITH_THREAD = "group-with:";
const UNDER = "coordinate:";

type DragRow = Pick<SidebarThreadDragRow, "mode" | "threadId" | "projectId"> & SidebarRowDropState;
type Groups = Pick<ThreadGroupsController, "groups" | "groupOf">;

function dropActionLabel(action: SidebarRowDropAction, groups: Groups | undefined): string {
  if (action.startsWith(WITH_THREAD)) return "New group";
  if (action.startsWith(UNDER)) return "Coordinate…";
  if (action.startsWith(TO_GROUP)) {
    const group = groups?.groups.find(({ id }) => id === action.slice(TO_GROUP.length));
    return `Move to ${group?.name ?? "group"}`;
  }
  return SIDEBAR_ROW_DROP_LABELS[action as keyof typeof SIDEBAR_ROW_DROP_LABELS];
}

/** What dragging a row out of the shelf or the Pinned group it rests in undoes. */
function undoRest(row: SidebarRowDropState): SidebarRowDropAction | null {
  if (row.shelf === "completed") return "reopen";
  if (row.shelf === "snoozed") return "wake";
  return row.fromPinned === true && row.pinned === true ? "unpin" : null;
}

/**
 * What a drop in or out of a group lifts first. Groups draws a pinned thread
 * among the pinned ones and nowhere else; the list draws it in its group, pin
 * and all.
 */
const undoRestAmongGroups = (row: SidebarRowDropState): SidebarRowDropAction | null =>
  undoRest({ ...row, fromPinned: row.pinStays !== true });

const groupThread = ({ mode, threadId }: DragRow): GroupThread | undefined =>
  mode === undefined ? undefined : { mode, threadId };

/**
 * The action a row dropped on a zone asks for, or none. Snoozed is never a
 * target, because a snooze needs a time the drop cannot give. Dragging a row
 * out of a shelf or the Pinned group, anywhere else in the list, undoes that
 * rest; a row dropped where it already is asks for nothing.
 */
export function sidebarRowDropAction(input: {
  readonly row: DragRow;
  readonly zone: SidebarRowDropZone;
  readonly groups?: Groups | undefined;
}): SidebarRowDropAction | null {
  const { row, zone } = input;
  if (row.pinOnly === true) {
    if (zone === "pinned") return row.pinned !== true ? "pin" : null;
    return zone === "list" && row.fromPinned === true && row.pinned === true ? "unpin" : null;
  }
  switch (zone) {
    case "pinned":
      return row.pinned !== true ? "pin" : null;
    case "completed":
      return row.shelf === "completed" ? null : "settle";
    case "snoozed":
      return null;
    case "list":
      return undoRest(row);
  }
  const thread = groupThread(row);
  if (thread === undefined) return null;
  const held = input.groups?.groupOf(thread);
  const undone = undoRestAmongGroups(row);
  if (zone === "ungrouped") return held === undefined ? (undoRest(row) ?? undone) : "leave-group";
  if (zone.startsWith("group:")) {
    const id = zone.slice("group:".length);
    return id === held?.id ? undone : `${TO_GROUP}${id}`;
  }
  const target = zone.slice("thread:".length);
  if (target === `${thread.mode}:${thread.threadId}`) return null;
  return undone ?? (`${WITH_THREAD}${target}` as SidebarRowDropAction);
}

type DropRect = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

const holds = (rect: DropRect, point: { readonly x: number; readonly y: number }): boolean =>
  point.x >= rect.left &&
  point.x <= rect.left + rect.width &&
  point.y >= rect.top &&
  point.y <= rect.top + rect.height;

/**
 * The zone under a point. A shelf or a group sits inside the list, and a thread
 * inside the threads in no group, so the narrower zone wins.
 */
export function resolveSidebarRowDropZone(
  point: { readonly x: number; readonly y: number },
  zones: ReadonlyArray<{
    readonly zone: SidebarRowDropZone;
    readonly rect: DropRect;
  }>,
): SidebarRowDropZone | null {
  const under = zones.filter(({ rect }) => holds(rect, point));
  const found =
    under.find((entry) => entry.zone.startsWith("thread:")) ??
    under.find((entry) => entry.zone !== "list") ??
    under[0];
  return found?.zone ?? null;
}

/**
 * The part of a zone the person can see: its box cut to every box that clips
 * it, or null when none of it shows. A bounding box ignores overflow, so a
 * Pinned group taller than the scrolling list reached under the dock below
 * and took a drop meant for the visible Settled shelf there.
 */
export function visibleSidebarRowDropRect(
  rect: DropRect,
  clips: ReadonlyArray<DropRect>,
): DropRect | null {
  let left = rect.left;
  let top = rect.top;
  let right = rect.left + rect.width;
  let bottom = rect.top + rect.height;
  for (const clip of clips) {
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.left + clip.width);
    bottom = Math.min(bottom, clip.top + clip.height);
  }
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function clippingBoxes(element: HTMLElement): ReadonlyArray<DropRect> {
  const boxes: Array<DropRect> = [];
  for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      boxes.push(ancestor.getBoundingClientRect());
    }
  }
  return boxes;
}

const FIXED_ZONES: ReadonlyArray<string> = ["pinned", "snoozed", "completed", "list", "ungrouped"];

function isDropZone(zone: string | undefined): zone is SidebarRowDropZone {
  if (zone === undefined) return false;
  if (FIXED_ZONES.includes(zone) || /^group:./.test(zone)) return true;
  return isThreadRoute(/^thread:([^:]+):./.exec(zone)?.[1]);
}

/** The zones whose box holds the point; what clips a box is asked only for those. */
export function measureSidebarRowDropZones(
  point: { readonly x: number; readonly y: number },
  root: ParentNode = document,
): ReadonlyArray<{ readonly zone: SidebarRowDropZone; readonly rect: DropRect }> {
  return [...root.querySelectorAll<HTMLElement>("[data-sidebar-row-drop]")].flatMap((element) => {
    const zone = element.dataset.sidebarRowDrop;
    const box = element.getBoundingClientRect();
    if (!isDropZone(zone) || !holds(box, point)) return [];
    const rect = visibleSidebarRowDropRect(box, clippingBoxes(element));
    return rect === null ? [] : [{ zone, rect }];
  });
}

/**
 * The coordinator whose row is under the point, for a thread it can take. A
 * row it cannot take finds the zones it always found there.
 */
export function coordinatorUnderPoint(
  point: { readonly x: number; readonly y: number },
  row: DragRow,
  root: ParentNode = document,
): string | undefined {
  if (row.coordinatable !== true || row.projectId === undefined) return undefined;
  for (const element of root.querySelectorAll<HTMLElement>("[data-coordinator-drop]")) {
    const { coordinatorDrop, coordinatorDropProject } = element.dataset;
    if (coordinatorDropProject !== row.projectId || coordinatorDrop === row.threadId) continue;
    const box = element.getBoundingClientRect();
    if (!holds(box, point)) continue;
    const seen = visibleSidebarRowDropRect(box, clippingBoxes(element));
    if (seen !== null && holds(seen, point)) return coordinatorDrop;
  }
  return undefined;
}

/** Where a row dragged over the sidebar lands, or null when the drop asks nothing. */
export function sidebarRowDropDestination(input: {
  readonly point: { readonly x: number; readonly y: number };
  readonly row: DragRow;
  readonly groups?: Groups | undefined;
  readonly zones?: ReturnType<typeof measureSidebarRowDropZones>;
}): {
  readonly kind: "sidebar";
  readonly zone: SidebarRowDropZone;
  readonly action: SidebarRowDropAction;
  readonly label: string;
} | null {
  const { groups, point, row } = input;
  const coordinator = input.zones === undefined ? coordinatorUnderPoint(point, row) : undefined;
  if (coordinator !== undefined) {
    const action = `${UNDER}${coordinator}` as const;
    return {
      kind: "sidebar",
      zone: `coordinator:${coordinator}`,
      action,
      label: dropActionLabel(action, groups),
    };
  }
  const zone = resolveSidebarRowDropZone(point, input.zones ?? measureSidebarRowDropZones(point));
  if (zone === null) return null;
  const action = sidebarRowDropAction({ row, zone, groups });
  return action === null
    ? null
    : { kind: "sidebar", zone, action, label: dropActionLabel(action, groups) };
}

/**
 * Carries out a drop through the row menu's own handlers, so the host decides,
 * a refusal shows its sentence, and an accepted change offers Undo.
 */
export function runSidebarRowDrop(
  action: SidebarRowDropAction,
  row: Pick<SidebarThreadDragRow, "mode" | "rowId" | "threadId"> & SidebarRowDropState,
  actions: Pick<
    ThreadRowActions,
    "onPinThread" | "onCompleteThread" | "onReopenThread" | "onWakeThread" | "onCoordinateThreads"
  >,
  groups?: Pick<ThreadGroupsController, "fileThreads" | "unfileThreads" | "groupThreads">,
  /** Makes a group while groups are off, which turns them on. */
  newGroup?: (threads: ReadonlyArray<GroupThread>) => void,
): void {
  const { rowId } = row;
  switch (action) {
    case "pin":
      return actions.onPinThread?.(rowId, true);
    case "unpin":
      return actions.onPinThread?.(rowId, false);
    case "settle":
      return actions.onCompleteThread?.(rowId);
    case "reopen":
      return actions.onReopenThread?.(rowId);
    case "wake":
      return actions.onWakeThread?.(rowId);
  }
  // The review opens with the coordinator chosen. Nothing is granted by the drop.
  if (action.startsWith(UNDER)) {
    return actions.onCoordinateThreads?.([rowId], action.slice(UNDER.length));
  }
  const thread = groupThread(row);
  const makeGroup = groups?.groupThreads ?? newGroup;
  if (thread === undefined || makeGroup === undefined) return;
  // A pinned or put-away thread is not drawn in its group, so a drop there
  // lifts that too: it lands where the person let go of it.
  const rest = undoRestAmongGroups(row);
  if (rest !== null) runSidebarRowDrop(rest, row, actions);
  // Groups can be turned off while a row is held.
  if (action === "leave-group") return void groups?.unfileThreads([thread]);
  if (action.startsWith(TO_GROUP)) {
    return void groups?.fileThreads([thread], action.slice(TO_GROUP.length));
  }
  const [, mode, target] = /^group-with:([^:]+):(.+)$/.exec(action) ?? [];
  if (!isThreadRoute(mode) || target === undefined) return;
  void makeGroup([{ mode, threadId: target }, thread]);
}
