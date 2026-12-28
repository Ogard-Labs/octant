import { writeStoredValue, type BoardStorage } from "../threadBoard/threadBoardState";
import {
  PULL_REQUEST_CHECKS_OPTIONS,
  PULL_REQUEST_INVOLVEMENT_OPTIONS,
  PULL_REQUEST_REVIEW_OPTIONS,
  PULL_REQUEST_SORT_OPTIONS,
  PULL_REQUEST_STATE_OPTIONS,
  type PullRequestFilters,
  type PullRequestSort,
} from "./pullRequestListView";

/**
 * What the desktop Pull requests page saves under a name: its own filter
 * dimensions, not the phone's. Kept in this window's local storage, per person
 * and per client, with no host state and no sync.
 */
export interface DesktopPullRequestView {
  readonly id: string;
  readonly name: string;
  readonly filters: PullRequestFilters;
  readonly repositories: ReadonlyArray<string>;
  readonly grouped: boolean;
  readonly sort: PullRequestSort;
}

export const SAVED_PULL_REQUEST_VIEWS_KEY = "octant.pullRequests.views.v1";
export const MAX_PULL_REQUEST_VIEW_NAME = 60;

function oneOf<T extends string>(
  options: ReadonlyArray<{ readonly value: T }>,
  value: unknown,
): T | undefined {
  return options.find((option) => option.value === value)?.value;
}

function parseView(value: unknown): DesktopPullRequestView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry: Record<string, unknown> = { ...value };
  const filters: Record<string, unknown> =
    typeof entry["filters"] === "object" && entry["filters"] !== null
      ? { ...entry["filters"] }
      : {};
  const state = oneOf(PULL_REQUEST_STATE_OPTIONS, filters["state"]);
  const involvement = oneOf(PULL_REQUEST_INVOLVEMENT_OPTIONS, filters["involvement"]);
  const review = oneOf(PULL_REQUEST_REVIEW_OPTIONS, filters["review"]);
  const checks = oneOf(PULL_REQUEST_CHECKS_OPTIONS, filters["checks"]);
  const sort = oneOf(PULL_REQUEST_SORT_OPTIONS, entry["sort"]);
  const repositories = entry["repositories"];
  if (
    typeof entry["id"] !== "string" ||
    typeof entry["name"] !== "string" ||
    entry["name"].trim() === "" ||
    state === undefined ||
    involvement === undefined ||
    review === undefined ||
    checks === undefined ||
    sort === undefined ||
    typeof entry["grouped"] !== "boolean" ||
    !Array.isArray(repositories) ||
    !repositories.every((repository) => typeof repository === "string")
  ) {
    return undefined;
  }
  return {
    id: entry["id"],
    name: entry["name"],
    filters: { state, involvement, review, checks },
    repositories,
    grouped: entry["grouped"],
    sort,
  };
}

export function readSavedPullRequestViews(
  storage: BoardStorage | undefined,
): ReadonlyArray<DesktopPullRequestView> {
  let parsed: unknown;
  try {
    const raw = storage?.getItem(SAVED_PULL_REQUEST_VIEWS_KEY);
    parsed = raw === null || raw === undefined ? [] : JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: unknown) => {
    const view = parseView(entry);
    return view === undefined ? [] : [view];
  });
}

export function writeSavedPullRequestViews(
  storage: BoardStorage | undefined,
  views: ReadonlyArray<DesktopPullRequestView>,
): void {
  writeStoredValue(storage, SAVED_PULL_REQUEST_VIEWS_KEY, JSON.stringify(views));
}

/** Two names are the same view when they differ only by case or outer spaces. */
export function sameViewName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
}
