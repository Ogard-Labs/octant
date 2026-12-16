import type { AutomationSummary } from "@octant/contracts";
import { useMemo } from "react";
import { relativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { OctantButton } from "../../../ui/base/OctantButton";
import { buildCiFailureCard, type CiFailureCardRow } from "../../ciFailures";
import { pullRequestListRow } from "../../homeListRows";
import { buildPullRequestCard, pullRequestSnapshotReach } from "../../pullRequests";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import { boardRowOf } from "./rows";
import { useLoaded, type HomeBoardSources, type HomeSharedReads } from "./sources";

/** The chip a pull request waiting on the person's review wears, sorted first. */
export const REVIEW_REQUESTED_CHIP = "Waiting on your review";

/**
 * The person's open pull requests and those waiting on their review, review
 * requests first, from the snapshot the Pull requests page keeps. It says
 * when it has not looked at every Project, because an empty tile would
 * otherwise read as "nothing is waiting".
 */
export function usePullRequestsReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.pullRequests;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.pullRequests);
  const { availability, onOpenAll, onOpenRow, viewerLogin } = source;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable") return availability;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read pull requests." };
    }
    const view = loaded.value;
    const model = buildPullRequestCard({ rows: view.rows, viewerLogin });
    const rows: ReadonlyArray<HomeBoardRow> = [
      ...model.everyWaiting.map((row): HomeBoardRow => {
        const listRow = pullRequestListRow(row, now, () => onOpenRow(row));
        // The chip says in words what its colour means. A failure (failing
        // checks, changes requested) says that word in the negative chip;
        // otherwise the pull request waits on the person's review, a held state
        // in a quiet chip. A red "Waiting on your review" told the failure by
        // colour alone, under words that meant something else.
        const failed = listRow.tone === "negative";
        const base = boardRowOf(listRow, failed ? listRow.label : REVIEW_REQUESTED_CHIP);
        return {
          ...base,
          tone: failed ? "negative" : "held",
          pullRequest: {
            identity: {
              projectId: row.projectId,
              repositoryOwner: row.repositoryOwner,
              repositoryName: row.repositoryName,
              number: row.number,
            },
            title: row.title,
          },
        };
      }),
      ...model.everyYours.map(
        (row): HomeBoardRow => ({
          ...boardRowOf(pullRequestListRow(row, now, () => onOpenRow(row))),
          pullRequest: {
            identity: {
              projectId: row.projectId,
              repositoryOwner: row.repositoryOwner,
              repositoryName: row.repositoryName,
              number: row.number,
            },
            title: row.title,
          },
        }),
      ),
    ];
    const reach = pullRequestSnapshotReach(view);
    if (reach !== "checked") {
      return readyReading(rows, {
        sentence:
          reach === "unchecked"
            ? "Pull requests have not been checked yet."
            : "Some Projects have not been checked yet.",
        action: { label: "Open Pull requests", onSelect: onOpenAll },
      });
    }
    // A failed refresh keeps the last snapshot, so its silence is only as
    // current as the last refresh that succeeded.
    const { freshness } = view;
    return freshness.status === "stale" && freshness.lastSuccessfulRefreshAt !== undefined
      ? readyReading(rows, {
          sentence: `Nothing was waiting on you when checked ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt, now)}.`,
        })
      : readyReading(rows);
  }, [availability, loaded, now, onOpenAll, onOpenRow, viewerLogin]);
}

/** Whether an automation's last event run was for this failure's branch. */
function automationForFailure(
  automations: ReadonlyArray<AutomationSummary>,
  row: CiFailureCardRow,
): AutomationSummary | undefined {
  return automations.find((automation) => {
    if (automation.projectId !== row.projectId || automation.latestEventRun === undefined) {
      return false;
    }
    try {
      const data: unknown = JSON.parse(automation.latestEventRun.event.data ?? "{}");
      return (
        typeof data === "object" &&
        data !== null &&
        "repository" in data &&
        "branch" in data &&
        data.repository === `${row.repositoryOwner}/${row.repositoryName}` &&
        data.branch === row.branch
      );
    } catch {
      return false;
    }
  });
}

/**
 * Failing checks on the person's open pull requests and the current branches
 * of Code Projects. Start a fix opens a Code draft and never sends it; an
 * automation already at work on the branch is offered first, so a second fix
 * is not started beside it.
 */
export function useFailingChecksReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.failingChecks;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.pullRequests);
  const automations = useLoaded(shared.automations);
  const { availability, currentBranches, onOpenRoutine, onStartFix, viewerLogin } = source;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable") return availability;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read checks." };
    }
    const listed = automations.status === "ready" ? automations.value : [];
    const model = buildCiFailureCard({ rows: loaded.value.rows, viewerLogin, currentBranches });
    if (model.rows.length === 0) {
      const reach = pullRequestSnapshotReach(loaded.value);
      if (reach !== "checked") {
        return readyReading([], {
          sentence:
            reach === "unchecked"
              ? "Checks have not been read yet."
              : "Some Projects have not been checked yet.",
        });
      }
      const { freshness } = loaded.value;
      if (freshness.status === "stale" && freshness.lastSuccessfulRefreshAt !== undefined) {
        return readyReading([], {
          sentence: `No checks were failing when checked ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt, now)}.`,
        });
      }
    }
    return readyReading(
      model.rows.map((row): HomeBoardRow => {
        const automation =
          onOpenRoutine === undefined ? undefined : automationForFailure(listed, row);
        return {
          id: `check:${row.key}`,
          glyph: "check-failed",
          tone: "negative",
          label: "Failing",
          title: row.checkName,
          meta: [
            row.pullRequest === undefined
              ? row.place
              : {
                  prefix: row.repositoryName,
                  reference: `#${String(row.pullRequest.number)}`,
                  state: row.pullRequest.state,
                },
            row.failedAt === undefined ? "" : relativeTimeLabel(row.failedAt, now),
          ],
          ...(row.failedAt === undefined ? {} : { at: row.failedAt }),
          controls: (
            <>
              {automation === undefined ? null : (
                <OctantButton
                  aria-label={`Open the automation already at work on ${row.place}: ${automation.displayName}`}
                  className="window-no-drag"
                  onClick={() => onOpenRoutine?.(String(automation.id))}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Open automation
                </OctantButton>
              )}
              {row.branch === undefined ? null : (
                <OctantButton
                  aria-label={`Start a fix for ${row.checkName} on ${row.place}`}
                  className="window-no-drag"
                  onClick={() => onStartFix(row)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  Start a fix
                </OctantButton>
              )}
            </>
          ),
        };
      }),
    );
  }, [
    automations,
    availability,
    currentBranches,
    loaded,
    now,
    onOpenRoutine,
    onStartFix,
    viewerLogin,
  ]);
}
