import { readThreadPreference } from "../threads/threadPreferenceMigration";
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectType } from "@octant/contracts/projects";
import type { MobileThreadViews } from "@octant/contracts/shell";
import {
  DEFAULT_PROJECT_VIEW_FILTERS,
  filterProjectViewThreads,
  filterProjectsForView as filterProjectsByViewFilters,
  normalizeProjectViewFilters,
  projectViewActivityRange,
  projectViewActivityRangeError,
  type ProjectViewActivityPeriod,
  type ProjectViewActivityRange,
  type ProjectViewEnvironment,
  type ProjectViewFilters,
  type ProjectViewGrouping,
  type ProjectViewLifecycle,
  type ProjectViewProjectLike,
  type ProjectViewSort,
  type ProjectViewThreadLike,
} from "@octant/domain";

export {
  DEFAULT_PROJECT_VIEW_FILTERS,
  filterProjectViewThreads,
  normalizeProjectViewFilters,
  projectViewActivityRange,
  projectViewActivityRangeError,
};
export type {
  ProjectViewActivityPeriod,
  ProjectViewActivityRange,
  ProjectViewEnvironment,
  ProjectViewFilters,
  ProjectViewGrouping,
  ProjectViewLifecycle,
  ProjectViewProjectLike,
  ProjectViewSort,
  ProjectViewThreadLike,
};

export const CHECKOUT_PROJECT_VIEWS_STORAGE_KEY = "octant.thread.checkout.project-views.v1";
export const FOLDER_PROJECT_VIEWS_STORAGE_KEY = "octant.thread.folder.project-views.v1";
export const ALL_PROJECT_VIEWS_STORAGE_KEY = "octant.all.project-views.v1";
export const ALL_CODE_PROJECTS_VIEW_ID = "all";
export const ALL_CODE_PROJECTS_VIEW_NAME = "All Projects";

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

// "folder-git" is retired: a folder draws no Git glyph, so it would be a second
// name for the "folder" drawing. A view saved with it reads as an unknown
// icon, which falls back to "folder".
export const CODE_PROJECT_VIEW_ICONS = [
  "folder",
  "code",
  "terminal",
  "box",
  "layers",
  "rocket",
  "star",
  "flag",
  "bug",
  "briefcase",
  "sparkles",
] as const;
export type CodeProjectViewIcon = (typeof CODE_PROJECT_VIEW_ICONS)[number];
export const DEFAULT_CODE_PROJECT_VIEW_ICON: CodeProjectViewIcon = "folder";

