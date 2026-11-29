import {
  loadSavedPullRequestViewsText,
  saveSavedPullRequestViewsText,
} from "./savedPullRequestViewsFile";

export type PullRequestGroupBy = "status" | "repository";
export type PullRequestStateFilter = "any" | "open" | "draft" | "needs-you" | "ready" | "done";
export type PullRequestReviewFilter =
  | "any"
  | "needs-my-review"
  | "pending"
  | "changes-requested"
  | "approved";
export type PullRequestSort = "updated" | "stalest" | "newest" | "oldest" | "repository";
export type PullRequestProjectFilter =
  | "all"
  | { readonly hostId: string; readonly projectId: string };

/** Complete filter, search, grouping, sort, and scope state of the PRs list. */
export interface PullRequestViewFilter {
  readonly query: string;
  readonly groupBy: PullRequestGroupBy;
  readonly stateFilter: PullRequestStateFilter;
  readonly reviewFilter: PullRequestReviewFilter;
  readonly sort: PullRequestSort;
  readonly hostId: "all" | string;
  readonly project: PullRequestProjectFilter;
}

/** One phone-local saved filter view for the Pull requests place. */
export interface SavedPullRequestView extends PullRequestViewFilter {
  readonly id: string;
  readonly name: string;
}

export const DEFAULT_PULL_REQUEST_VIEW_FILTER: PullRequestViewFilter = {
  query: "",
  groupBy: "status",
  stateFilter: "any",
  reviewFilter: "any",
  sort: "updated",
  hostId: "all",
  project: "all",
};

const VERSION = 1;
const MAX_SAVED_VIEWS = 30;
const MAX_VIEW_NAME_LENGTH = 60;
const MAX_QUERY_LENGTH = 200;

const GROUP_BY: ReadonlySet<unknown> = new Set(["status", "repository"]);
const STATE_FILTER: ReadonlySet<unknown> = new Set([
  "any",
  "open",
  "draft",
  "needs-you",
  "ready",
  "done",
]);
const REVIEW_FILTER: ReadonlySet<unknown> = new Set([
  "any",
  "needs-my-review",
  "pending",
  "changes-requested",
  "approved",
]);
const SORT_FILTER: ReadonlySet<unknown> = new Set([
  "updated",
  "stalest",
  "newest",
  "oldest",
  "repository",
]);

export interface SavedPullRequestViewsStorage {
  readonly load: () => string | null;
  readonly save: (text: string) => void;
}

const defaultStorage: SavedPullRequestViewsStorage = {
  load: loadSavedPullRequestViewsText,
  save: saveSavedPullRequestViewsText,
};

function sanitizeProject(value: unknown): PullRequestProjectFilter {
  if (value === "all") return "all";
  if (typeof value !== "object" || value === null) return "all";
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.hostId === "string" &&
    candidate.hostId.length > 0 &&
    typeof candidate.projectId === "string" &&
    candidate.projectId.length > 0
  ) {
    return { hostId: candidate.hostId, projectId: candidate.projectId };
  }
  return "all";
}

function decodeSavedView(value: unknown): SavedPullRequestView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || raw.id.trim().length === 0) return undefined;
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) return undefined;
  return {
    id: raw.id.trim().slice(0, 80),
    name: raw.name.trim().slice(0, MAX_VIEW_NAME_LENGTH),
    query: typeof raw.query === "string" ? raw.query.slice(0, MAX_QUERY_LENGTH) : "",
    groupBy: GROUP_BY.has(raw.groupBy) ? (raw.groupBy as PullRequestGroupBy) : "status",
    stateFilter: STATE_FILTER.has(raw.stateFilter)
      ? (raw.stateFilter as PullRequestStateFilter)
      : "any",
    reviewFilter: REVIEW_FILTER.has(raw.reviewFilter)
      ? (raw.reviewFilter as PullRequestReviewFilter)
      : "any",
    sort: SORT_FILTER.has(raw.sort) ? (raw.sort as PullRequestSort) : "updated",
    hostId: typeof raw.hostId === "string" && raw.hostId.length > 0 ? raw.hostId : "all",
    project: sanitizeProject(raw.project),
  };
}

