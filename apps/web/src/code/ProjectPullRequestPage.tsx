import { ReviewTestSkips } from "./NewTestSkipNotice";
import type { OwnerUnlockNotGiven } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestFreshness,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
} from "@octant/contracts";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleX,
  Clock,
  ExternalLink,
  GitBranch,
  Link,
  MessageSquare,
  Ellipsis,
  Unplug,
  RefreshCw,
  TriangleAlert,
} from "../ui/icons";
import {
  lazy,
  Suspense,
  useContext,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { PullRequestChecksDonut } from "./PullRequestChecksDonut";
import {
  PullRequestImageGalleryProvider,
  PullRequestMarkdown,
  ReviewFindingBadge,
  extractPullRequestImages,
  firstPlainLine,
  type PullRequestImageRef,
} from "./pullRequestMarkdown";
import { PullRequestStatePill } from "./PullRequestStatePill";
import { pullRequestReference } from "./pullRequestListView";
import { PullRequestCheckDetailsLink, PullRequestChecksPopover } from "./PullRequestChecksPopover";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { PullRequestMoreMenu, usePullRequestActions } from "./PullRequestActionsMenu";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import type { StatusTone } from "@octant/theme/status-presentation";
import { useDiffDisplay } from "./diffDisplayMask";
import { PullRequestDiffWithNotes } from "./ProjectPullRequestDiff";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantInput } from "../ui/base/OctantInput";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantTabs, OctantTabsList, OctantTabsPanel, OctantTabsTab } from "../ui/base/OctantTabs";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import {
  DESKTOP_ONLY,
  ProjectPullRequestActions,
  actionRefusalCopy,
  isUnauthorized,
} from "./ProjectPullRequestActions";
import { PullRequestDescriptionRedraft } from "./PullRequestDescriptionRedraft";
import type { ProjectPullRequestReviewPaneProps } from "./ProjectPullRequestReviewPane";
import {
  PullRequestSwitches,
  StaleTag,
  checksSummary,
  freshnessCopy,
  isMergeMethod,
  mergeOutcomeCopy,
} from "./ProjectPullRequestSupport";
import { safeGithubUrl } from "./safeGithubUrl";
import { pullRequestLineDraftsKey, usePullRequestLineDrafts } from "./pullRequestLineDrafts";
import "./project-pull-request-review.css";

// The Guide tab and the Viewed checkboxes load with their client on first use.
const PullRequestGuideTab = lazy(() => import("./PullRequestGuideTab"));
const PullRequestViewedFiles = lazy(() => import("./PullRequestViewedFiles"));
import "./pull-request-page.css";

/** The merge flow the pane owns, handed to the page so both draw one confirmation. */
export interface ProjectPullRequestMergeFlow {
  /** Whether Merge is drawn at all: GitLab hides it from a viewer it will not let merge. */
  readonly offered: boolean;
  /** The methods offered, in the order the menu lists them. */
  readonly methods: ReadonlyArray<CodeProjectPullRequestMergeMethod>;
  readonly available: boolean;
  readonly pending: boolean;
  readonly method: CodeProjectPullRequestMergeMethod;
  readonly setMethod: (method: CodeProjectPullRequestMergeMethod) => void;
  readonly confirmationOpen: boolean;
  readonly confirmationText: string;
  readonly open: () => void;
  readonly cancel: () => void;
  readonly confirm: () => void;
  readonly outcome: CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven | undefined;
  readonly openerRef: RefObject<HTMLButtonElement | null>;
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
  readonly resultRef: RefObject<HTMLParagraphElement | null>;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
}

export interface ProjectPullRequestPageProps extends ProjectPullRequestReviewPaneProps {
  readonly merge: ProjectPullRequestMergeFlow;
  /** Said in the merge confirmation of a layer that merges into another one's branch. */
  readonly mergeNote: string | undefined;
  readonly stackSection: ReactNode;
}

type Tab = "summary" | "changes" | "timeline" | "guide";

const MERGE_METHODS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  squash: "Squash and merge",
  merge: "Merge commit",
  rebase: "Rebase and merge",
};

const REVIEW_WORDS: Record<
  CodeProjectPullRequestDetailObserved["reviews"][number]["state"],
  string
> = {
  approved: "Approved",
  "changes-requested": "Changes requested",
  commented: "Commented",
  dismissed: "Dismissed",
  pending: "Pending",
  unknown: "Unknown",
};

/** A review's state is a chip, as a state is in the list beside the detail. */
const REVIEW_TONES: Record<
  CodeProjectPullRequestDetailObserved["reviews"][number]["state"],
  StatusTone
> = {
  approved: "positive",
  "changes-requested": "negative",
  commented: "neutral",
  dismissed: "neutral",
  pending: "neutral",
  unknown: "neutral",
};

type CheckState = CodeProjectPullRequestDetailObserved["checks"][number]["state"];

const CHECK_ORDER: Record<CheckState, number> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

const CHECKS_SHOWN = 6;

function mergeStatusLine(
  detail: CodeProjectPullRequestDetailObserved,
  gitlab: boolean,
): {
  readonly text: string;
  readonly tone: "good" | "bad" | "quiet";
} {
  if (detail.pullRequestState === "merged") return { text: "Merged", tone: "quiet" };
  if (detail.pullRequestState === "closed")
    return { text: "Closed without merging", tone: "quiet" };
  if (detail.pullRequestState === "draft") {
    return { text: "A draft: not ready to merge", tone: "quiet" };
  }
  if (detail.mergeability === "conflicting") {
    return { text: "Has merge conflicts", tone: "bad" };
  }
  if (detail.mergeability === "mergeable") {
    return { text: "Can merge without conflicts", tone: "good" };
  }
  if (gitlab && detail.mergeOptions?.rebaseNeeded === true) {
    return { text: "GitLab requires a rebase", tone: "quiet" };
  }
  return { text: "Mergeability is not known yet", tone: "quiet" };
}