export const CODE_PROJECT_VIEW_COLORS = [
  "neutral",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type CodeProjectViewColor = (typeof CODE_PROJECT_VIEW_COLORS)[number];
export const DEFAULT_CODE_PROJECT_VIEW_COLOR: CodeProjectViewColor = "neutral";

export const CHECKOUT_PROJECT_VIEW_PREFERENCES_STORAGE_KEY =
  "octant.thread.checkout.project-view-preferences.v1";
export const FOLDER_PROJECT_VIEW_PREFERENCES_STORAGE_KEY =
  "octant.thread.folder.project-view-preferences.v1";
export const ALL_PROJECT_VIEW_PREFERENCES_STORAGE_KEY = "octant.all.project-view-preferences.v1";

export interface CodeProjectView {
  readonly id: string;
  readonly name: string;
  readonly projectIds: ReadonlyArray<string>;
  readonly icon: CodeProjectViewIcon;
  readonly color: CodeProjectViewColor;
  /** Supplied by the host, independently of its explicit Project selection. */
  readonly sharedMode?: ProjectType | "all";
  /** Omitted on legacy views; readers apply DEFAULT_PROJECT_VIEW_FILTERS. */
  readonly filters?: ProjectViewFilters;
}

export interface CodeProjectViewInput {
  readonly id: string;
  readonly name: string;
  readonly projectIds: ReadonlyArray<string>;
  readonly icon?: CodeProjectViewIcon;
  readonly color?: CodeProjectViewColor;
  readonly filters?: ProjectViewFilters;
}

export interface CodeProjectViewState {
  readonly activeViewId: string;
  readonly views: ReadonlyArray<CodeProjectView>;
}

export interface CodeProjectViewCandidate {
  readonly id: string;
  readonly name: string;
}

export interface ProjectViewPreferences {
  readonly filters: ProjectViewFilters;
}

export type ProjectViewMode = FolderBoundRoute | "all";

export interface SharedProjectViews {
  readonly views: MobileThreadViews | undefined;
  readonly save: (views: MobileThreadViews) => Promise<boolean>;
}

export const SHARED_VIEW_PREFIX = "shared:";

// Use the host's name comparison. Suffixes belong to this list, never to a
// shared filter on a paired device.
function projectViewNames() {
  const used = new Map([[ALL_CODE_PROJECTS_VIEW_NAME.toLowerCase(), 1]]);
  return (name: string, shared = false) => {
    const key = name.normalize().toLowerCase();
    const base = shared && used.has(key) ? name + " · Shared" : name;
    const stem = base.normalize().toLowerCase();
    let count = (used.get(stem) ?? 0) + 1;
    if (count > 1) {
      while (used.has(`${stem} (${count})`)) count++;
      used.set(`${stem} (${count})`, 1);
    }
    used.set(stem, count);
    return count === 1 ? base : `${base} (${count})`;
  };
}

function combineSharedPresentation(
  preferred: CodeProjectView,
  other: CodeProjectView,
): CodeProjectView {
  const filters =
    preferred.filters && other.filters
      ? combineProjectViewFilters(preferred.filters, other.filters)
      : (preferred.filters ?? other.filters);
  return {
    ...preferred,
    icon: preferred.icon === DEFAULT_CODE_PROJECT_VIEW_ICON ? other.icon : preferred.icon,
    color: preferred.color === DEFAULT_CODE_PROJECT_VIEW_COLOR ? other.color : preferred.color,
    ...(filters ? { filters } : {}),
  };
}

function combineProjectViews(
  code: CodeProjectViewState,
  work: CodeProjectViewState,
): CodeProjectViewState {
  const views = new Map<string, CodeProjectView>();
  const ids = new Set([...code.views, ...work.views].map((view) => view.id));
  const nameFor = projectViewNames();
  const selected = new Set<string>();
  for (const source of [code, work]) {
    for (const view of source.views) {
      let id = view.id;
      const active = source.activeViewId === id;
      const existing = views.get(id);
      if (id.startsWith(SHARED_VIEW_PREFIX)) {
        // One host filter can have a local presentation in both stores.
        if (!existing) views.set(id, view);
        else if (active && !selected.has(id)) {
          views.set(id, combineSharedPresentation(view, existing));
        } else views.set(id, combineSharedPresentation(existing, view));
      } else {
        if (existing) {
          do {
            id = `${THREAD_ROUTE.folder}:${id}`;
          } while (ids.has(id));
          ids.add(id);
        }
        views.set(id, { ...view, id, name: nameFor(view.name) });
      }
      if (active) selected.add(id);
    }
  }
  // Neither old selection wins when both lists had a different view open.
  const [only] = selected;
  return {
    activeViewId: selected.size === 1 && only ? only : ALL_CODE_PROJECTS_VIEW_ID,
    views: [...views.values()],
  };
}

// Only the computer supplies the names and membership of its shared views.
// A local copy holds the selection, swatch, icon and extra sidebar filters.
export function withSharedProjectViews(
  local: CodeProjectViewState,
  shared: MobileThreadViews | undefined,
  mode: ProjectViewMode,
  projects: ReadonlyArray<{ readonly id: string }>,
): CodeProjectViewState {
  const views: CodeProjectView[] = [];
  const presentations = new Map<string, CodeProjectView>();
  const nameFor = mode === "all" ? projectViewNames() : undefined;
  for (const view of local.views) {
    if (view.id.startsWith(SHARED_VIEW_PREFIX)) presentations.set(view.id, view);
    else views.push(nameFor ? { ...view, name: nameFor(view.name) } : view);
  }
  // Match membership against this list, but retain the host's complete
  // selection for editing, including Projects this window cannot list.
  let projectIds: ReadonlySet<string> | undefined;
  for (const filter of shared?.filters ?? []) {
    if (!filter.id || !filter.projectIds.length || filter.mode === "coordinators") continue;
    if (mode === "all" || filter.mode === "all") {
      const available = (projectIds ??= new Set(projects.map((project) => project.id)));
      if (!filter.projectIds.some((id) => available.has(id))) continue;
    } else if ((filter.mode === THREAD_ROUTE.checkout) !== (mode === THREAD_ROUTE.checkout))
      continue;
    const id = SHARED_VIEW_PREFIX + filter.id;
    views.push({
      icon: DEFAULT_CODE_PROJECT_VIEW_ICON,
      color: DEFAULT_CODE_PROJECT_VIEW_COLOR,
      ...presentations.get(id),
      id,
      name: nameFor
        ? nameFor(filter.name, true)
        : filter.name.toLowerCase() === ALL_CODE_PROJECTS_VIEW_NAME.toLowerCase()
          ? filter.name + " · Shared"
          : filter.name,
      projectIds: filter.projectIds,
      ...(mode === "all" ? { sharedMode: filter.mode } : {}),
    });
  }
  return {
    activeViewId: views.some((v) => v.id === local.activeViewId)
      ? local.activeViewId
      : ALL_CODE_PROJECTS_VIEW_ID,
    views,
  };
}

function projectViewStorageKey(mode: ProjectViewMode): string {
  if (mode === "all") return ALL_PROJECT_VIEWS_STORAGE_KEY;
  return mode === THREAD_ROUTE.checkout
    ? CHECKOUT_PROJECT_VIEWS_STORAGE_KEY
    : FOLDER_PROJECT_VIEWS_STORAGE_KEY;
}

function projectViewPreferencesStorageKey(mode: ProjectViewMode): string {
  if (mode === "all") return ALL_PROJECT_VIEW_PREFERENCES_STORAGE_KEY;
  return mode === THREAD_ROUTE.checkout
    ? CHECKOUT_PROJECT_VIEW_PREFERENCES_STORAGE_KEY
    : FOLDER_PROJECT_VIEW_PREFERENCES_STORAGE_KEY;
}

function readStoredValue(storage: Pick<Storage, "getItem">, key: string): unknown {
  try {
    const raw = readThreadPreference(storage, key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function defaultCodeProjectViewState(): CodeProjectViewState {
  return { activeViewId: ALL_CODE_PROJECTS_VIEW_ID, views: [] };
}

export function readCodeProjectViewState(
  storage: Pick<Storage, "getItem"> | undefined = defaultStorage(),
): CodeProjectViewState {
  return readProjectViewState(THREAD_ROUTE.checkout, storage);
}

export function readProjectViewState(
  mode: ProjectViewMode,
  storage: Pick<Storage, "getItem"> | undefined = defaultStorage(),
): CodeProjectViewState {
  if (storage === undefined) return defaultCodeProjectViewState();
  const saved = readStoredValue(storage, projectViewStorageKey(mode));
  // Reads are side-effect free. Even a deliberately empty list wins once saved.
  if (
    mode !== "all" ||
    (saved && typeof saved === "object" && "views" in saved && Array.isArray(saved.views))
  ) {
    return normalizeCodeProjectViewState(saved);
  }
  return combineProjectViews(
    readProjectViewState(THREAD_ROUTE.checkout, storage),
    readProjectViewState(THREAD_ROUTE.folder, storage),
  );
}

export function writeCodeProjectViewState(
  state: CodeProjectViewState,
  storage: Pick<Storage, "setItem"> | undefined = defaultStorage(),
): void {
  writeProjectViewState(THREAD_ROUTE.checkout, state, storage);
}

export function writeProjectViewState(
  mode: ProjectViewMode,
  state: CodeProjectViewState,
  storage: Pick<Storage, "setItem"> | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  try {
    storage.setItem(
      projectViewStorageKey(mode),
      JSON.stringify(
        normalizeCodeProjectViewState({
          ...state,
          views: state.views.map((view) =>
            view.id.startsWith(SHARED_VIEW_PREFIX)
              ? { ...view, name: "Shared", projectIds: [], sharedMode: undefined }
              : view,
          ),
        }),
      ),
    );
  } catch {
    // Presentation persistence is best-effort; the current session still switches.
  }
}

export function defaultProjectViewPreferences(): ProjectViewPreferences {
  return { filters: DEFAULT_PROJECT_VIEW_FILTERS };
}

function combineProjectViewFilters(
  preferred: ProjectViewFilters,
  other: ProjectViewFilters,
): ProjectViewFilters {
  // Carry across non-default choices from either list. A multi-selection
  // keeps both sets, while a single sort or grouping needs one winner.
  const defaults = DEFAULT_PROJECT_VIEW_FILTERS;
  const activitySource =
    preferred.activity === defaults.activity &&
    (other.activity !== defaults.activity || !preferred.activityRange)
      ? other
      : preferred;
  return normalizeProjectViewFilters({
    lifecycle: preferred.lifecycle === defaults.lifecycle ? other.lifecycle : preferred.lifecycle,
    environmentIds: [...preferred.environmentIds, ...other.environmentIds],
    statuses: [...(preferred.statuses ?? []), ...(other.statuses ?? [])],
    showEmptyProjects: preferred.showEmptyProjects && other.showEmptyProjects,
    grouping: preferred.grouping === defaults.grouping ? other.grouping : preferred.grouping,
    sorting: preferred.sorting === defaults.sorting ? other.sorting : preferred.sorting,
    activity: activitySource.activity,
    activityRange: activitySource.activityRange,
  });
}

export function readProjectViewPreferences(
  mode: ProjectViewMode,
  storage: Pick<Storage, "getItem"> | undefined = defaultStorage(),
): ProjectViewPreferences {
  if (storage === undefined) return defaultProjectViewPreferences();
  const saved = readStoredValue(storage, projectViewPreferencesStorageKey(mode));
  if (saved && typeof saved === "object" && "filters" in saved) {
    return { filters: normalizeProjectViewFilters(saved.filters) };
  }
  if (mode !== "all") return defaultProjectViewPreferences();
  return {
    filters: combineProjectViewFilters(
      readProjectViewPreferences(THREAD_ROUTE.checkout, storage).filters,
      readProjectViewPreferences(THREAD_ROUTE.folder, storage).filters,
    ),
  };
}

export function writeProjectViewPreferences(
  mode: ProjectViewMode,
  preferences: ProjectViewPreferences,
  storage: Pick<Storage, "setItem"> | undefined = defaultStorage(),
): void {
  if (storage === undefined) return;
  try {
    storage.setItem(
      projectViewPreferencesStorageKey(mode),
      JSON.stringify({ filters: normalizeProjectViewFilters(preferences.filters) }),
    );
  } catch {
    // Presentation persistence is best-effort; the current session still filters.
  }
}

export function projectViewFiltersFor(
  state: CodeProjectViewState,
  viewId: string,
  allProjects: ProjectViewPreferences = defaultProjectViewPreferences(),
): ProjectViewFilters {
  if (viewId === ALL_CODE_PROJECTS_VIEW_ID) return normalizeProjectViewFilters(allProjects.filters);
  return normalizeProjectViewFilters(state.views.find((view) => view.id === viewId)?.filters);
}

export function updateCodeProjectViewFilters(
  state: CodeProjectViewState,
  viewId: string,
  filters: ProjectViewFilters,
): CodeProjectViewState {
  if (viewId === ALL_CODE_PROJECTS_VIEW_ID) return normalizeCodeProjectViewState(state);
  return normalizeCodeProjectViewState({
    ...state,
    views: state.views.map((view) =>
      view.id === viewId ? { ...view, filters: normalizeProjectViewFilters(filters) } : view,
    ),
  });
}

export function createCodeProjectView(
  state: CodeProjectViewState,
  input: CodeProjectViewInput,
): CodeProjectViewState {
  const view = normalizeView(input);
  if (view === undefined) return normalizeCodeProjectViewState(state);
  const views = [...state.views.filter((candidate) => candidate.id !== view.id), view];
  return normalizeCodeProjectViewState({ activeViewId: view.id, views });
}

export function updateCodeProjectView(
  state: CodeProjectViewState,
  input: CodeProjectViewInput,
): CodeProjectViewState {
  const view = normalizeView(input);
  if (view === undefined) return normalizeCodeProjectViewState(state);
  const views = state.views.map((candidate) =>
    candidate.id === view.id && view.filters === undefined && candidate.filters !== undefined
      ? { ...view, filters: candidate.filters }
      : candidate.id === view.id
        ? view
        : candidate,
  );
  if (!views.some((candidate) => candidate.id === view.id)) {
    return createCodeProjectView(state, view);
  }
  return normalizeCodeProjectViewState({
    activeViewId: view.id,
    views,
  });
}

export function deleteCodeProjectView(
  state: CodeProjectViewState,
  viewId: string,
): CodeProjectViewState {
  return normalizeCodeProjectViewState({
    activeViewId: state.activeViewId === viewId ? ALL_CODE_PROJECTS_VIEW_ID : state.activeViewId,
    views: state.views.filter((view) => view.id !== viewId),
  });
}

export function selectCodeProjectView(
  state: CodeProjectViewState,
  viewId: string,
): CodeProjectViewState {
  return normalizeCodeProjectViewState({
    ...state,
    activeViewId: viewId,
  });
}

export function visibleCodeProjects<T extends { readonly id: string; readonly type?: string }>(
  projects: ReadonlyArray<T>,
  state: CodeProjectViewState,
): ReadonlyArray<T> {
  const normalized = normalizeCodeProjectViewState(state);
  if (normalized.activeViewId === ALL_CODE_PROJECTS_VIEW_ID) return projects;
  const active = normalized.views.find((view) => view.id === normalized.activeViewId);
  if (active === undefined) return projects;
  const allowed = new Set(active.projectIds);
  const mode = active.sharedMode;
  return projects.filter(
    (project) =>
      allowed.has(String(project.id)) &&
      (mode === undefined || mode === "all" || project.type === undefined || project.type === mode),
  );
}

/**
 * Applies the saved Project View membership and its normalized filters to the
 * server-authored Project summaries. Projects without an explicit environment
 * projection are local by definition; no remote host is inferred.
 */
export function filterProjectsForView<T extends ProjectViewProjectLike>(
  projects: ReadonlyArray<T>,
  state: CodeProjectViewState,
  preferences: ProjectViewPreferences = defaultProjectViewPreferences(),
  environmentByProjectId: ReadonlyMap<string, ProjectViewEnvironment> = new Map(),
): ReadonlyArray<T> {
  return filterProjectsByViewFilters(
    visibleCodeProjects(projects, state),
    projectViewFiltersFor(state, state.activeViewId, preferences),
    environmentByProjectId,
  );
}

/**
 * The menu lists Local plus named connected hosts the window actually reported.
 * A host that is not in that catalog is a dead choice, not an environment.
 */
export function projectViewEnvironmentOptionsFromHosts(
  hosts: ReadonlyArray<{ readonly hostId: string; readonly displayName: string }>,
): ReadonlyArray<ProjectViewEnvironment> {
  const local = { id: "local", name: "Local" };
  const seen = new Set<string>([local.id]);
  const remotes: ProjectViewEnvironment[] = [];
  for (const host of hosts) {
    const id = String(host.hostId).trim();
    if (id === "" || seen.has(id)) continue;
    const name = host.displayName.trim();
    if (name === "") continue;
    seen.add(id);
    remotes.push({ id, name });
  }
  return [local, ...remotes];
}

export function createCodeProjectViewId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `view-${globalThis.crypto.randomUUID()}`;
  }
  return `view-${Date.now().toString(36)}`;
}

function normalizeCodeProjectViewState(value: unknown): CodeProjectViewState {
  if (value === null || typeof value !== "object") return defaultCodeProjectViewState();
  const record = value as {
    readonly activeViewId?: unknown;
    readonly views?: unknown;
  };
  const views = Array.isArray(record.views)
    ? record.views.flatMap((view) => {
        const normalized = normalizeView(view);
        return normalized === undefined ? [] : [normalized];
      })
    : [];
  const seen = new Set<string>();
  const uniqueViews = views.filter((view) => {
    if (seen.has(view.id)) return false;
    seen.add(view.id);
    return true;
  });
  const requested =
    typeof record.activeViewId === "string" && record.activeViewId.trim() !== ""
      ? record.activeViewId
      : ALL_CODE_PROJECTS_VIEW_ID;
  const activeViewId =
    requested === ALL_CODE_PROJECTS_VIEW_ID || uniqueViews.some((view) => view.id === requested)
      ? requested
      : ALL_CODE_PROJECTS_VIEW_ID;
  return { activeViewId, views: uniqueViews };
}

function normalizeView(value: unknown): CodeProjectView | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const record = value as {
    readonly id?: unknown;
    readonly name?: unknown;
    readonly projectIds?: unknown;
    readonly sharedMode?: unknown;
    readonly icon?: unknown;
    readonly color?: unknown;
    readonly filters?: unknown;
    readonly filter?: unknown;
    readonly lifecycle?: unknown;
    readonly environmentIds?: unknown;
    readonly showEmptyProjects?: unknown;
    readonly grouping?: unknown;
    readonly sorting?: unknown;
    readonly activity?: unknown;
    readonly activityRange?: unknown;
  };
  if (
    typeof record.id !== "string" ||
    record.id.trim() === "" ||
    record.id === ALL_CODE_PROJECTS_VIEW_ID
  ) {
    return undefined;
  }
  if (typeof record.name !== "string") return undefined;
  const name = record.name.trim();
  if (name === "" || name.toLowerCase() === ALL_CODE_PROJECTS_VIEW_NAME.toLowerCase()) {
    return undefined;
  }
  if (!Array.isArray(record.projectIds)) return undefined;
  const projectIds = [
    ...new Set(
      record.projectIds.filter(
        (projectId): projectId is string =>
          typeof projectId === "string" && projectId.trim() !== "",
      ),
    ),
  ];
  const icon = CODE_PROJECT_VIEW_ICONS.find((candidate) => candidate === record.icon);
  const color = CODE_PROJECT_VIEW_COLORS.find((candidate) => candidate === record.color);
  const legacyFilters =
    record.filters ??
    record.filter ??
    (record.lifecycle === undefined &&
    record.environmentIds === undefined &&
    record.showEmptyProjects === undefined &&
    record.grouping === undefined &&
    record.sorting === undefined &&
    record.activity === undefined &&
    record.activityRange === undefined
      ? undefined
      : {
          lifecycle: record.lifecycle,
          environmentIds: record.environmentIds,
          showEmptyProjects: record.showEmptyProjects,
          grouping: record.grouping,
          sorting: record.sorting,
          activity: record.activity,
          activityRange: record.activityRange,
        });
  const filters = normalizeProjectViewFilters(legacyFilters);
  const mode = record.sharedMode;
  return {
    id: record.id,
    name,
    projectIds,
    icon: icon ?? DEFAULT_CODE_PROJECT_VIEW_ICON,
    color: color ?? DEFAULT_CODE_PROJECT_VIEW_COLOR,
    ...(record.id.startsWith(SHARED_VIEW_PREFIX) &&
    (mode === "all" ||
      mode === THREAD_ROUTE.checkout ||
      mode === THREAD_ROUTE.folder ||
      mode === THREAD_ROUTE.text)
      ? { sharedMode: mode }
      : {}),
    ...(legacyFilters === undefined ? {} : { filters }),
  };
}
