import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  MAX_SIDEBAR_ROW_ITEMS_PER_LINE,
  SIDEBAR_ROW_LINE_KEYS,
  type SidebarRowFieldId,
  type SidebarRowHeightMode,
  type SidebarRowHiddenDisplays,
  type SidebarRowItemDisplay,
  type SidebarRowLayout,
  type SidebarRowLayouts,
  type SidebarRowLineKey,
  type SidebarRowProperties,
  type SidebarRowPropertyVisibility,
  type SidebarRowPullRequestDisplay,
  type SidebarRowSlotItem,
  type SidebarRowTimeDisplay,
  type SidebarRowTitleDisplay,
} from "@octant/contracts/shell";

export type SidebarRowLayoutView = "projects" | "activity";

export const SIDEBAR_ROW_LAYOUT_PRESET_IDS = ["compact", "default", "detailed"] as const;
export type SidebarRowLayoutPresetId = (typeof SIDEBAR_ROW_LAYOUT_PRESET_IDS)[number];

/**
 * The facts each sidebar list view can place on a thread row.
 *
 * A Project tree row already sits under its Project heading, so Project icon
 * and Project name belong to the list's rows only.
 */
export const SIDEBAR_ROW_FIELDS_FOR_VIEW: Readonly<
  Record<SidebarRowLayoutView, ReadonlyArray<SidebarRowFieldId>>
> = {
  projects: [
    "title",
    "time-and-status",
    "environment",
    "branch",
    "pull-request",
    "linked-issues",
    "running-terminals",
    "running-subagents",
    "provider",
    "live-step",
  ],
  activity: [
    "title",
    "time-and-status",
    "project-icon",
    "project-name",
    "environment",
    "branch",
    "pull-request",
    "linked-issues",
    "running-terminals",
    "running-subagents",
    "provider",
    "live-step",
  ],
};

export function defaultSidebarRowSlotItem(field: SidebarRowFieldId): SidebarRowSlotItem {
  switch (field) {
    case "title":
      return { kind: "field", field: "title", display: "one-line" };
    case "environment":
      return { kind: "field", field: "environment", display: "icon-and-name" };
    case "branch":
      return { kind: "field", field: "branch", display: "icon-and-name" };
    case "time-and-status":
      return { kind: "field", field: "time-and-status", display: "compact" };
    case "pull-request":
      return { kind: "field", field: "pull-request", display: "icon-and-number" };
    default:
      return { kind: "field", field };
  }
}

export function cloneSidebarRowLayout(layout: SidebarRowLayout): SidebarRowLayout {
  return {
    lines: {
      top: layout.lines.top.map((item) => ({ ...item })),
      middle: layout.lines.middle.map((item) => ({ ...item })),
      bottom: layout.lines.bottom.map((item) => ({ ...item })),
    },
    rowHeight: layout.rowHeight,
  };
}

export function resetSidebarRowLayout(view: SidebarRowLayoutView): SidebarRowLayout {
  return cloneSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUTS[view]);
}

const COMPACT_SIDEBAR_ROW_LAYOUTS: Readonly<Record<SidebarRowLayoutView, SidebarRowLayout>> = {
  projects: {
    lines: {
      top: [
        { kind: "field", field: "title", display: "one-line" },
        { kind: "spacer" },
        { kind: "field", field: "time-and-status", display: "compact" },
      ],
      middle: [],
      bottom: [],
    },
    rowHeight: "fit",
  },
  activity: {
    lines: {
      top: [
        { kind: "field", field: "project-icon" },
        { kind: "field", field: "title", display: "one-line" },
        { kind: "spacer" },
        { kind: "field", field: "time-and-status", display: "compact" },
      ],
      middle: [],
      bottom: [],
    },
    rowHeight: "fit",
  },
};

const DETAILED_SIDEBAR_ROW_LAYOUTS: Readonly<Record<SidebarRowLayoutView, SidebarRowLayout>> = {
  projects: {
    lines: {
      top: [{ kind: "field", field: "title", display: "one-line" }],
      middle: [
        { kind: "field", field: "time-and-status", display: "with-label" },
        { kind: "field", field: "branch", display: "icon-and-name" },
        { kind: "field", field: "pull-request", display: "with-checks" },
        { kind: "field", field: "linked-issues" },
        { kind: "spacer" },
        { kind: "field", field: "provider" },
      ],
      bottom: [
        { kind: "field", field: "environment", display: "icon-and-name" },
        { kind: "field", field: "running-terminals" },
        { kind: "field", field: "running-subagents" },
        { kind: "field", field: "live-step" },
      ],
    },
    rowHeight: "fit",
  },
  activity: {
    lines: {
      top: [
        { kind: "field", field: "project-icon" },
        { kind: "field", field: "project-name" },
        { kind: "spacer" },
        { kind: "field", field: "time-and-status", display: "with-label" },
      ],
      middle: [{ kind: "field", field: "title", display: "one-line" }],
      bottom: [
        { kind: "field", field: "environment", display: "icon-and-name" },
        { kind: "field", field: "branch", display: "icon-and-name" },
        { kind: "spacer" },
        { kind: "field", field: "running-terminals" },
        { kind: "field", field: "running-subagents" },
        { kind: "field", field: "pull-request", display: "with-checks" },
        { kind: "field", field: "linked-issues" },
        { kind: "field", field: "provider" },
      ],
    },
    rowHeight: "fit",
  },
};

