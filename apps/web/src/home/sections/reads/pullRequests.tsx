import type {
  AutomationSummary,
  CodeProjectPullRequestRow,
  CodeProjectPullRequestView,
} from "@octant/contracts";
import type { StatusGlyph } from "@octant/theme/status-presentation";
import { useMemo } from "react";
import { relativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { OctantButton } from "../../../ui/base/OctantButton";
import { buildCiFailureCard, type CiFailureCardRow } from "../../ciFailures";
import type { PullRequestIdentity } from "../../../checkout/PullRequestActionsMenu";
import { pullRequestListRow } from "../../homeListRows";
import { gitlabHostsByProject, viewerLoginOf, type ViewerLogins } from "../../forgeLogins";
import { buildPullRequestCard } from "../../pullRequestCard";
import {
  pullRequestCardStatus,
  pullRequestSnapshotReach,
  type PullRequestCardRow,
  type PullRequestCardStatus,
} from "../../pullRequests";
import { LOADING, readyReading, type HomeRow, type HomeWidgetReading } from "../reading";
import { homeRowOf } from "./rows";
import {
  useLoaded,
  type HomeReadSources,
  type HomeReadAvailability,
  type HomeSharedReads,
  type Loaded,
} from "./sources";

/** Who the person is on each forge, once the snapshot says which forges it holds. */
type ForgeLogins =
  | { readonly status: "loading" }
  | { readonly status: "unavailable"; readonly reading: HomeWidgetReading }
  | {
      readonly status: "ready";
      readonly logins: ViewerLogins;
      readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
    };

/**
 * GitHub's login, and glab's login on each GitLab address the snapshot's
 * Projects are on. The GitLab logins are read only when a Project is on
 * GitLab, and with GitHub off only the merge requests are listed; with
 * neither, the section says why GitHub's cannot be read.
 */
function useForgeLogins(
  sources: HomeReadSources,
  loaded: Loaded<CodeProjectPullRequestView>,
): ForgeLogins {
  const { availability, gitlab, projectLogins, viewerLogin } = sources.pullRequests;
  const hosts = useMemo(
    () =>
      loaded.status === "ready" ? gitlabHostsByProject(loaded.value) : new Map<string, string>(),
    [loaded],
  );
  const gitlabLogins = useLoaded(hosts.size > 0 ? gitlab?.logins : undefined);
  return useMemo((): ForgeLogins => {
    if (availability.status === "loading" || loaded.status === "loading") {
      return { status: "loading" };
    }
    const githubOff = availability.status === "unavailable";
    // Each reading says its own words for a failed snapshot before asking here.
    if (loaded.status === "failed") return { status: "loading" };
    if (githubOff && hosts.size === 0) {
      return { status: "unavailable", reading: availability satisfies HomeReadAvailability };
    }
    if (hosts.size > 0 && gitlabLogins.status === "loading") return { status: "loading" };
    const view = loaded.value;
    return {
      status: "ready",
      logins: {
        github: githubOff ? undefined : viewerLogin,
        ...(projectLogins === undefined ? {} : { githubByProject: projectLogins }),
        gitlabHostByProject: hosts,
        gitlabByHost: gitlabLogins.status === "ready" ? gitlabLogins.value : new Map(),
      },
      rows: githubOff ? view.rows.filter((row) => row.forge !== undefined) : view.rows,
    };
  }, [availability, gitlabLogins, hosts, loaded, projectLogins, viewerLogin]);
}

/** What a pull request waiting on the person's review says, sorted first. */
export const REVIEW_REQUESTED_WORDS = "Waiting on your review";

/**
 * A pull request as one line: where it stands as its mark, its title and its
 * number. The mark's words come first among the facts, so a wide section says
 * them too; one with nothing to report is led by the pull request's own mark.
 */
function pullRequestRow(
  row: PullRequestCardRow,
  now: number,
  onOpenRow: (row: PullRequestCardRow) => void,
  status: PullRequestCardStatus,
): HomeRow {
  const {
    chip: _chip,
    chipGlyph: _glyph,
    ...base
  } = homeRowOf(pullRequestListRow(row, now, () => onOpenRow(row)));
  const pullRequest = { identity: rowIdentity(row), title: row.title };
  if (status.tone === "neutral") return { ...base, pullRequest };
  const { pullRequestState: _state, ...stated } = base;
  return {
    ...stated,
    glyph: ROW_GLYPHS[status.glyph] ?? status.glyph,
    tone: status.tone,
    label: status.word,
    meta: [status.word, ...base.meta],
    pullRequest,
  };
}

/** A bare check or cross takes its ring at a row's start, where every mark is one size. */
const ROW_GLYPHS: { readonly [Glyph in StatusGlyph]?: StatusGlyph } = {
  check: "check-circle",
  cross: "x-circle",
};

/**
 * The person's open pull requests and those waiting on their review, review
 * requests first, from the snapshot the Pull requests page keeps. It says
 * when it has not looked at every Project, because an empty section would
 * otherwise read as "nothing is waiting".
 */
export function usePullRequestsReading(
  sources: HomeReadSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.pullRequests;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.pullRequests);
  const forges = useForgeLogins(sources, loaded);
  const { availability, onOpenAll, onOpenRow } = source;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable" && source.gitlab === undefined) return availability;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read pull requests." };
    }
    if (forges.status === "loading") return LOADING;
    if (forges.status === "unavailable") return forges.reading;
    const view = loaded.value;
    const { logins } = forges;
    const model = buildPullRequestCard({
      rows: forges.rows,
      viewerLogin: (row) => viewerLoginOf(row, logins),
    });
    const rows: ReadonlyArray<HomeRow> = [
      ...model.everyWaiting.map((row): HomeRow => {
        // A failure (failing checks, changes requested) outranks the wait for
        // the person's review, which is a state of its own.
        const status = pullRequestCardStatus(row);
        return pullRequestRow(
          row,
          now,
          onOpenRow,
          status.tone === "negative"
            ? status
            : { tone: "held", glyph: "clock", word: REVIEW_REQUESTED_WORDS },
        );
      }),
      ...model.everyYours.map((row): HomeRow =>
        pullRequestRow(row, now, onOpenRow, pullRequestCardStatus(row)),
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
  }, [availability, forges, loaded, now, onOpenAll, onOpenRow, source.gitlab]);
}

