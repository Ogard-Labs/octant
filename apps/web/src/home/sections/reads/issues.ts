import { useMemo } from "react";
import type { RepositoryIssueRow } from "../../../github/readIssuesAcrossRepositories";
import { DEFAULT_ISSUE_SORT, sortIssueRows } from "../../../github/readIssuesAcrossRepositories";
import { compactRelativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import {
  openIssueListRow,
  openLinearListRow,
  type HomeLinearIssueRow,
} from "../../useStartListRows";
import { LOADING, readyReading, type HomeRow, type HomeWidgetReading } from "../reading";
import { homeRowOf } from "./rows";
import {
  useLoaded,
  type HomeReadSources,
  type HomeSharedReads,
  type IssuesReadSource,
  type OpenIssues,
} from "./sources";

const ISSUES_OFF: HomeWidgetReading = {
  status: "unavailable",
  sentence: "GitHub and Linear are off.",
};

/**
 * Issues that could not be read. While GitHub is not set up here its issues
 * fail with it, and what fixes both is what Pull requests already says.
 */
function issuesFailed(sources: HomeReadSources, sentence: string): HomeWidgetReading {
  const { availability } = sources.pullRequests;
  return availability.status === "unavailable" && availability.action !== undefined
    ? availability
    : { status: "failed", sentence };
}

function githubRow(
  source: IssuesReadSource,
  row: RepositoryIssueRow,
  now: number,
  opened: boolean,
): HomeRow {
  const listed = homeRowOf(openIssueListRow(row, now, () => source.onPickIssue(row)));
  if (!opened || row.createdAt === undefined) return listed;
  return {
    ...listed,
    meta: [...listed.meta.slice(0, -1), `opened ${compactRelativeTimeLabel(row.createdAt, now)}`],
    at: row.createdAt,
  };
}

function linearRow(source: IssuesReadSource, row: HomeLinearIssueRow): HomeRow {
  const { onPickLinear } = source;
  return homeRowOf(
    openLinearListRow(row, onPickLinear === undefined ? undefined : () => onPickLinear(row)),
  );
}

/**
 * Open issues nobody has been assigned, from the recent repositories and then
 * Linear, the most recently updated first.
 */
export function useOpenIssuesReading(
  sources: HomeReadSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.issues;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.issues);
  return useMemo(() => {
    if (source === undefined) return ISSUES_OFF;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed" || loaded.value === undefined) {
      return issuesFailed(sources, "Octant could not read open issues.");
    }
    return readyReading([
      ...sortIssueRows(loaded.value.github, DEFAULT_ISSUE_SORT).map((row) =>
        githubRow(source, row, now, false),
      ),
      ...loaded.value.linear.map((row) => linearRow(source, row)),
    ]);
  }, [loaded, now, source, sources]);
}

/**
 * The same issues, newest first by when each was opened. A host that predates
 * the opening date, or one that could not read it, leaves an issue undated:
 * it follows the dated ones, GitHub's by when they were last updated and
 * Linear's in the order Linear gave, so no issue is dropped for a date the
 * host did not send.
 */
export function newIssueOrder(
  issues: OpenIssues,
): ReadonlyArray<
  | { readonly kind: "github"; readonly row: RepositoryIssueRow }
  | { readonly kind: "linear"; readonly row: HomeLinearIssueRow }
> {
  const dated = [
    ...issues.github.flatMap((row) =>
      row.createdAt === undefined ? [] : [{ kind: "github" as const, row, at: row.createdAt }],
    ),
    ...issues.linear.flatMap((row) =>
      row.createdAt === undefined ? [] : [{ kind: "linear" as const, row, at: row.createdAt }],
    ),
  ].toSorted((left, right) => right.at.localeCompare(left.at));
  const undatedGithub = issues.github
    .filter((row) => row.createdAt === undefined)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const undatedLinear = issues.linear.filter((row) => row.createdAt === undefined);
  return [
    ...dated.map((entry) =>
      entry.kind === "github"
        ? { kind: "github" as const, row: entry.row }
        : { kind: "linear" as const, row: entry.row },
    ),
    ...undatedGithub.map((row) => ({ kind: "github" as const, row })),
    ...undatedLinear.map((row) => ({ kind: "linear" as const, row })),
  ];
}

/** Open issues nobody has picked up, the newest first, from the same fetch as Open issues. */
export function useNewIssuesReading(
  sources: HomeReadSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.issues;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.issues);
  return useMemo(() => {
    if (source === undefined) return ISSUES_OFF;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed" || loaded.value === undefined) {
      return issuesFailed(sources, "Octant could not read new issues.");
    }
    return readyReading(
      newIssueOrder(loaded.value).map((entry) =>
        entry.kind === "github"
          ? githubRow(source, entry.row, now, true)
          : linearRow(source, entry.row),
      ),
    );
  }, [loaded, now, source, sources]);
}
