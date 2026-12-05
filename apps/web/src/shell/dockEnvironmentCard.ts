import { shownUtilityTabIds, type ThreadUtilityDockState } from "./rightUtilityDockSelection";

/**
 * How the side panel divides between the Environment card and the tool tabs.
 * Environment is a card of its own over the thread; every other open tool is a
 * tab in the panel's bar. Pure, so the width model, the surface and the resize
 * handle read one answer.
 */
export interface DockEnvironmentSplit {
  /** The open Environment tab, absent when Environment is not open. */
  readonly environmentTabId?: string;
  /** The tool tabs the panel's body shows: one, or the two sides of a split. */
  readonly toolTabIds: ReadonlyArray<string>;
}

export function splitEnvironmentCard(state: ThreadUtilityDockState): DockEnvironmentSplit {
  const environmentTabId = state.tabs.find((tab) => tab.surface === "environment")?.id;
  const toolTabIds = shownUtilityTabIds(environmentApart(state)).filter(
    (id) => id !== environmentTabId,
  );
  return environmentTabId === undefined ? { toolTabIds } : { environmentTabId, toolTabIds };
}

/**
 * The panel's state with Environment kept apart from the tabs: it is never the
 * tab in front while another tool is open, since its card stands over the
 * thread and the panel shows the tool. As a tab in front it took the tool off
 * screen while the tool's tab stayed open.
 */
export function environmentApart(state: ThreadUtilityDockState): ThreadUtilityDockState {
  const environmentId = state.tabs.find((tab) => tab.surface === "environment")?.id;
  if (environmentId === undefined) return state;
  if (state.active !== undefined && state.active !== environmentId) return state;
  const front = state.tabs.findLast((tab) => tab.id !== environmentId)?.id ?? environmentId;
  return front === state.active ? state : { ...state, active: front };
}

/**
 * Opens the Environment card and changes nothing else: the tabs, the tab in
 * front and a split stay as they are.
 */
export function withEnvironmentOpen(state: ThreadUtilityDockState): ThreadUtilityDockState {
  if (state.tabs.some((tab) => tab.surface === "environment")) return state;
  return {
    ...state,
    tabs: [...state.tabs, { id: "environment", surface: "environment" }],
    ...(state.active === undefined ? { active: "environment" } : {}),
  };
}