/** The list's Detailed row until 2026-12-27, whose title stood over two quiet lines. */
const TITLE_FIRST_DETAILED_ACTIVITY_ROW: SidebarRowLayout = {
  lines: {
    top: [{ kind: "field", field: "title", display: "one-line" }],
    middle: [
      { kind: "field", field: "time-and-status", display: "with-label" },
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "field", field: "branch", display: "icon-and-name" },
    ],
    bottom: [
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-terminals" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "pull-request", display: "with-checks" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ],
  },
  rowHeight: "fit",
};

/** The list's default row from 2026-12-07 until 2026-12-26, its linked work beside the computer. */
const LINKED_WORK_BESIDE_COMPUTER_ACTIVITY_ROW: SidebarRowLayout = {
  lines: {
    top: [
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "spacer" },
      { kind: "field", field: "time-and-status", display: "with-label" },
    ],
    middle: [{ kind: "field", field: "title", display: "one-line" }],
    bottom: [
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ],
  },
  rowHeight: "fit",
};

/** The list's default row on 2026-12-27, whose title stood over one quiet line. */
const TITLE_FIRST_ACTIVITY_ROW: SidebarRowLayout = {
  lines: {
    top: [{ kind: "field", field: "title", display: "one-line" }],
    middle: [
      { kind: "field", field: "time-and-status", display: "with-label" },
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ],
    bottom: [],
  },
  rowHeight: "fit",
};

/** The title's line as the built-in rows drew it until 2026-12-27, ending in the state or the time. */
const STATE_BESIDE_TITLE: SidebarRowLayout["lines"]["top"] = [
  { kind: "field", field: "title", display: "one-line" },
  { kind: "spacer" },
  { kind: "field", field: "time-and-status", display: "with-label" },
];

/** A built-in row as it was while its state stood beside the title. */
function withStateBesideTitle(layout: SidebarRowLayout): SidebarRowLayout {
  return {
    ...layout,
    lines: {
      ...layout.lines,
      top: STATE_BESIDE_TITLE,
      middle: layout.lines.middle.filter(
        (item) => item.kind === "spacer" || item.field !== "time-and-status",
      ),
    },
  };
}