export function loadSavedPullRequestViews(
  storage: SavedPullRequestViewsStorage = defaultStorage,
): ReadonlyArray<SavedPullRequestView> {
  const raw = storage.load();
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return [];
    const record = parsed as Record<string, unknown>;
    if (record.version !== VERSION || !Array.isArray(record.views)) return [];
    const seen = new Set<string>();
    const views: SavedPullRequestView[] = [];
    for (const entry of record.views) {
      const decoded = decodeSavedView(entry);
      if (decoded === undefined || seen.has(decoded.id)) continue;
      seen.add(decoded.id);
      views.push(decoded);
      if (views.length >= MAX_SAVED_VIEWS) break;
    }
    return views;
  } catch {
    return [];
  }
}

export function persistSavedPullRequestViews(
  views: ReadonlyArray<SavedPullRequestView>,
  storage: SavedPullRequestViewsStorage = defaultStorage,
): void {
  storage.save(JSON.stringify({ version: VERSION, views: views.slice(0, MAX_SAVED_VIEWS) }));
}

export function createSavedPullRequestView(
  views: ReadonlyArray<SavedPullRequestView>,
  input: { readonly id: string; readonly name: string; readonly filter: PullRequestViewFilter },
): ReadonlyArray<SavedPullRequestView> {
  const name = input.name.trim().slice(0, MAX_VIEW_NAME_LENGTH);
  if (name.length === 0) return views;
  const next: SavedPullRequestView = {
    id: input.id,
    name,
    query: input.filter.query.slice(0, MAX_QUERY_LENGTH),
    groupBy: input.filter.groupBy,
    stateFilter: input.filter.stateFilter,
    reviewFilter: input.filter.reviewFilter,
    sort: input.filter.sort,
    hostId: input.filter.hostId,
    project: input.filter.project,
  };
  return [next, ...views.filter((entry) => entry.id !== input.id)].slice(0, MAX_SAVED_VIEWS);
}

export function updateSavedPullRequestView(
  views: ReadonlyArray<SavedPullRequestView>,
  id: string,
  patch: { readonly name?: string; readonly filter?: PullRequestViewFilter },
): ReadonlyArray<SavedPullRequestView> {
  return views.map((entry) => {
    if (entry.id !== id) return entry;
    const nextName =
      patch.name === undefined ? entry.name : patch.name.trim().slice(0, MAX_VIEW_NAME_LENGTH);
    const nextFilter = patch.filter ?? entry;
    return {
      id: entry.id,
      name: nextName.length === 0 ? entry.name : nextName,
      query: nextFilter.query.slice(0, MAX_QUERY_LENGTH),
      groupBy: nextFilter.groupBy,
      stateFilter: nextFilter.stateFilter,
      reviewFilter: nextFilter.reviewFilter,
      sort: nextFilter.sort,
      hostId: nextFilter.hostId,
      project: nextFilter.project,
    };
  });
}

export function deleteSavedPullRequestView(
  views: ReadonlyArray<SavedPullRequestView>,
  id: string,
): ReadonlyArray<SavedPullRequestView> {
  return views.filter((entry) => entry.id !== id);
}

export function extractPullRequestViewFilter(view: SavedPullRequestView): PullRequestViewFilter {
  return {
    query: view.query,
    groupBy: view.groupBy,
    stateFilter: view.stateFilter,
    reviewFilter: view.reviewFilter,
    sort: view.sort,
    hostId: view.hostId,
    project: view.project,
  };
}

export function isDefaultPullRequestViewFilter(filter: PullRequestViewFilter): boolean {
  return (
    filter.query.trim().length === 0 &&
    filter.groupBy === DEFAULT_PULL_REQUEST_VIEW_FILTER.groupBy &&
    filter.stateFilter === DEFAULT_PULL_REQUEST_VIEW_FILTER.stateFilter &&
    filter.reviewFilter === DEFAULT_PULL_REQUEST_VIEW_FILTER.reviewFilter &&
    filter.sort === DEFAULT_PULL_REQUEST_VIEW_FILTER.sort &&
    filter.hostId === DEFAULT_PULL_REQUEST_VIEW_FILTER.hostId &&
    filter.project === "all"
  );
}