function CheckIcon(props: { readonly state: CheckState; readonly size?: 12 | 16 }) {
  const common = { "aria-hidden": true, size: props.size ?? 16 } as const;
  if (props.state === "success") return <CircleCheck {...common} data-tone="good" />;
  if (props.state === "failure") return <CircleX {...common} data-tone="bad" />;
  if (props.state === "pending") return <Clock {...common} data-tone="wait" />;
  return <Circle {...common} data-tone="quiet" />;
}

/**
 * The destination's reading pane for one pull request: tabs for what it says
 * (Summary), what it changes and what has been said about it, a status column
 * for what stands between it and a merge. The compact review offers the same
 * actions. Here, the forms live in the Timeline tab.
 */
export function ProjectPullRequestPage(props: ProjectPullRequestPageProps) {
  const { detail, merge } = props;
  const skipNotice =
    props.freshness.status === "fresh" && !props.loadingDetails ? (
      <ReviewTestSkips detail={detail} />
    ) : null;
  const [tab, setTab] = useState<Tab>("summary");
  const [requestedFile, setRequestedFile] = useState<{ readonly path: string }>();
  const guideClient = props.pullRequestReviewClient;
  const guideTarget = props.pullRequestTarget;
  const [allChecks, setAllChecks] = useState(false);
  // Set while the forge refuses this Project's actions; merge waits with the reason.
  const [actionsOff, setActionsOff] = useState<string>();
  const [descriptionOpen, setDescriptionOpen] = useState(true);
  const [askDraft, setAskDraft] = useState("");
  const descriptionId = useId();
  const [closing, setClosing] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: "done" | "refused";
    readonly text: string;
  }>();
  const lineDrafts = usePullRequestLineDrafts(
    props.forge === "gitlab"
      ? gitlabLineDraftsKey(detail.url, detail.baseRepository, detail.number)
      : pullRequestLineDraftsKey(detail.baseRepository, detail.number),
  );
  const pullRequestActions = usePullRequestActions();
  const linkActions = useContext(MarkdownLinkActionsContext);
  const sidePanel = props.layout === "side-panel";
  const githubUrl = safeGithubUrl(detail.url);
  const gitlab = props.forge === "gitlab";
  const noun = gitlab ? "merge request" : "pull request";
  const reference = pullRequestReference({ forge: props.forge, number: detail.number });
  const openLabel = gitlab ? "Open on GitLab" : "Open on GitHub";
  const stale = (section: CodeProjectPullRequestDetailObserved["staleSections"][number]) =>
    detail.staleSections.includes(section);
  const staleTag = (section: string) =>
    gitlab ? <GitlabStaleTag section={section} /> : <StaleTag section={section} />;
  const waiting = detail.ambiguous || detail.freshness === "stale";
  const added = detail.files.reduce((sum, file) => sum + file.additions, 0);
  const removed = detail.files.reduce((sum, file) => sum + file.deletions, 0);
  const title =
    detail.title.length === 0
      ? `${gitlab ? "Merge request" : "Pull request"} ${reference}`
      : detail.title;
  const status = mergeStatusLine(detail, gitlab);
  const checks = [...detail.checks].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state]);
  const summary = checksSummary(checks, {
    checkCounts: detail.checkCounts,
    truncated: detail.checksTruncated,
  });
  // Successful checks remain one click away in the rollup. Keep failures and
  // unfinished checks visible without having to open it.
  const showCheckList = checks.length > 0 && (tab !== "summary" || summary.state !== "success");
  const shownChecks = allChecks ? checks : checks.slice(0, CHECKS_SHOWN);
  // The latest word of each reviewer is what the pull request stands on.
  const reviewers = [...new Map(detail.reviews.map((review) => [review.author, review])).values()];
  const passing =
    tab === "summary" &&
    status.tone === "good" &&
    props.freshness.status === "fresh" &&
    !waiting &&
    !props.loadingDetails &&
    !props.mergeInProgress &&
    !merge.pending &&
    !stale("checks") &&
    !stale("reviews") &&
    !detail.checksTruncated &&
    (detail.checkCounts?.total ?? 0) <= checks.length &&
    summary.state === "success" &&
    reviewers.length > 0 &&
    reviewers.every((review) => review.state === "approved");
  const closed = detail.pullRequestState === "closed";
  const merged = detail.pullRequestState === "merged";
  const act = props.onAct;

  async function copyLink(): Promise<void> {
    if (githubUrl === undefined) return;
    try {
      await navigator.clipboard.writeText(githubUrl);
    } catch {
      // The menu closes either way; nothing was copied.
    }
  }

  async function closeOrReopen(): Promise<void> {
    if (act === undefined) return;
    setClosing(true);
    setNotice(undefined);
    try {
      const outcome = await act(closed ? { kind: "reopen" } : { kind: "close" });
      if (outcome.status === "done") {
        setNotice({
          tone: "done",
          text: closed ? `Reopened the ${noun}.` : `Closed the ${noun}.`,
        });
        props.onRefresh?.();
      } else {
        setNotice({ tone: "refused", text: actionRefusalCopy(outcome, props.forge) });
      }
    } catch (error) {
      setNotice({
        tone: "refused",
        text: isUnauthorized(error) ? DESKTOP_ONLY : "That did not go through. Try again.",
      });
    } finally {
      setClosing(false);
    }
  }

  async function unlinkFromThread(): Promise<void> {
    if (props.onUnlinkFromThread === undefined) return;
    setNotice(undefined);
    const outcome = await props.onUnlinkFromThread();
    setNotice(
      outcome.status === "ok"
        ? { tone: "done", text: "Unlinked from this thread." }
        : { tone: "refused", text: outcome.message },
    );
  }

  const activityCount = detail.reviews.length + detail.comments.length;
  const showAskBar = !sidePanel && props.onOpenChat !== undefined;
  const galleryImages = useMemo(() => {
    const seen = new Set<string>();
    const collected: PullRequestImageRef[] = [];
    for (const source of [
      detail.description,
      ...detail.reviews.map((review) => review.body),
      ...detail.comments.map((comment) => comment.body),
    ]) {
      for (const image of extractPullRequestImages(source)) {
        if (seen.has(image.src)) continue;
        seen.add(image.src);
        collected.push(image);
      }
    }
    return collected;
  }, [detail.comments, detail.description, detail.reviews]);

  const submitAsk = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const question = askDraft.trim();
    if (question.length === 0 || props.onOpenChat === undefined) return;
    props.onOpenChat(detail, question);
    setAskDraft("");
  };

  const checkSummary =
    props.loadingDetails === true && checks.length === 0 ? null : (
      <div className="pr-detail__checks-summary">
        {checks.length === 0 ? (
          <>
            <PullRequestChecksDonut checks={checks} size={16} />
            <span>{summary.text}</span>
          </>
        ) : (
          <PullRequestChecksPopover
            align="end"
            allChecksUrl={githubUrl === undefined ? undefined : `${githubUrl}/checks`}
            checkCounts={detail.checkCounts}
            checks={checks}
            side="bottom"
            stale={stale("checks")}
            truncated={detail.checksTruncated}
            trigger={
              <>
                {summary.state === "pending" &&
                checks.some((check) => check.state !== "pending") ? (
                  <PullRequestChecksDonut checks={checks} size={16} />
                ) : (
                  <CheckIcon state={summary.state} />
                )}
                <span>{summary.text}</span>
              </>
            }
            triggerClassName="pr-detail__checks-trigger"
            triggerLabel={`Checks: ${summary.text}`}
          />
        )}
        {stale("checks") ? staleTag("checks") : null}
      </div>
    );

  const mergeTarget = (
    <span className="pr-detail__merge-target">
      <bdi>{detail.headBranch || "Unknown head branch"}</bdi> →{" "}
      <bdi>{detail.baseBranch || "Unknown base branch"}</bdi>
    </span>
  );
  const mergeHeld = !merge.available || merge.pending || actionsOff !== undefined;
  const mergeReasonId = useId();
  const mergeAction = !merge.offered ? null : (
    <div className="pr-detail__split">
      <OctantButton
        {...(actionsOff === undefined ? {} : { "aria-describedby": mergeReasonId })}
        disabled={mergeHeld}
        onClick={merge.open}
        ref={merge.openerRef}
        size="sm"
        title={
          actionsOff !== undefined
            ? actionsOff
            : merge.available
              ? `Merge this ${noun} after confirming the selected method.`
              : gitlab
                ? "Merge is available after a fresh read of a mergeable merge request."
                : "Merge is available after a fresh, mergeable pull-request observation."
        }
        type="button"
        variant="default"
      >
        {merge.pending ? "Merging…" : MERGE_METHODS[merge.method]}
      </OctantButton>
      <OctantMenuRoot>
        <OctantMenuTrigger
          aria-label="Merge method"
          className={octantButtonClassName({ variant: "default", size: "icon-sm" })}
          disabled={mergeHeld}
        >
          <ChevronDown aria-hidden="true" size={16} />
        </OctantMenuTrigger>
        <OctantMenuPortal>
          <OctantMenuPositioner align="end">
            <OctantMenuPopup aria-label="Merge method" className="pr-detail__method-menu">
              {mergeTarget}
              <OctantMenuRadioGroup
                onValueChange={(value) => {
                  if (typeof value === "string" && isMergeMethod(value)) {
                    merge.setMethod(value);
                  }
                }}
                value={merge.method}
              >
                {merge.methods.map((method) => (
                  <OctantMenuRadioItem
                    closeOnClick
                    key={method}
                    label={MERGE_METHODS[method]}
                    value={method}
                  >
                    {MERGE_METHODS[method]}
                  </OctantMenuRadioItem>
                ))}
              </OctantMenuRadioGroup>
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>
    </div>
  );

  return (
    <PullRequestImageGalleryProvider images={galleryImages}>
      <section
        aria-label="Pull request review"
        className="pr-detail"
        data-layout={props.layout ?? "page"}
      >
        <OctantTabs
          className="pr-detail__tabs"
          onValueChange={(value) => {
            if (
              value === "summary" ||
              value === "changes" ||
              value === "timeline" ||
              value === "guide"
            ) {
              setTab(value);
            }
          }}
          value={tab}
        >
          <div className="pr-detail__bar">
            <div className="pr-detail__bar-lead">
              <OctantTabsList aria-label="Pull request views" className="pr-detail__tablist">
                <OctantTabsTab value="summary">Summary</OctantTabsTab>
                <OctantTabsTab value="changes">
                  Changes
                  {detail.files.length > 0 ? (
                    <span aria-hidden="true" className="pr-detail__tab-count">
                      {detail.files.length}
                    </span>
                  ) : null}
                </OctantTabsTab>
                <OctantTabsTab value="timeline">
                  Timeline
                  {activityCount > 0 ? (
                    <span aria-hidden="true" className="pr-detail__tab-count">
                      {activityCount}
                    </span>
                  ) : null}
                </OctantTabsTab>
                {guideClient === undefined || guideTarget === undefined ? null : (
                  <OctantTabsTab value="guide">Guide</OctantTabsTab>
                )}
              </OctantTabsList>
              {tab === "summary" ? null : checkSummary}
            </div>
            <div aria-label="Pull request actions" className="pr-detail__tools" role="group">
              {props.onOpenChat === undefined ? null : (
                <OctantButton
                  aria-label="Open chat"
                  onClick={() => props.onOpenChat?.(detail)}
                  type="button"
                  variant="secondary"
                >
                  <MessageSquare aria-hidden="true" size={16} />
                  <span className="pr-detail__tool-label">Open chat</span>
                </OctantButton>
              )}
              {/* One row at every width: opening, copying and refreshing live in
                the menu, and merge stands once, in Merge status. */}
              {pullRequestActions !== undefined && guideTarget !== undefined ? (
                <PullRequestMoreMenu
                  extraItems={
                    props.onRefresh === undefined && (act === undefined || merged) ? undefined : (
                      <>
                        {props.onRefresh === undefined ? null : (
                          <OctantMenuItem onClick={() => props.onRefresh?.()}>
                            <RefreshCw aria-hidden="true" size={16} />
                            Refresh
                          </OctantMenuItem>
                        )}
                        {act === undefined || merged ? null : (
                          <OctantMenuItem disabled={closing} onClick={() => void closeOrReopen()}>
                            {closed ? `Reopen ${noun}` : `Close ${noun}`}
                          </OctantMenuItem>
                        )}
                      </>
                    )
                  }
                  omitOpenInSidePanel={sidePanel}
                  {...(props.onUnlinkFromThread === undefined
                    ? {}
                    : {
                        onUnlink: props.onUnlinkFromThread,
                        onUnlinked: (outcome) =>
                          setNotice(
                            outcome.status === "ok"
                              ? { tone: "done", text: "Unlinked from this thread." }
                              : { tone: "refused", text: outcome.message },
                          ),
                      })}
                  pullRequest={guideTarget}
                  title={title}
                  trigger={<Ellipsis aria-hidden="true" size={16} />}
                  triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
                  triggerLabel="More pull request actions"
                />
              ) : githubUrl === undefined &&
                props.onRefresh === undefined &&
                (act === undefined || merged) &&
                props.onUnlinkFromThread === undefined ? null : (
                <OctantMenuRoot>
                  <OctantTooltip label={`More ${noun} actions`}>
                    <OctantMenuTrigger
                      aria-label={`More ${noun} actions`}
                      className={octantButtonClassName({ variant: "ghost", size: "icon" })}
                    >
                      <Ellipsis aria-hidden="true" size={16} />
                    </OctantMenuTrigger>
                  </OctantTooltip>
                  <OctantMenuPortal>
                    <OctantMenuPositioner align="end">
                      <OctantMenuPopup
                        aria-label={`More ${noun} actions`}
                        className="min-w-[13rem]"
                      >
                        {props.onUnlinkFromThread === undefined ? null : (
                          <OctantMenuItem onClick={() => void unlinkFromThread()}>
                            <Unplug aria-hidden="true" size={16} />
                            Unlink from this thread
                          </OctantMenuItem>
                        )}
                        {githubUrl === undefined ? null : (
                          <OctantMenuItem
                            onClick={() => {
                              if (linkActions !== undefined) linkActions.openExternal(githubUrl);
                              else window.open(githubUrl, "_blank", "noreferrer");
                            }}
                          >
                            <ExternalLink aria-hidden="true" size={16} />
                            {openLabel}
                          </OctantMenuItem>
                        )}
                        {githubUrl === undefined || sidePanel || gitlab ? null : (
                          <OctantMenuItem onClick={() => void copyLink()}>
                            <Link aria-hidden="true" size={16} />
                            Copy link
                          </OctantMenuItem>
                        )}
                        {props.onRefresh === undefined ? null : (
                          <OctantMenuItem onClick={() => props.onRefresh?.()}>
                            <RefreshCw aria-hidden="true" size={16} />
                            Refresh
                          </OctantMenuItem>
                        )}
                        {act === undefined || merged ? null : (
                          <OctantMenuItem disabled={closing} onClick={() => void closeOrReopen()}>
                            {closed ? `Reopen ${noun}` : `Close ${noun}`}
                          </OctantMenuItem>
                        )}
                      </OctantMenuPopup>
                    </OctantMenuPositioner>
                  </OctantMenuPortal>
                </OctantMenuRoot>
              )}
            </div>
          </div>

          {merge.confirmationOpen ? (
            <div
              aria-label={gitlab ? "Confirm merge request merge" : "Confirm pull-request merge"}
              className="code-pr-review__merge-confirmation octant-card pr-detail__notice"
              role="region"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !merge.pending) {
                  event.preventDefault();
                  event.stopPropagation();
                  merge.cancel();
                }
              }}
            >
              <strong>
                {MERGE_METHODS[merge.method]} · {reference}
              </strong>
              {mergeTarget}
              <p>{merge.confirmationText}</p>
              {skipNotice}
              {props.mergeNote === undefined ? null : <p>{props.mergeNote}</p>}
              <div className="code-pr-review__actions">
                <OctantButton
                  disabled={merge.pending}
                  onClick={merge.cancel}
                  ref={merge.cancelRef}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Cancel
                </OctantButton>
                <OctantButton
                  disabled={merge.pending || !merge.available}
                  onClick={merge.confirm}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  Confirm merge
                </OctantButton>
              </div>
            </div>
          ) : null}
          {merge.outcome === undefined ? null : (
            /* ui-boundary-exception: compact-status */
            <p
              className={`code-pr-review__merge-result code-pr-review__merge-result--${merge.outcome.status === "queued" ? "merged" : merge.outcome.status} pr-detail__notice`}
              ref={merge.resultRef}
              role={
                merge.outcome.status === "merged" || merge.outcome.status === "queued"
                  ? "status"
                  : "alert"
              }
              tabIndex={-1}
            >
              {mergeOutcomeCopy(merge.outcome, gitlab ? { number: detail.number } : undefined)}
            </p>
          )}
          {notice === undefined ? null : (
            /* ui-boundary-exception: compact-status */
            <p
              className={`code-pr-review__merge-result code-pr-review__merge-result--${notice.tone === "done" ? "merged" : "refused"} pr-detail__notice`}
              role={notice.tone === "done" ? "status" : "alert"}
            >
              {notice.text}
            </p>
          )}

          <div
            className="pr-detail__body"
            data-has-ask={showAskBar ? "true" : undefined}
            data-passing={passing || undefined}
            data-tab={tab}
          >
            <header className="pr-detail__head">
              <p className="pr-detail__kicker">
                <PullRequestStatePill state={detail.pullRequestState} />
                {githubUrl === undefined ? (
                  <span className="oct-meta">
                    {detail.baseRepository}{" "}
                    <span data-forge-state={detail.pullRequestState}>{reference}</span>
                  </span>
                ) : (
                  <a
                    className="pr-detail__ref"
                    href={githubUrl}
                    onClick={(event) => {
                      if (pullRequestActions !== undefined && guideTarget !== undefined) {
                        event.preventDefault();
                        pullRequestActions.openInSystemBrowser(guideTarget);
                      } else if (linkActions !== undefined) {
                        event.preventDefault();
                        linkActions.openExternal(githubUrl);
                      }
                    }}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {detail.baseRepository}{" "}
                    <span data-forge-state={detail.pullRequestState}>{reference}</span>
                    <ExternalLink aria-hidden="true" size={12} />
                  </a>
                )}
              </p>
              <h1 className="oct-page-title pr-detail__title" ref={merge.headingRef} tabIndex={-1}>
                {title}
              </h1>
              <div className="pr-detail__meta-strip">
                {detail.author.length === 0 ? null : (
                  <span className="pr-detail__author">
                    <span aria-hidden="true" className="pr-detail__initial">
                      {[...detail.author][0]?.toUpperCase()}
                    </span>
                    {detail.author}
                  </span>
                )}
                {props.updatedAt === undefined ? null : (
                  <span className="pr-detail__meta-sep">
                    updated {relativeTimeLabel(props.updatedAt)}
                  </span>
                )}
                {detail.headBranch.length === 0 && detail.baseBranch.length === 0 ? null : (
                  <span className="pr-detail__branches">
                    <GitBranch aria-hidden="true" size={16} />
                    {detail.headBranch.length === 0 ? null : (
                      <code aria-hidden="true">{detail.headBranch}</code>
                    )}
                    {detail.baseBranch.length === 0 || detail.headBranch.length === 0 ? null : (
                      <span aria-hidden="true">→</span>
                    )}
                    {detail.baseBranch.length === 0 ? null : (
                      <code aria-hidden="true">{detail.baseBranch}</code>
                    )}
                    <span className="sr-only">
                      {detail.headBranch} into {detail.baseBranch}
                    </span>
                  </span>
                )}
                {props.loadingDetails === true && detail.files.length === 0 ? null : (
                  <span className="pr-detail__diffsize">
                    <span>
                      {detail.files.length === 1 ? "1 file" : `${detail.files.length} files`}
                    </span>
                    <span className="pr-detail__delta">
                      <span data-tone="added">+{added}</span>
                      <span data-tone="removed">−{removed}</span>
                    </span>
                  </span>
                )}
              </div>
            </header>

            <aside aria-label="Pull request status" className="pr-detail__status">
              {gitlab ? (
                <p className="pr-detail__quiet pr-detail__forge-note" role="note">
                  {GITLAB_READ_ONLY}
                </p>
              ) : null}
              <section aria-label="Merge status" className="pr-detail__readiness">
                <h2>Merge status</h2>
                {merge.confirmationOpen ? null : skipNotice}
                <p className="pr-detail__line" data-tone={status.tone}>
                  {status.tone === "bad" ? (
                    <TriangleAlert aria-hidden="true" size={16} />
                  ) : status.tone === "good" ? (
                    <CircleCheck aria-hidden="true" size={16} />
                  ) : (
                    <Circle aria-hidden="true" size={16} />
                  )}
                  {status.text}
                </p>
                {waiting && props.loadingDetails !== true ? (
                  gitlab ? (
                    <p className="pr-detail__quiet" role="status">
                      {detail.freshness === "stale"
                        ? "This is the last detail read from GitLab and may be out of date."
                        : "Some sections could not be read from GitLab."}
                    </p>
                  ) : (
                    <p className="pr-detail__quiet" role="status">
                      Waiting on a fresh GitHub observation.
                      {detail.freshness === "stale"
                        ? " This is the last known GitHub metadata and may be out of date."
                        : " Some sections could not be fully observed."}
                    </p>
                  )
                ) : null}
                {checkSummary !== null && (tab === "summary" || showCheckList) ? (
                  <section aria-label="Checks">
                    {tab === "summary" ? checkSummary : <h3>Checks</h3>}
                    {showCheckList ? (
                      <ul className="pr-detail__list">
                        {shownChecks.map((check, index) => (
                          <li key={`${check.name}-${index}`}>
                            <CheckIcon state={check.state} />
                            <span className="pr-detail__name">{check.name}</span>
                            <span className="sr-only">{check.state}</span>
                            <PullRequestCheckDetailsLink check={check} />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {showCheckList && checks.length > CHECKS_SHOWN ? (
                      <OctantButton
                        variant="link"
                        size="sm"
                        className="pr-detail__link"
                        onClick={() => setAllChecks((all) => !all)}
                        type="button"
                      >
                        {allChecks ? "Show fewer" : "View all"}
                      </OctantButton>
                    ) : null}
                  </section>
                ) : null}

                <section aria-label="Reviews">
                  {stale("reviews") ? staleTag("reviews") : null}
                  {gitlab ? (
                    <p
                      className="pr-detail__line"
                      data-tone={reviewDecisionTone(detail.reviewDecision)}
                    >
                      {detail.reviewDecision === "approved" ? (
                        <CircleCheck aria-hidden="true" size={16} />
                      ) : detail.reviewDecision === "changes-requested" ? (
                        <TriangleAlert aria-hidden="true" size={16} />
                      ) : (
                        <Circle aria-hidden="true" size={16} />
                      )}
                      {reviewDecisionCopy(detail.reviewDecision)}
                    </p>
                  ) : reviewers.length === 0 ? (
                    <p className="pr-detail__quiet" role="status">
                      No reviews observed.
                    </p>
                  ) : (
                    <ul className="pr-detail__list">
                      {reviewers.map((review) => (
                        <li key={review.author}>
                          <CheckIcon
                            state={
                              review.state === "approved"
                                ? "success"
                                : review.state === "changes-requested"
                                  ? "failure"
                                  : "unknown"
                            }
                          />
                          <span className="pr-detail__name">
                            {review.author.length === 0 ? "Unknown reviewer" : review.author}
                          </span>
                          <OctantStatusChip
                            className="pr-detail__state"
                            tone={REVIEW_TONES[review.state]}
                          >
                            {REVIEW_WORDS[review.state]}
                          </OctantStatusChip>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {mergeAction === null ? null : (
                  <div className="pr-detail__merge">
                    {detail.baseBranch.length === 0 ? null : (
                      <span>
                        Merge into <code>{detail.baseBranch}</code>
                      </span>
                    )}
                    {mergeAction}
                    {actionsOff === undefined ? null : (
                      <p className="pr-detail__merge-reason" id={mergeReasonId}>
                        {actionsOff}
                      </p>
                    )}
                  </div>
                )}
              </section>

              {props.stackSection}

              {/* The count names the section, so it is said once, as its head:
                  the same head as Automatic actions and Description. */}
              <section aria-label="Comments" className="pr-detail__group">
                <p className="pr-detail__comments">
                  <OctantButton
                    variant="link"
                    size="sm"
                    className="pr-detail__link"
                    onClick={() => setTab("timeline")}
                    type="button"
                  >
                    <span className="pr-detail__section-head">
                      {detail.comments.length === 0
                        ? "No comments"
                        : detail.comments.length === 1
                          ? "1 comment"
                          : `${detail.comments.length} comments`}
                    </span>
                  </OctantButton>
                  {stale("comments") ? staleTag("comments") : null}
                </p>
              </section>

              {props.linkedThreads.length === 0 ? null : (
                <section aria-label="Linked threads" className="pr-detail__group">
                  <Link aria-hidden="true" className="pr-detail__fact-icon" size={16} />
                  <h2 className="oct-nav-group">Linked threads</h2>
                  <ul className="pr-detail__list">
                    {props.linkedThreads.map((thread) => (
                      <li key={String(thread.threadId)}>
                        {props.onOpenLinkedThread === undefined ? (
                          <span className="pr-detail__name">{thread.title}</span>
                        ) : (
                          <OctantButton
                            variant="link"
                            size="sm"
                            className="pr-detail__link pr-detail__name"
                            onClick={() => props.onOpenLinkedThread?.(thread)}
                            title="Open linked thread"
                            type="button"
                          >
                            {thread.title}
                          </OctantButton>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {props.switches === undefined ? null : (
                <PullRequestSwitches
                  compact
                  detail={detail}
                  freshness={props.freshness}
                  {...(gitlab ? { forge: "gitlab" as const } : {})}
                  linkedThreads={props.linkedThreads}
                  mergeMethod={merge.method}
                  switches={props.switches}
                  {...(props.onMergeWhenReady === undefined
                    ? {}
                    : { onMergeWhenReady: props.onMergeWhenReady })}
                  {...(props.onAutoFix === undefined ? {} : { onAutoFix: props.onAutoFix })}
                  {...(props.pullRequestReviewClient === undefined
                    ? {}
                    : { pullRequestReviewClient: props.pullRequestReviewClient })}
                  {...(props.pullRequestTarget === undefined
                    ? {}
                    : { pullRequestTarget: props.pullRequestTarget })}
                />
              )}

              {/* A fresh read is said once, by the page header's "Updated" line;
                only a failed or missing read speaks here. */}
              {props.freshness.status === "fresh" && !sidePanel ? null : (
                <p className="pr-detail__quiet" role="status">
                  {gitlab ? gitlabFreshnessCopy(props.freshness) : freshnessCopy(props.freshness)}
                </p>
              )}
            </aside>

            <div className="pr-detail__content">
              <OctantTabsPanel className="pr-detail__panel" keepMounted value="summary">
                {stale("description") ? staleTag("description") : null}
                <PullRequestDescriptionRedraft review={props}>
                  {detail.description.length === 0 ? (
                    props.loadingDetails === true ? (
                      <div
                        aria-label="Loading pull request description"
                        className="pr-detail__placeholders"
                        role="status"
                      >
                        <span className="pr-detail__placeholder" style={{ width: "86%" }} />
                        <span className="pr-detail__placeholder" style={{ width: "94%" }} />
                        <span className="pr-detail__placeholder" style={{ width: "68%" }} />
                      </div>
                    ) : (
                      <p className="pr-detail__quiet" role="status">
                        No description provided.
                      </p>
                    )
                  ) : (
                    <>
                      <OctantButton
                        aria-controls={descriptionId}
                        aria-expanded={descriptionOpen}
                        className="pr-detail__disclosure"
                        onClick={() => setDescriptionOpen((open) => !open)}
                        size="sm"
                        type="button"
                        variant="link"
                      >
                        <ChevronRight aria-hidden="true" size={12} />
                        <span className="pr-detail__section-head">Description</span>
                      </OctantButton>
                      <div id={descriptionId}>
                        {descriptionOpen ? (
                          <PullRequestMarkdown
                            body={detail.description}
                            className="pr-detail__prose"
                          />
                        ) : null}
                      </div>
                    </>
                  )}
                </PullRequestDescriptionRedraft>
              </OctantTabsPanel>

              {/* Kept mounted while hidden so unsent line notes survive tab switches. */}
              <OctantTabsPanel className="pr-detail__panel" keepMounted value="changes">
                <Block
                  label={`Commits (${detail.commits.length})`}
                  stale={stale("commits") ? staleTag("commits") : undefined}
                >
                  {detail.commits.length === 0 ? (
                    <p className="pr-detail__quiet" role="status">
                      No commits observed.
                    </p>
                  ) : (
                    <ul className="pr-detail__rows">
                      {detail.commits.map((commit) => (
                        <li key={commit.oid}>
                          <code>{commit.oid.slice(0, 7)}</code>
                          <span className="pr-detail__name">{commit.messageHeadline}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Block>
                <Block
                  label={`Changed files (${detail.files.length})`}
                  stale={stale("files") ? staleTag("files") : undefined}
                >
                  {detail.files.length === 0 ? (
                    <p className="pr-detail__quiet" role="status">
                      No changed files observed.
                    </p>
                  ) : // Mounted with Changes open only: the panel stays in the tree on
                  // the other tabs, and Viewed asks GitHub as soon as it mounts.
                  guideClient === undefined || guideTarget === undefined || tab !== "changes" ? (
                    <ChangedFiles files={detail.files} />
                  ) : (
                    <Suspense fallback={<ChangedFiles files={detail.files} />}>
                      <PullRequestViewedFiles
                        client={guideClient}
                        files={detail.files}
                        headSha={detail.headSha}
                        target={guideTarget}
                      />
                    </Suspense>
                  )}
                </Block>
                <Block label="Diff" stale={stale("diff") ? staleTag("diff") : undefined}>
                  <PullRequestDiffWithNotes
                    diff={detail.diff}
                    diffTruncated={detail.diffTruncated}
                    emptyClassName="pr-detail__quiet"
                    linkedThreads={props.linkedThreads}
                    noticeClassName="pr-detail__quiet"
                    {...(props.forge === undefined ? {} : { forge: props.forge })}
                    {...(props.onAct === undefined ||
                    detail.pullRequestState === "closed" ||
                    detail.pullRequestState === "merged" ||
                    detail.headSha === ""
                      ? {}
                      : {
                          githubDrafts: {
                            ...(props.forge === undefined ? {} : { forge: props.forge }),
                            headSha: detail.headSha,
                            count: lineDrafts.drafts.filter(
                              (draft) => draft.headSha === detail.headSha,
                            ).length,
                            onAdd: lineDrafts.add,
                          },
                        })}
                    {...(requestedFile === undefined ? {} : { requestedFile })}
                    {...(props.onSendLineNotes === undefined
                      ? {}
                      : { onSendLineNotes: props.onSendLineNotes })}
                  />
                </Block>
              </OctantTabsPanel>

              {guideClient === undefined || guideTarget === undefined ? null : (
                <OctantTabsPanel className="pr-detail__panel" value="guide">
                  <Suspense
                    fallback={
                      <p className="pr-detail__quiet" role="status">
                        Reading the guide…
                      </p>
                    }
                  >
                    <PullRequestGuideTab
                      client={guideClient}
                      headSha={detail.headSha}
                      onOpenAnchor={(anchor) => {
                        setRequestedFile({ path: String(anchor.path) });
                        setTab("changes");
                      }}
                      target={guideTarget}
                      writable={
                        detail.pullRequestState !== "closed" && detail.pullRequestState !== "merged"
                      }
                    />
                  </Suspense>
                </OctantTabsPanel>
              )}

              {/* Kept mounted while hidden: it holds the comment and review drafts,
                and leaving the tab unmounted them and lost what the person typed. */}
              <OctantTabsPanel className="pr-detail__panel" keepMounted value="timeline">
                {detail.reviews.length === 0 && detail.comments.length === 0 ? (
                  <p className="pr-detail__quiet" role="status">
                    No reviews or comments yet.
                  </p>
                ) : (
                  <ol className="pr-detail__timeline">
                    {detail.reviews.map((review, index) => {
                      const author =
                        review.author.length === 0 ? "Unknown reviewer" : review.author;
                      const collapseOlder = activityCount > 4 && index < activityCount - 2;
                      return (
                        <PullRequestTimelineEntry
                          author={author}
                          badge={
                            <OctantStatusChip
                              className="pr-detail__state"
                              tone={REVIEW_TONES[review.state]}
                            >
                              {REVIEW_WORDS[review.state]}
                            </OctantStatusChip>
                          }
                          body={review.body}
                          defaultOpen={!collapseOlder}
                          key={`review-${review.author}-${index}`}
                          nodeTone={
                            review.state === "approved"
                              ? "good"
                              : review.state === "changes-requested"
                                ? "bad"
                                : "quiet"
                          }
                        />
                      );
                    })}
                    {detail.comments.map((comment, index) => {
                      const author =
                        comment.author.length === 0 ? "Unknown author" : comment.author;
                      const overallIndex = detail.reviews.length + index;
                      const collapseOlder = activityCount > 4 && overallIndex < activityCount - 2;
                      return (
                        <PullRequestTimelineEntry
                          author={author}
                          badge={
                            <OctantStatusChip className="pr-detail__state" tone="neutral">
                              Commented
                            </OctantStatusChip>
                          }
                          body={comment.body}
                          defaultOpen={!collapseOlder}
                          key={`comment-${comment.author}-${index}`}
                          nodeTone="quiet"
                        />
                      );
                    })}
                  </ol>
                )}
                {props.onLoadActionContext === undefined || props.onAct === undefined ? null : (
                  <ProjectPullRequestActions
                    {...(props.forge === undefined ? {} : { forge: props.forge })}
                    headSha={detail.headSha}
                    layout="timeline"
                    lineDrafts={{
                      drafts: lineDrafts.drafts,
                      onRemove: lineDrafts.remove,
                      onSent: lineDrafts.removeSent,
                    }}
                    loadContext={props.onLoadActionContext}
                    onActionsOff={setActionsOff}
                    onAct={props.onAct}
                    pullRequestState={detail.pullRequestState}
                    {...(props.onRefresh === undefined ? {} : { onChanged: props.onRefresh })}
                  />
                )}
              </OctantTabsPanel>
            </div>
          </div>
        </OctantTabs>
        {showAskBar ? (
          <div className="pr-detail__ask">
            <form className="pr-detail__ask-form" noValidate onSubmit={submitAsk}>
              <MessageSquare aria-hidden="true" className="pr-detail__ask-icon" size={16} />
              <OctantInput
                aria-label="Ask about this pull request"
                className="pr-detail__ask-input"
                onChange={(event) => setAskDraft(event.currentTarget.value)}
                placeholder={`Ask about #${String(detail.number)}…`}
                unstyled
                value={askDraft}
              />
              <OctantButton
                aria-label="Send pull request question"
                disabled={askDraft.trim().length === 0}
                size="icon-sm"
                type="submit"
                variant="default"
              >
                <ArrowUp aria-hidden="true" size={16} />
              </OctantButton>
            </form>
          </div>
        ) : null}
      </section>
    </PullRequestImageGalleryProvider>
  );
}

const GITLAB_READ_ONLY = "The reviewer and the Guide do not run on GitLab.";

/**
 * A GitLab merge request's line drafts are kept apart from a GitHub pull
 * request's with the same path and number, and from the same path on another
 * GitLab address, so a draft is never sent to the wrong one.
 */
function gitlabLineDraftsKey(url: string, repository: string, number: number): string {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    host = "";
  }
  return pullRequestLineDraftsKey(`gitlab:${host}/${repository}`, number);
}

/** GitLab's own review decision, in words, as the merge request's reviews stand. */
function reviewDecisionCopy(
  decision: CodeProjectPullRequestDetailObserved["reviewDecision"],
): string {
  if (decision === "approved") return "Approved";
  if (decision === "changes-requested") return "Changes requested";
  if (decision === "pending") return "Review pending";
  if (decision === "none") return "No review requested";
  return "The review decision could not be read.";
}

function reviewDecisionTone(
  decision: CodeProjectPullRequestDetailObserved["reviewDecision"],
): "good" | "bad" | "quiet" {
  if (decision === "approved") return "good";
  if (decision === "changes-requested") return "bad";
  return "quiet";
}

function GitlabStaleTag(props: { readonly section: string }) {
  return (
    <span className="code-pr-review__stale" role="note">
      Stale · {props.section} could not be read from GitLab
    </span>
  );
}

/** When GitLab was last read; GitLab merge requests refresh only when asked. */
function gitlabFreshnessCopy(freshness: CodeProjectPullRequestFreshness): string {
  if (freshness.status === "empty") return "Not read from GitLab yet. Refresh to read it.";
  const last =
    freshness.lastSuccessfulRefreshAt === undefined
      ? ""
      : ` Last read ${relativeTimeLabel(freshness.lastSuccessfulRefreshAt)}.`;
  if (freshness.status === "fresh") return `Read from GitLab.${last}`;
  return `The last read from GitLab failed.${last}`;
}

function PullRequestTimelineEntry(props: {
  readonly author: string;
  readonly badge: ReactNode;
  readonly body: string;
  readonly defaultOpen: boolean;
  readonly nodeTone: "good" | "bad" | "quiet";
}) {
  const [open, setOpen] = useState(props.defaultOpen);
  const initial = [...props.author][0]?.toUpperCase() ?? "?";
  const hasBody = props.body.trim().length > 0;
  const preview = !open && hasBody ? firstPlainLine(props.body) : "";
  return (
    <li className="pr-detail__timeline-item">
      <span aria-hidden="true" className="pr-detail__timeline-dot" data-tone={props.nodeTone} />
      {hasBody ? (
        <OctantCollapsible
          chevron="end"
          chevronSize={12}
          className="pr-comment"
          onToggle={(event) => setOpen(event.currentTarget.open)}
          open={open}
          summary={
            <span className="pr-comment__head">
              <span aria-hidden="true" className="pr-comment__avatar">
                {initial}
              </span>
              <strong className="pr-comment__author">{props.author}</strong>
              {props.badge}
              <ReviewFindingBadge body={props.body} />
              {preview.length === 0 ? null : <span className="pr-comment__preview">{preview}</span>}
            </span>
          }
          summaryClassName="pr-comment__trigger"
        >
          <div className="pr-comment__body">
            <PullRequestMarkdown body={props.body} className="pr-detail__prose" />
          </div>
        </OctantCollapsible>
      ) : (
        <p className="pr-detail__who">
          <span aria-hidden="true" className="pr-comment__avatar">
            {initial}
          </span>
          <strong className="pr-comment__author">{props.author}</strong>
          {props.badge}
        </p>
      )}
    </li>
  );
}

function ChangedFiles(props: { readonly files: CodeProjectPullRequestDetailObserved["files"] }) {
  const display = useDiffDisplay();
  return (
    <ul className="pr-detail__rows">
      {props.files.map((file) => (
        <li key={file.path}>
          <span className="pr-detail__name">{display.text(file.path)}</span>
          <span className="pr-detail__delta">
            <span data-tone="added">+{file.additions}</span>
            <span data-tone="removed">−{file.deletions}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Block(props: {
  readonly label: string;
  /** The section's stale note, when it could not be read this time. */
  readonly stale: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={props.label} className="pr-detail__block">
      <h2 className="oct-nav-group">
        {props.label} {props.stale}
      </h2>
      {props.children}
    </section>
  );
}