/** The Project tree's default row on 2026-12-26, whose issues stood before its pull request. */
const ISSUES_FIRST_PROJECTS_ROW: SidebarRowLayout = {
  lines: {
    top: STATE_BESIDE_TITLE,
    middle: [
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-terminals" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "linked-issues" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "branch", display: "icon-and-name" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ],
    bottom: [],
  },
  rowHeight: "fit",
};

/** The list's default row on 2026-12-26, whose linked work stood after the spacer. */
const LINKED_WORK_AT_END_ACTIVITY_ROW: SidebarRowLayout = {
  lines: {
    top: STATE_BESIDE_TITLE,
    middle: [
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-subagents" },
      { kind: "spacer" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "field", field: "provider" },
    ],
    bottom: [],
  },
  rowHeight: "fit",
};

/**
 * Rows that were built in once. Settings hold a full copy of the row, so a copy
 * that still says one of these is the preset that was saved, not an
 * arrangement a person made, and it follows the preset.
 */
const SUPERSEDED_SIDEBAR_ROWS: Readonly<
  Record<
    SidebarRowLayoutView,
    ReadonlyArray<{ readonly row: SidebarRowLayout; readonly preset: SidebarRowLayoutPresetId }>
  >
> = {
  projects: [
    { row: ISSUES_FIRST_PROJECTS_ROW, preset: "default" },
    { row: withStateBesideTitle(DETAILED_SIDEBAR_ROW_LAYOUTS.projects), preset: "detailed" },
  ],
  activity: [
    { row: LINKED_WORK_BESIDE_COMPUTER_ACTIVITY_ROW, preset: "default" },
    { row: LINKED_WORK_AT_END_ACTIVITY_ROW, preset: "default" },
    { row: TITLE_FIRST_ACTIVITY_ROW, preset: "default" },
    { row: withStateBesideTitle(TITLE_FIRST_DETAILED_ACTIVITY_ROW), preset: "detailed" },
    { row: TITLE_FIRST_DETAILED_ACTIVITY_ROW, preset: "detailed" },
  ],
};

/** Returns a curated starting layout for one view. */
export function sidebarRowLayoutPreset(
  view: SidebarRowLayoutView,
  preset: SidebarRowLayoutPresetId,
): SidebarRowLayout {
  switch (preset) {
    case "compact":
      return cloneSidebarRowLayout(COMPACT_SIDEBAR_ROW_LAYOUTS[view]);
    case "default":
      return resetSidebarRowLayout(view);
    case "detailed":
      return cloneSidebarRowLayout(DETAILED_SIDEBAR_ROW_LAYOUTS[view]);
  }
}

function canonicalSlotKey(item: SidebarRowSlotItem): string {
  if (item.kind === "spacer") return "spacer";
  switch (item.field) {
    case "title":
    case "environment":
    case "branch":
      return `${item.field}:${item.display}`;
    case "time-and-status":
      return `${item.field}:${item.display ?? "compact"}`;
    case "pull-request":
      return `${item.field}:${item.display ?? "icon-and-number"}`;
    default:
      return item.field;
  }
}

function sameSidebarRowLayout(a: SidebarRowLayout, b: SidebarRowLayout): boolean {
  if (a.rowHeight !== b.rowHeight) return false;
  for (const key of SIDEBAR_ROW_LINE_KEYS) {
    const lineA = a.lines[key];
    const lineB = b.lines[key];
    if (lineA.length !== lineB.length) return false;
    for (let index = 0; index < lineA.length; index += 1) {
      const itemA = lineA[index];
      const itemB = lineB[index];
      if (itemA === undefined || itemB === undefined) return false;
      if (canonicalSlotKey(itemA) !== canonicalSlotKey(itemB)) return false;
    }
  }
  return true;
}

/** `layout` with the bottom line's spacer straight after the computer. */
function withSpacerAfterComputer(layout: SidebarRowLayout): SidebarRowLayout {
  const [computer, ...carried] = layout.lines.bottom;
  if (computer === undefined) return layout;
  return {
    ...layout,
    lines: {
      ...layout.lines,
      bottom: [computer, { kind: "spacer" }, ...carried.filter((item) => item.kind !== "spacer")],
    },
  };
}

/**
 * Whether `layout` is the built-in row `preset`. Settings hold a full copy of
 * the row, and copies made while the bottom line's spacer stood after the
 * computer are still that preset.
 */
function isPresetRow(layout: SidebarRowLayout, preset: SidebarRowLayout): boolean {
  return (
    sameSidebarRowLayout(layout, preset) ||
    sameSidebarRowLayout(layout, withSpacerAfterComputer(preset))
  );
}

/** Identifies the built-in preset that matches `layout`, or undefined when customized. */
export function matchingSidebarRowLayoutPreset(
  layout: SidebarRowLayout,
  view: SidebarRowLayoutView,
): SidebarRowLayoutPresetId | undefined {
  for (const preset of SIDEBAR_ROW_LAYOUT_PRESET_IDS) {
    if (isPresetRow(layout, sidebarRowLayoutPreset(view, preset))) return preset;
  }
  return undefined;
}

/**
 * Copies a layout into another sidebar view, stripping fields that belong only
 * to the other view (such as Project icon/name when copying into Projects) and
 * collapsing any spacers left orphaned by removed fields.
 */
export function copySidebarRowLayout(
  source: SidebarRowLayout,
  targetView: SidebarRowLayoutView,
): SidebarRowLayout {
  const allowed = new Set<SidebarRowFieldId>(SIDEBAR_ROW_FIELDS_FOR_VIEW[targetView]);
  const copyLine = (line: ReadonlyArray<SidebarRowSlotItem>): ReadonlyArray<SidebarRowSlotItem> => {
    const filtered = line.filter((item) => item.kind === "spacer" || allowed.has(item.field));
    if (filtered.length === line.length) return filtered.map((item) => ({ ...item }));
    return collapseLineSpacers(filtered).map((item) => ({ ...item }));
  };
  return {
    lines: {
      top: copyLine(source.lines.top),
      middle: copyLine(source.lines.middle),
      bottom: copyLine(source.lines.bottom),
    },
    rowHeight: source.rowHeight,
  };
}

export function sidebarRowLayoutHasField(
  layout: SidebarRowLayout,
  field: SidebarRowFieldId,
): boolean {
  for (const key of SIDEBAR_ROW_LINE_KEYS) {
    if (layout.lines[key].some((item) => item.kind === "field" && item.field === field)) {
      return true;
    }
  }
  return false;
}

/**
 * The one line a snoozed, settled or archived thread takes, whatever the other
 * rows of its list draw: its Project's mark, its title, its linked work and its
 * time. A fact the list's rows leave out stays out. A row of the Project tree
 * leaves its Project to the heading over it; a thread at rest stands under a
 * heading of its own, so there it carries the mark as well. The time is the
 * labelled one, which folds onto the title's line with the state's mark.
 */
export function restingSidebarRowLayout(
  layout: SidebarRowLayout,
  view: SidebarRowLayoutView,
): SidebarRowLayout {
  const shows = (field: SidebarRowFieldId): boolean => sidebarRowLayoutHasField(layout, field);
  const top: SidebarRowSlotItem[] = [];
  if (view === "projects" || shows("project-icon") || shows("project-name")) {
    top.push(defaultSidebarRowSlotItem("project-icon"));
  }
  top.push(defaultSidebarRowSlotItem("title"), { kind: "spacer" });
  if (shows("pull-request")) top.push(defaultSidebarRowSlotItem("pull-request"));
  if (shows("linked-issues")) top.push(defaultSidebarRowSlotItem("linked-issues"));
  return {
    lines: {
      top,
      middle: shows("time-and-status")
        ? [{ kind: "field", field: "time-and-status", display: "with-label" }]
        : [],
      bottom: [],
    },
    rowHeight: "fit",
  };
}

/**
 * The two lines of a thread under its group's heading: the Project's mark, the
 * title and the state's mark over the computer, the linked work and the
 * provider. Like a thread at rest it shows only what the list's own rows show,
 * each fact in the form the person chose for it.
 */
export function groupedSidebarRowLayout(layout: SidebarRowLayout): SidebarRowLayout {
  const { top, middle, bottom } = layout.lines;
  const chosen = [...top, ...middle, ...bottom];
  const kept = (field: SidebarRowFieldId): ReadonlyArray<SidebarRowSlotItem> =>
    chosen.filter((item) => item.kind === "field" && item.field === field);
  const mark =
    kept("project-icon").length > 0 || kept("project-name").length > 0
      ? [defaultSidebarRowSlotItem("project-icon")]
      : [];
  return {
    lines: {
      top: [
        ...mark,
        defaultSidebarRowSlotItem("title"),
        { kind: "spacer" },
        ...(kept("time-and-status").length > 0
          ? [{ kind: "field", field: "time-and-status", display: "with-label" } as const]
          : []),
      ],
      middle: [
        ...kept("environment"),
        ...kept("branch"),
        { kind: "spacer" },
        ...kept("running-subagents"),
        ...kept("pull-request"),
        ...kept("linked-issues"),
        ...kept("provider"),
      ],
      bottom: [],
    },
    rowHeight: "fit",
  };
}

export function hiddenSidebarRowFields(
  layout: SidebarRowLayout,
  view: SidebarRowLayoutView,
): ReadonlyArray<SidebarRowFieldId> {
  return SIDEBAR_ROW_FIELDS_FOR_VIEW[view].filter(
    (field) => !sidebarRowLayoutHasField(layout, field),
  );
}

/**
 * Strips spacers that sit beside nothing or double up after fields are removed
 * or absent on a specific thread. A leading spacer before a visible field is
 * kept so right-aligned items stay pinned to the trailing edge.
 */
function collapseLineSpacers(
  items: ReadonlyArray<SidebarRowSlotItem>,
): ReadonlyArray<SidebarRowSlotItem> {
  const hasField = items.some((item) => item.kind === "field");
  if (!hasField) return [];
  const collapsed: SidebarRowSlotItem[] = [];
  for (const item of items) {
    if (item.kind === "spacer") {
      if (collapsed.at(-1)?.kind === "spacer") continue;
      collapsed.push(item);
      continue;
    }
    collapsed.push(item);
  }
  while (collapsed.at(-1)?.kind === "spacer") collapsed.pop();
  return collapsed;
}

/** The age and the provider's mark close a line; every other fact reads from its start. */
function closesLine(item: SidebarRowSlotItem): boolean {
  return item.kind === "field" && (item.field === "provider" || item.field === "time-and-status");
}

/**
 * Resolves the active thread's items for one line, dropping fields that have no
 * fact to display and collapsing orphaned spacers so absent facts leave no gap.
 * A spacer that leads only because everything before it is absent steps back to
 * the marks that close the line, so the facts after it start at the left edge;
 * one the layout itself starts with stays where the person put it.
 */
export function pruneRenderedLineItems(
  items: ReadonlyArray<SidebarRowSlotItem>,
  isPopulated: (field: SidebarRowFieldId) => boolean,
): ReadonlyArray<SidebarRowSlotItem> {
  const rendered = collapseLineSpacers(
    items.filter((item) => item.kind === "spacer" || isPopulated(item.field)),
  );
  const lead = rendered[0];
  if (lead?.kind !== "spacer" || items[0]?.kind === "spacer") return rendered;
  const rest = rendered.slice(1);
  const close = rest.findLastIndex((item) => !closesLine(item)) + 1;
  return collapseLineSpacers([...rest.slice(0, close), lead, ...rest.slice(close)]);
}

function deriveViewLayoutFromLegacy(
  view: SidebarRowLayoutView,
  visibility: SidebarRowPropertyVisibility,
  showThreadProviderIcons: boolean,
): SidebarRowLayout {
  const base = resetSidebarRowLayout(view);
  // Every store holds these flags, decoded to their defaults when the person
  // never touched them, so a flag that still says what it said by default is
  // no choice at all and the row is the current default's. Only a flag the
  // person turned off takes its fields away. Read as choices, the old
  // defaults (branch and pull request off in Activity) would have stripped
  // them from the default row of every install that never customised it.
  const defaults = DEFAULT_SIDEBAR_ROW_PROPERTIES[view];
  const turnedOff = (key: keyof SidebarRowPropertyVisibility): boolean =>
    !visibility[key] && defaults[key];
  const omit = new Set<SidebarRowFieldId>();
  if (turnedOff("lastUpdated")) omit.add("time-and-status");
  if (turnedOff("status")) omit.add("live-step");
  if (!showThreadProviderIcons) omit.add("provider");
  if (view === "activity" && turnedOff("project")) {
    omit.add("project-icon");
    omit.add("project-name");
  }
  if (turnedOff("branch")) omit.add("branch");
  if (turnedOff("pullRequest")) {
    omit.add("pull-request");
    omit.add("linked-issues");
  }

  let top = base.lines.top.filter((item) => item.kind === "spacer" || !omit.has(item.field));
  let middle = base.lines.middle.filter((item) => item.kind === "spacer" || !omit.has(item.field));
  let bottom = base.lines.bottom.filter((item) => item.kind === "spacer" || !omit.has(item.field));

  // Add fields that were enabled beyond the activity default.
  if (view === "activity") {
    const extras: SidebarRowSlotItem[] = [];
    const placed = (field: SidebarRowFieldId) => sidebarRowLayoutHasField(base, field);
    if (visibility.branch && !placed("branch")) extras.push(defaultSidebarRowSlotItem("branch"));
    if (visibility.pullRequest && !placed("pull-request")) {
      extras.push(defaultSidebarRowSlotItem("pull-request"));
    }
    if (visibility.pullRequest && !placed("linked-issues")) {
      extras.push(defaultSidebarRowSlotItem("linked-issues"));
    }
    // Beside the computer, before what the line carries.
    const computer = bottom.findIndex(
      (item) => item.kind === "field" && item.field === "environment",
    );
    bottom.splice(computer + 1, 0, ...extras);
  }

  top = [...collapseLineSpacers(top)];
  middle = [...collapseLineSpacers(middle)];
  bottom = [...collapseLineSpacers(bottom)];
  return {
    lines: { top, middle, bottom },
    rowHeight: base.rowHeight,
  };
}

/**
 * A saved row, or the preset that replaced it when it is a copy of an earlier
 * built-in one, with the provider's mark as the person left it.
 */
function currentSidebarRow(view: SidebarRowLayoutView, saved: SidebarRowLayout): SidebarRowLayout {
  const withProvider = toggleProviderInLayout(saved, true);
  const superseded = SUPERSEDED_SIDEBAR_ROWS[view].find(({ row }) =>
    isPresetRow(withProvider, row),
  );
  return superseded === undefined
    ? saved
    : toggleProviderInLayout(
        sidebarRowLayoutPreset(view, superseded.preset),
        sidebarRowLayoutHasField(saved, "provider"),
      );
}

/**
 * Resolves the effective row layouts from shell settings. When a host has not
 * saved `sidebarRowLayouts` yet, legacy `sidebarRowProperties` and
 * `showThreadProviderIcons` project losslessly onto the slot model.
 */
export function resolveSidebarRowLayouts(input: {
  readonly sidebarRowLayouts?: SidebarRowLayouts | undefined;
  readonly sidebarRowProperties: SidebarRowProperties;
  readonly showThreadProviderIcons: boolean;
}): SidebarRowLayouts {
  if (input.sidebarRowLayouts !== undefined) {
    const projects = currentSidebarRow("projects", input.sidebarRowLayouts.projects);
    const activity = currentSidebarRow("activity", input.sidebarRowLayouts.activity);
    return projects === input.sidebarRowLayouts.projects &&
      activity === input.sidebarRowLayouts.activity
      ? input.sidebarRowLayouts
      : { projects, activity };
  }
  return {
    projects: deriveViewLayoutFromLegacy(
      "projects",
      input.sidebarRowProperties.projects,
      input.showThreadProviderIcons,
    ),
    activity: deriveViewLayoutFromLegacy(
      "activity",
      input.sidebarRowProperties.activity,
      input.showThreadProviderIcons,
    ),
  };
}

/**
 * Projects coarse legacy row-property flags from a slot layout so older clients
 * reading the same host settings stay aligned.
 */
export function sidebarRowPropertiesFromLayout(
  layout: SidebarRowLayout,
  view: SidebarRowLayoutView,
): SidebarRowPropertyVisibility {
  return {
    project:
      view === "activity" &&
      (sidebarRowLayoutHasField(layout, "project-icon") ||
        sidebarRowLayoutHasField(layout, "project-name")),
    branch: sidebarRowLayoutHasField(layout, "branch"),
    pullRequest:
      sidebarRowLayoutHasField(layout, "pull-request") ||
      sidebarRowLayoutHasField(layout, "linked-issues"),
    lastUpdated: sidebarRowLayoutHasField(layout, "time-and-status"),
    status: true,
  };
}

export function sidebarRowPropertiesFromLayouts(layouts: SidebarRowLayouts): SidebarRowProperties {
  return {
    projects: sidebarRowPropertiesFromLayout(layouts.projects, "projects"),
    activity: sidebarRowPropertiesFromLayout(layouts.activity, "activity"),
  };
}

export type SidebarRowItemSource =
  | { readonly zone: SidebarRowLineKey; readonly index: number }
  | {
      readonly zone: "hidden";
      readonly field: SidebarRowFieldId;
      /** Preserves a display choice remembered or edited while the field sat in Hidden. */
      readonly item?: SidebarRowSlotItem;
    }
  | { readonly zone: "new-spacer" };

export type SidebarRowItemTarget =
  | { readonly zone: SidebarRowLineKey; readonly index: number }
  | { readonly zone: "hidden" };

/**
 * Moves a field or spacer between Top, Middle, Bottom, and Hidden, or inserts
 * a new spacer directly at a target line position.
 *
 * Refuses hiding `title` (a row always keeps its title) and respects each
 * line's item bound. Moving a spacer to Hidden removes it.
 */
export function moveSidebarRowItem(
  layout: SidebarRowLayout,
  source: SidebarRowItemSource,
  target: SidebarRowItemTarget,
): SidebarRowLayout {
  const nextLines: Record<SidebarRowLineKey, SidebarRowSlotItem[]> = {
    top: layout.lines.top.map((item) => ({ ...item })),
    middle: layout.lines.middle.map((item) => ({ ...item })),
    bottom: layout.lines.bottom.map((item) => ({ ...item })),
  };

  let moving: SidebarRowSlotItem | undefined;
  if (source.zone === "new-spacer") {
    if (target.zone === "hidden") return layout;
    moving = { kind: "spacer" };
  } else if (source.zone === "hidden") {
    if (target.zone === "hidden") return layout;
    if (sidebarRowLayoutHasField(layout, source.field)) return layout;
    moving =
      source.item !== undefined &&
      source.item.kind === "field" &&
      source.item.field === source.field
        ? { ...source.item }
        : defaultSidebarRowSlotItem(source.field);
  } else {
    const sourceLine = nextLines[source.zone];
    if (source.index < 0 || source.index >= sourceLine.length) return layout;
    const candidate = sourceLine[source.index];
    if (candidate === undefined) return layout;
    if (target.zone === "hidden" && candidate.kind === "field" && candidate.field === "title") {
      return layout;
    }
    moving = candidate;
    sourceLine.splice(source.index, 1);
  }

  if (target.zone === "hidden") {
    return { lines: nextLines, rowHeight: layout.rowHeight };
  }

  const targetLine = nextLines[target.zone];
  if (targetLine.length >= MAX_SIDEBAR_ROW_ITEMS_PER_LINE) return layout;

  let insertIndex = target.index;
  if (source.zone === target.zone && source.index < insertIndex) {
    insertIndex -= 1;
  }
  const boundedIndex = Math.max(0, Math.min(insertIndex, targetLine.length));
  targetLine.splice(boundedIndex, 0, moving);
  return { lines: nextLines, rowHeight: layout.rowHeight };
}

/** Shifts one placed item left or right by one slot within its line. */
export function shiftSidebarRowItemInLine(
  layout: SidebarRowLayout,
  line: SidebarRowLineKey,
  index: number,
  direction: "left" | "right",
): SidebarRowLayout {
  const current = layout.lines[line];
  const neighbor = direction === "left" ? index - 1 : index + 1;
  if (index < 0 || index >= current.length || neighbor < 0 || neighbor >= current.length) {
    return layout;
  }
  const nextLine = current.map((item) => ({ ...item }));
  const moving = nextLine[index];
  const swapped = nextLine[neighbor];
  if (moving === undefined || swapped === undefined) return layout;
  nextLine[index] = swapped;
  nextLine[neighbor] = moving;
  return {
    ...layout,
    lines: {
      ...layout.lines,
      [line]: nextLine,
    },
  };
}

export function addSidebarRowSpacer(
  layout: SidebarRowLayout,
  line: SidebarRowLineKey,
  index?: number,
): SidebarRowLayout {
  const current = layout.lines[line];
  if (current.length >= MAX_SIDEBAR_ROW_ITEMS_PER_LINE) return layout;
  const nextLine = current.map((item) => ({ ...item }));
  const bounded =
    index === undefined ? nextLine.length : Math.max(0, Math.min(index, nextLine.length));
  nextLine.splice(bounded, 0, { kind: "spacer" });
  return {
    ...layout,
    lines: {
      ...layout.lines,
      [line]: nextLine,
    },
  };
}

export function removeSidebarRowSpacer(
  layout: SidebarRowLayout,
  line: SidebarRowLineKey,
  index: number,
): SidebarRowLayout {
  const target = layout.lines[line][index];
  if (target === undefined || target.kind !== "spacer") return layout;
  return {
    ...layout,
    lines: {
      ...layout.lines,
      [line]: layout.lines[line].filter((_, candidateIndex) => candidateIndex !== index),
    },
  };
}

export function setSidebarRowTitleDisplay(
  layout: SidebarRowLayout,
  display: SidebarRowTitleDisplay,
): SidebarRowLayout {
  const mapLine = (line: ReadonlyArray<SidebarRowSlotItem>) =>
    line.map((item) =>
      item.kind === "field" && item.field === "title" ? { ...item, display } : item,
    );
  return {
    ...layout,
    lines: {
      top: mapLine(layout.lines.top),
      middle: mapLine(layout.lines.middle),
      bottom: mapLine(layout.lines.bottom),
    },
  };
}

export function setSidebarRowItemDisplay(
  layout: SidebarRowLayout,
  field: "environment" | "branch",
  display: SidebarRowItemDisplay,
): SidebarRowLayout {
  const mapLine = (line: ReadonlyArray<SidebarRowSlotItem>) =>
    line.map((item) =>
      item.kind === "field" && item.field === field ? { ...item, display } : item,
    );
  return {
    ...layout,
    lines: {
      top: mapLine(layout.lines.top),
      middle: mapLine(layout.lines.middle),
      bottom: mapLine(layout.lines.bottom),
    },
  };
}

export function setSidebarRowTimeDisplay(
  layout: SidebarRowLayout,
  display: SidebarRowTimeDisplay,
): SidebarRowLayout {
  const mapLine = (line: ReadonlyArray<SidebarRowSlotItem>) =>
    line.map((item) =>
      item.kind === "field" && item.field === "time-and-status" ? { ...item, display } : item,
    );
  return {
    ...layout,
    lines: {
      top: mapLine(layout.lines.top),
      middle: mapLine(layout.lines.middle),
      bottom: mapLine(layout.lines.bottom),
    },
  };
}

export function setSidebarRowPullRequestDisplay(
  layout: SidebarRowLayout,
  display: SidebarRowPullRequestDisplay,
): SidebarRowLayout {
  const mapLine = (line: ReadonlyArray<SidebarRowSlotItem>) =>
    line.map((item) =>
      item.kind === "field" && item.field === "pull-request" ? { ...item, display } : item,
    );
  return {
    ...layout,
    lines: {
      top: mapLine(layout.lines.top),
      middle: mapLine(layout.lines.middle),
      bottom: mapLine(layout.lines.bottom),
    },
  };
}

/** A hidden fact as it returns to the row: the display last chosen for it, or its first one. */
export function hiddenSidebarRowSlotItem(
  layout: SidebarRowLayout,
  field: SidebarRowFieldId,
): SidebarRowSlotItem {
  const kept = layout.hiddenDisplays;
  const item = defaultSidebarRowSlotItem(field);
  if (kept === undefined || item.kind !== "field") return item;
  switch (item.field) {
    case "environment":
    case "branch":
      return { ...item, display: kept[item.field] ?? item.display };
    case "time-and-status":
      return { ...item, display: kept["time-and-status"] ?? item.display };
    case "pull-request":
      return { ...item, display: kept["pull-request"] ?? item.display };
    default:
      return item;
  }
}

/** Chooses how a fact that is off the row is drawn when it comes back. */
export function setHiddenSidebarRowDisplays(
  layout: SidebarRowLayout,
  displays: SidebarRowHiddenDisplays,
): SidebarRowLayout {
  return { ...layout, hiddenDisplays: { ...layout.hiddenDisplays, ...displays } };
}

/**
 * `next` with the display of every fact that `previous` drew, or kept, and
 * `next` leaves off the row, so hiding a fact by hand or by a preset never
 * loses how the person chose to see it.
 */
export function keepHiddenSidebarRowDisplays(
  previous: SidebarRowLayout,
  next: SidebarRowLayout,
): SidebarRowLayout {
  const known: {
    -readonly [Field in keyof SidebarRowHiddenDisplays]: SidebarRowHiddenDisplays[Field];
  } = { ...previous.hiddenDisplays };
  for (const line of SIDEBAR_ROW_LINE_KEYS) {
    for (const item of previous.lines[line]) {
      if (item.kind !== "field") continue;
      if (item.field === "environment" || item.field === "branch") {
        known[item.field] = item.display;
      } else if (item.field === "time-and-status" && item.display !== undefined) {
        known["time-and-status"] = item.display;
      } else if (item.field === "pull-request" && item.display !== undefined) {
        known["pull-request"] = item.display;
      }
    }
  }
  const hiddenDisplays = { ...known, ...next.hiddenDisplays };
  for (const field of ["environment", "branch", "time-and-status", "pull-request"] as const) {
    if (sidebarRowLayoutHasField(next, field)) delete hiddenDisplays[field];
  }
  const { hiddenDisplays: _replaced, ...row } = next;
  return Object.keys(hiddenDisplays).length === 0 ? row : { ...row, hiddenDisplays };
}

export function setSidebarRowHeightMode(
  layout: SidebarRowLayout,
  rowHeight: SidebarRowHeightMode,
): SidebarRowLayout {
  return { ...layout, rowHeight };
}

function toggleProviderInLayout(layout: SidebarRowLayout, visible: boolean): SidebarRowLayout {
  const hasProvider = sidebarRowLayoutHasField(layout, "provider");
  if (visible === hasProvider) return layout;
  if (!visible) {
    const strip = (line: ReadonlyArray<SidebarRowSlotItem>): ReadonlyArray<SidebarRowSlotItem> => {
      const next = line.filter((item) => item.kind === "spacer" || item.field !== "provider");
      return next.length === line.length ? next : collapseLineSpacers(next);
    };
    return {
      ...layout,
      lines: {
        top: strip(layout.lines.top),
        middle: strip(layout.lines.middle),
        bottom: strip(layout.lines.bottom),
      },
    };
  }
  // The provider's mark ends the row's last quiet line: the bottom one when a
  // layout uses it (the default does), else the middle one.
  const lineKey: SidebarRowLineKey = layout.lines.bottom.length > 0 ? "bottom" : "middle";
  const line = layout.lines[lineKey];
  if (line.length >= MAX_SIDEBAR_ROW_ITEMS_PER_LINE) return layout;
  const needsSpacer =
    line.length > 0 &&
    !line.some((item) => item.kind === "spacer") &&
    line.length + 2 <= MAX_SIDEBAR_ROW_ITEMS_PER_LINE;
  return {
    ...layout,
    lines: {
      ...layout.lines,
      [lineKey]: [
        ...line.map((item) => ({ ...item })),
        ...(needsSpacer ? ([{ kind: "spacer" }] as const) : []),
        { kind: "field", field: "provider" },
      ],
    },
  };
}

/** The provider switch is independent of the arrangement of the other fields. */
export function isDefaultActivityRow(layout: SidebarRowLayout): boolean {
  return isPresetRow(toggleProviderInLayout(layout, true), DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
}

/**
 * Aligns both sidebar row layouts with the top-level "Provider icons in thread
 * list" switch so the switch and the slot customizer never disagree.
 */
export function setSidebarRowProviderVisibility(
  layouts: SidebarRowLayouts,
  visible: boolean,
): SidebarRowLayouts {
  return {
    projects: toggleProviderInLayout(layouts.projects, visible),
    activity: toggleProviderInLayout(layouts.activity, visible),
  };
}