function rowIdentity(row: PullRequestCardRow): PullRequestIdentity {
  return {
    projectId: row.projectId,
    ...(row.forge === undefined ? {} : { forge: row.forge }),
    repositoryOwner: row.repositoryOwner,
    repositoryName: row.repositoryName,
    number: row.number,
  };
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
 * of checkout Projects. Start a fix opens a checkout draft and never sends it; an
 * automation already at work on the branch is offered first, so a second fix
 * is not started beside it.
 */
export function useFailingChecksReading(
  sources: HomeReadSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.failingChecks;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.pullRequests);
  const forges = useForgeLogins(sources, loaded);
  const automations = useLoaded(shared.automations);
  const { availability, currentBranches, onOpenRoutine, onStartFix } = source;
  const gitlab = sources.pullRequests.gitlab;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable" && gitlab === undefined) return availability;
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not read checks." };
    }
    if (forges.status === "loading") return LOADING;
    if (forges.status === "unavailable") return forges.reading;
    const listed = automations.status === "ready" ? automations.value : [];
    const model = buildCiFailureCard({
      rows: forges.rows,
      viewerLogin: forges.logins,
      currentBranches,
    });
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
      model.rows.map((row): HomeRow => {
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
                  reference: row.pullRequest.reference,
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
                  variant="secondary"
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
                  variant="secondary"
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
    forges,
    gitlab,
    loaded,
    now,
    onOpenRoutine,
    onStartFix,
  ]);
}
