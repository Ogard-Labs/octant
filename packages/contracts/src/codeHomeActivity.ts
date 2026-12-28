import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import { UtcTimestamp } from "./events";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { GithubRepositoryHost } from "./githubOnboarding";
import { ThreadRoute } from "./threadRoute";
import { ProjectId } from "./projects";

const encoder = new TextEncoder();
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter((value) => encoder.encode(value).byteLength <= maximumBytes),
  );
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * A GitHub login that may have performed a merge: the repository-owner login
 * shape, plus the `\[bot\]` suffix app actors such as `github-actions[bot]`
 * carry. Other bracket forms stay refused.
 */
export const GithubActorLogin = Schema.String.check(
  Schema.makeFilter((value) =>
    /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}(?:\[bot\])?$/.test(value),
  ),
);
export type GithubActorLogin = typeof GithubActorLogin.Type;

export const ActivityKind = Schema.Literals([
  "prs-merged",
  "issues-closed",
  "releases-published",
  "runs",
]);
export type ActivityKind = typeof ActivityKind.Type;

export const ActivityFinish = Schema.Literals(["successful", "failed", "canceled"]);
export type ActivityFinish = typeof ActivityFinish.Type;

/** Which journaled record a `runs` fact came from; delivery kinds name themselves. */
export const ActivityRunSource = Schema.Literals([
  THREAD_ROUTE.checkout,
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  "agent-run",
]);
export type ActivityRunSource = typeof ActivityRunSource.Type;

export const CODE_HOME_DELIVERY_OBSERVED = "checkout.home-delivery-observed@1";

const linkedThread = {
  projectId: ProjectId,
  threadId: ThreadId,
  /**
   * The GitHub host the merge or closure was witnessed on, when it is not
   * github.com. Facts journaled before Enterprise hosts name none and are
   * github.com's.
   */
  host: Schema.optional(GithubRepositoryHost),
} as const;

const repositoryIdentity = {
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
} as const;

export const ActivityClosingPullRequest = Schema.Struct(repositoryIdentity);
export type ActivityClosingPullRequest = typeof ActivityClosingPullRequest.Type;

/**
 * A forge merge a linked thread is confirmed to have witnessed. `mergedBy` is
 * the audited login the forge recorded as the merger, never the pull request's
 * author.
 */
export const ActivityPullRequestMergedObserved = Schema.Struct({
  kind: Schema.Literal("prs-merged"),
  ...linkedThread,
  ...repositoryIdentity,
  title: Schema.optional(boundedNonEmptyText(256)),
  occurredAt: UtcTimestamp,
  mergedBy: GithubActorLogin,
});
export type ActivityPullRequestMergedObserved = typeof ActivityPullRequestMergedObserved.Type;

/** A forge issue closure a linked thread is confirmed to have witnessed. */
export const ActivityIssueClosedObserved = Schema.Struct({
  kind: Schema.Literal("issues-closed"),
  ...linkedThread,
  ...repositoryIdentity,
  title: Schema.optional(boundedNonEmptyText(256)),
  occurredAt: UtcTimestamp,
  closingPullRequest: ActivityClosingPullRequest,
});
export type ActivityIssueClosedObserved = typeof ActivityIssueClosedObserved.Type;

export const ActivityDeliveryObserved = Schema.Union([
  ActivityPullRequestMergedObserved,
  ActivityIssueClosedObserved,
]);
export type ActivityDeliveryObserved = typeof ActivityDeliveryObserved.Type;

/** Fact metadata for a `runs` row: the run's settled finish and its mode. */
export const ActivityRunFactMetadata = Schema.Struct({
  source: ActivityRunSource,
  runId: NonEmptyTrimmedString,
  finish: ActivityFinish,
  mode: ThreadRoute,
});
export type ActivityRunFactMetadata = typeof ActivityRunFactMetadata.Type;

export const decodeActivityDeliveryObserved = Schema.decodeUnknownSync(
  ActivityDeliveryObserved,
  STRICT_DECODE_OPTIONS,
);
export const decodeActivityRunFactMetadata = Schema.decodeUnknownSync(
  ActivityRunFactMetadata,
  STRICT_DECODE_OPTIONS,
);

