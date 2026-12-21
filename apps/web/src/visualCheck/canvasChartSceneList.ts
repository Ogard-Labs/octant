import type { SceneMeta } from "./sceneList";

/** A waterfall, a bullet chart, and a slope chart on one Canvas. */
export const CANVAS_CHANGE_CHARTS_SCENE = "canvas-change-charts";
/** A chart that tells a data story, pinned beside its steps. */
export const CANVAS_DATA_STORY_SCENE = "canvas-data-story";
/** A shared dashboard in the snapshot viewer, its first filter's picker open. */
export const CANVAS_SHARED_FILTERS_SCENE = "canvas-shared-filters";

/**
 * The chart scenes, kept apart from the components that draw them so the
 * check, which runs in Node, can read the list without importing a
 * stylesheet.
 */
export const CANVAS_CHART_SCENES: ReadonlyArray<SceneMeta> = [
  { id: CANVAS_CHANGE_CHARTS_SCENE, narrow: true },
  { id: CANVAS_DATA_STORY_SCENE, narrow: true },
  {
    id: CANVAS_SHARED_FILTERS_SCENE,
    open: ".canvas-dashboard__filters [data-slot='select-trigger']",
    waitFor: "[role='listbox']",
  },
];