/* ------------------------------------------------------------------ *
 * Authorized Code Home reads                                          *
 * ------------------------------------------------------------------ */

/** Half-open activity window `[from, until)`; a null `from` is unbounded below. */
export const ActivityWindow = Schema.Struct({
  from: Schema.NullOr(UtcTimestamp),
  until: UtcTimestamp,
}).check(
  Schema.makeFilter(
    (window) => window.from === null || Date.parse(window.from) <= Date.parse(window.until),
    {
      description:
        "an activity window whose start precedes or equals its end; equal bounds are a valid empty half-open window (a range starting at the current instant)",
    },
  ),
);
export type ActivityWindow = typeof ActivityWindow.Type;

/** Which history a card reads; `github` resolves through the forge seam. */
export const ActivityCardSource = Schema.Literals(["octant", "github"]);
export type ActivityCardSource = typeof ActivityCardSource.Type;

export const ActivitySnapshotId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("ActivitySnapshotId"),
);
export type ActivitySnapshotId = typeof ActivitySnapshotId.Type;

const boundedOffset = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(1_000_000),
);

/**
 * One read builds the totals and the first page; every later page names the
 * frozen snapshot it came from, so a new journal append cannot move a
 * drilldown that is already open.
 */
export const ActivityQuery = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("read"),
    card: ActivityKind,
    source: ActivityCardSource,
    current: ActivityWindow,
    comparison: Schema.optional(ActivityWindow),
    refresh: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("page"),
    snapshotId: ActivitySnapshotId,
    offset: boundedOffset,
    allFinished: Schema.optional(Schema.Boolean),
  }),
]);
export type ActivityQuery = typeof ActivityQuery.Type;

/** One activity row: what it is, when it happened, and where it navigates. */
export const ActivityRecord = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("prs-merged"),
    occurredAt: UtcTimestamp,
    id: NonEmptyTrimmedString,
    label: NonEmptyTrimmedString,
    repositoryOwner: GithubRepositoryOwner,
    repositoryName: GithubRepositoryName,
    number: PositiveInt,
    mergedBy: GithubActorLogin,
    /** The repository's GitHub host when it is not github.com. */
    host: Schema.optional(GithubRepositoryHost),
    /** The linked thread that witnessed it; absent on forge-resolved rows. */
    threadId: Schema.optional(ThreadId),
    projectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    kind: Schema.Literal("issues-closed"),
    occurredAt: UtcTimestamp,
    id: NonEmptyTrimmedString,
    label: NonEmptyTrimmedString,
    repositoryOwner: GithubRepositoryOwner,
    repositoryName: GithubRepositoryName,
    number: PositiveInt,
    /** The pull request proved to have closed it; forge rows may not know. */
    closingPullRequest: Schema.optional(ActivityClosingPullRequest),
    /** The repository's GitHub host when it is not github.com. */
    host: Schema.optional(GithubRepositoryHost),
    /** The linked thread that witnessed it; absent on forge-resolved rows. */
    threadId: Schema.optional(ThreadId),
    projectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    kind: Schema.Literal("releases-published"),
    occurredAt: UtcTimestamp,
    id: NonEmptyTrimmedString,
    label: NonEmptyTrimmedString,
    tag: NonEmptyTrimmedString,
    // The source trusts a release link only on its repository's own host.
    url: Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.makeFilter(
        (value) => {
          const host = /^https:\/\/([^/@]+)\//.exec(value)?.[1];
          return host !== undefined && Schema.is(GithubRepositoryHost)(host);
        },
        { description: "a release link on a GitHub host" },
      ),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("runs"),
    occurredAt: UtcTimestamp,
    id: NonEmptyTrimmedString,
    label: NonEmptyTrimmedString,
    source: ActivityRunSource,
    finish: ActivityFinish,
    mode: ThreadRoute,
    threadId: NonEmptyTrimmedString,
    runId: NonEmptyTrimmedString,
    projectId: Schema.optional(ProjectId),
  }),
]);
export type ActivityRecord = typeof ActivityRecord.Type;

/** How each `runs` view settled, counted across the whole selected window. */
export const ActivityFinishedCounts = Schema.Struct({
  successful: boundedOffset,
  failed: boundedOffset,
  canceled: boundedOffset,
});
export type ActivityFinishedCounts = typeof ActivityFinishedCounts.Type;

export const ActivityViewReason = Schema.Literals([
  "not-recorded",
  // Some repositories live on a GitHub host with no sign-in; `signedOutHosts` names them.
  "signed-out",
  "not-connected",
  "not-checked",
  "incomplete",
  "rate-limited",
  "read-failed",
  "expired",
  "authorization-changed",
]);
export type ActivityViewReason = typeof ActivityViewReason.Type;

export const ActivityViewFallback = Schema.Literals([
  "no-github-connection",
  "insecure-github-storage",
]);
export type ActivityViewFallback = typeof ActivityViewFallback.Type;

/** The card view a caller may render; `records` never exceeds one page (25). */
export const ActivityView = Schema.Struct({
  status: Schema.Literals(["ready", "partial", "unavailable"]),
  source: ActivityCardSource,
  reason: Schema.optional(ActivityViewReason),
  fallback: Schema.optional(ActivityViewFallback),
  /** The GitHub hosts whose repositories this view could not read for want of a sign-in. */
  signedOutHosts: Schema.optional(Schema.Array(GithubRepositoryHost).check(Schema.isMaxLength(32))),
  checkedAt: Schema.optional(UtcTimestamp),
  coverageFrom: Schema.optional(UtcTimestamp),
  count: Schema.optional(boundedOffset),
  comparisonCount: Schema.optional(boundedOffset),
  finished: Schema.optional(ActivityFinishedCounts),
  snapshotId: Schema.optional(ActivitySnapshotId),
  records: Schema.Array(ActivityRecord).check(Schema.isMaxLength(25)),
  nextOffset: Schema.optional(boundedOffset),
});
export type ActivityView = typeof ActivityView.Type;

/**
 * A calendar date as `YYYY-MM-DD` — the shape only. Whether the day exists
 * and which of two dates comes first is the domain's call, checked before a
 * range is ever resolved.
 */
export const ActivityCalendarDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

/** A named timeframe or an explicit pair of local calendar dates. */
export const ActivityRangeChoice = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals([
      "today",
      "last-24-hours",
      "yesterday",
      "this-week",
      "this-month",
      "last-month",
      "this-year",
      "total",
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("custom"),
    startDate: ActivityCalendarDate,
    endDate: ActivityCalendarDate,
  }),
]);
export type ActivityRangeChoice = typeof ActivityRangeChoice.Type;

/** One card pinned to its own timeframe instead of the shared one. */
export const HomeActivityPin = Schema.Struct({
  card: ActivityKind,
  range: ActivityRangeChoice,
});
export type HomeActivityPin = typeof HomeActivityPin.Type;

export const HOME_ACTIVITY_MAX_PINS = 4;

/**
 * The person's Code Home activity choices, kept per device inside the
 * home-card customization: a shared timeframe, which history feeds the
 * cards, and up to four cards pinned to their own timeframe. A pin may name
 * each card only once.
 */
export const HomeActivityCustomization = Schema.Struct({
  sharedRange: ActivityRangeChoice,
  source: ActivityCardSource,
  pins: Schema.Array(HomeActivityPin).check(Schema.isMaxLength(HOME_ACTIVITY_MAX_PINS)),
}).check(
  Schema.makeFilter(
    (customization) =>
      new Set(customization.pins.map((pin) => pin.card)).size === customization.pins.length,
    { message: "A pin may name a card only once." },
  ),
);
export type HomeActivityCustomization = typeof HomeActivityCustomization.Type;

export const decodeActivityQuery = Schema.decodeUnknownSync(ActivityQuery, STRICT_DECODE_OPTIONS);
export const encodeActivityQuery = Schema.encodeSync(ActivityQuery);
export const decodeActivityView = Schema.decodeUnknownSync(ActivityView, STRICT_DECODE_OPTIONS);
export const encodeActivityView = Schema.encodeSync(ActivityView);
export const decodeActivityRecord = Schema.decodeUnknownSync(ActivityRecord, STRICT_DECODE_OPTIONS);
