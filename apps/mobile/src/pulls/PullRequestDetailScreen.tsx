import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { ForgeLinkMenu } from "../ui/ForgeLinkMenu";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { forgeLink } from "../ui/forgeLink";
import { Icon } from "../ui/Icon";
import { Text, TextInput } from "../ui/Text";
import {
  actOnMobilePullRequest,
  listMobilePullRequests,
  loadMobilePullRequestDetail,
  mobilePullRequestTestSkips,
  parseMobileUnifiedDiff,
  readMobilePullRequestActionContext,
  readMobileForgeAccounts,
  readMobilePullRequestSwitches,
  rebaseMobilePullRequestStack,
  setMobilePullRequestBabysit,
  startMobilePullRequestImplementationThread,
  type MobileDiffFile,
  type MobileInboxRow,
  type MobilePullRequestActionContextRead,
} from "@octant/client-runtime";
import { loadMobilePullRequestGuide } from "@octant/client-runtime/pull-request-guide-client";
import {
  decodeProjectId,
  MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS,
  MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE,
  type CodeProjectPullRequestActionCommand,
  type CodeProjectPullRequestAutoFixState,
  type CodeProjectPullRequestDetailObserved,
  type CodeProjectPullRequestDetailView,
  type CodeProjectPullRequestMergeMethod,
  type CodeProjectPullRequestRow,
  type CodePullRequestReactionContent,
} from "@octant/contracts";
import type { PullRequestGuideView } from "@octant/contracts/pull-request-guide";
import { hasGitlabQuickActionLine } from "@octant/domain/gitlab-quick-actions";

import { MOBILE_COPY } from "../copy";
import { fonts, radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { useNewThread } from "../inbox/NewThreadContext";
import { pullRequestRef } from "../inbox/keptPages";
import { relativeTimeLabel } from "../hosts/accessActivityPresentation";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import type { MobilePullRequestRouteParams, PullRequestDetailTab } from "../navigation/routes";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { StageHeaderBar, type StageBarControls } from "../navigation/StageHeaderBar";
import { diffstatMarks, diffstatText, numberedDiffLines } from "../panes/threadPanesPresentation";
import {
  gitlabMergeAvailable,
  mergeConfirmationCopy,
  stackMergeConfirmationCopy,
  testSkipNotice,
} from "../review/pullRequestMergePresentation";
import { usePullRequestMerge } from "../review/usePullRequestMerge";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { KeyboardScroll } from "../ui/KeyboardScroll";
import { ForgeStatePill } from "../ui/ForgeStatePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { pullRequestStateInk, STATUS_GLYPH_ICONS, forgeStatusInk } from "../ui/statusPresentation";
import { SegmentedControl } from "../ui/SegmentedControl";
import {
  UnifiedDiff,
  type DiffLineCommentTarget,
  type DraftDiffLineComment,
} from "../ui/UnifiedDiff";
import { nextLineId, reviewScope, type ReviewDraft, type ReviewScope } from "./reviewDrafts";
import { useReviewDraft } from "./useReviewDraft";
import { ChangedFilePager } from "./ChangedFilePager";
import { PullRequestGuideSection } from "./PullRequestGuideSection";
import { PullRequestChecksDonut } from "./PullRequestChecksDonut";
import {
  FailedChecksButton,
  openExternalCheckUrl,
  PullRequestChecksSheet,
} from "./PullRequestChecksSheet";
import { PullRequestMarkdown } from "./PullRequestMarkdownView";
import { PullRequestReactionsRow } from "./PullRequestReactionsRow";
import {
  babysitStatusLabel,
  hasFullForgeAccess,
  hostHealthIsStale,
  pullRequestActionContextCopy,
  pullRequestActionRefusalCopy,
  pullRequestBadges,
  pullRequestChecks,
  pullRequestKey,
  mobilePullRequestTarget,
  pullRequestNumber,
  PULL_REQUEST_CHECK,
  pullRequestReviewTone,
  pullRequestMergeWhenReadyOn,
  pullRequestMergeability,
  pullRequestReview,
  pullRequestStackForRow,
  pullRequestStateChip,
  pullRequestStateMark,
  pullRequestFolderThreadRefusalCopy,
} from "./pullRequestPresentation";
import { splitDescriptionWithTasks, toggleDescriptionTaskItem } from "./pullRequestTaskList";
import { useTextScale } from "../ui/textSizes";
import { t, tShared } from "../language/translate";

function withoutAutoMerge(row: CodeProjectPullRequestRow): CodeProjectPullRequestRow {
  const { merging: _merging, ...rest } = row;
  return rest;
}

/** A pull request the computer just merged: no Merge, nothing on its way. */
export function mergedRow(row: CodeProjectPullRequestRow): CodeProjectPullRequestRow {
  const { merging: _merging, ...rest } = row;
  return { ...rest, state: "merged" };
}

const REVIEW_WORD: Readonly<
  Record<CodeProjectPullRequestDetailObserved["reviews"][number]["state"], string>
> = {
  approved: t("Approved"),
  "changes-requested": t("Changes requested"),
  commented: t("Commented"),
  dismissed: t("Dismissed"),
  pending: t("Pending"),
  unknown: t("Unknown"),
};

const MERGE_METHODS: ReadonlyArray<{
  readonly id: CodeProjectPullRequestMergeMethod;
  readonly label: string;
}> = [
  { id: "squash", label: MOBILE_COPY.pullRequestMethodSquash },
  { id: "merge", label: MOBILE_COPY.pullRequestMethodMerge },
  { id: "rebase", label: MOBILE_COPY.pullRequestMethodRebase },
];

const HEAD_CHECK_INTERVAL_MS = 30_000;
const RUNNING_GUIDE_REFRESH_MS = 3_000;

const DETAIL_TABS: ReadonlyArray<{
  readonly id: PullRequestDetailTab;
  readonly label: string;
  readonly spoken?: string;
}> = [
  { id: "overview", label: MOBILE_COPY.pullRequestTabOverview },
  { id: "changes", label: MOBILE_COPY.pullRequestTabChanges },
  {
    id: "conversation",
    label: MOBILE_COPY.pullRequestTabConversation,
    spoken: MOBILE_COPY.pullRequestSectionConversation,
  },
  { id: "guide", label: MOBILE_COPY.pullRequestTabGuide },
];

const REVIEW_ACTIONS = {
  "review-comment": {
    label: MOBILE_COPY.pullRequestSubmitCommentReview,
    done: t("Submitted review comments."),
  },
  approve: { label: MOBILE_COPY.pullRequestApprove, done: t("Approved the pull request.") },
  "request-changes": {
    label: MOBILE_COPY.pullRequestRequestChanges,
    done: t("Requested changes."),
  },
} as const;

type ReviewKind = keyof typeof REVIEW_ACTIONS;

interface PullRequestEditSnapshot {
  readonly baseTitle: string;
  readonly baseBody: string;
  readonly expectedBodySha256?: string;
  readonly expectedUpdatedAt?: string;
}

function diffTargetText(
  file: MobileDiffFile | undefined,
  side: "LEFT" | "RIGHT",
  line: number,
): string | undefined {
  if (file === undefined) return undefined;
  for (const entry of numberedDiffLines(file.lines)) {
    if (side === "LEFT" && entry.kind === "removed" && entry.oldNumber === line) {
      return entry.text;
    }
    if (
      side === "RIGHT" &&
      (entry.kind === "added" || entry.kind === "context") &&
      entry.newNumber === line
    ) {
      return entry.text;
    }
  }
  return undefined;
}

function stateFromDetail(detail: CodeProjectPullRequestDetailObserved): {
  readonly state: CodeProjectPullRequestRow["state"];
  readonly draft: boolean;
} {
  if (detail.pullRequestState === "draft") return { state: "open", draft: true };
  return { state: detail.pullRequestState, draft: false };
}

/**
 * Full pull request page shared between the Pull requests tab and a thread's
 * linked pull request: overview with markdown description and task list,
 * checks, stack + Merge stack, linked threads + Start a checkout thread, Babysit,
 * Merge / Merge when ready, changed files in the phone's native diff view,
 * commits, conversation timeline, and the person's review/comment/close/label
 * actions.
 */
interface PullRequestDetailProps {
  readonly pullRequest: MobilePullRequestRouteParams;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onOpenPullRequest?: ((params: MobilePullRequestRouteParams) => void) | undefined;
  /** When at the root of the iPad/tablet workbench stage, draws the quiet stage header bar. */
  readonly stageBar?: StageBarControls | undefined;
}

export function PullRequestDetailScreen(props: PullRequestDetailProps) {
  const { hosts } = useMobileSession();
  const host = hosts.find((entry) => entry.hostId === props.pullRequest.hostId);
  const scope = useMemo(
    () => host && reviewScope(host, props.pullRequest),
    [host, props.pullRequest],
  );
  if (!scope) return <ScreenHeader title={t("Computer unavailable")} />;
  return <PullRequestDetail key={JSON.stringify(scope)} {...props} scope={scope} />;
}

function PullRequestDetail(props: PullRequestDetailProps & { readonly scope: ReviewScope }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const codeScale = useTextScale("code");
  const { health, transportForHost } = useMobileSession();
  const {
    rows: threadRows,
    refresh: refreshThreads,
    keptPages,
    reviewDrafts,
    lastStanding,
  } = useMobileThreads();
  const { startCheckoutThreadFromPullRequest } = useNewThread();
  const { hostId, target: switchTarget } = props.pullRequest;
  const transport = transportForHost(hostId);
  const prIdentity = `${hostId}:${pullRequestRef(switchTarget)}`;
  const gitlab = switchTarget.forge === "gitlab";
  const numberLabel = pullRequestNumber(switchTarget);
  const noun = gitlab ? t("merge request") : t("pull request");
  const repository = `${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`;
  const accountAccess = hasFullForgeAccess(lastStanding(hostId));
  const mayAct = !gitlab || accountAccess;
  const healthStale = transport === undefined || hostHealthIsStale(hostId, health);
  const [snapshotStale, setSnapshotStale] = useState(props.pullRequest.hostStale === true);
  const snapshotStaleRef = useRef(snapshotStale);
  snapshotStaleRef.current = snapshotStale;

  const [row, setRow] = useState<CodeProjectPullRequestRow | undefined>(props.pullRequest.row);
  const [siblingRows, setSiblingRows] = useState<ReadonlyArray<CodeProjectPullRequestRow>>(
    props.pullRequest.siblingRows ?? [],
  );
  const [detailView, setDetailView] = useState<CodeProjectPullRequestDetailView | undefined>();
  // What is drawn now, read where a state updater's timing cannot be relied on.
  const detailViewNow = useRef(detailView);
  detailViewNow.current = detailView;
  // When the detail on screen is the page saved on this phone, read last at this time.
  const [savedAt, setSavedAt] = useState<string | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [refreshing, setRefreshing] = useState(false);
  const [pendingNewHeadSha, setPendingNewHeadSha] = useState<string | undefined>();
  const [fileFocus, setFileFocus] = useState<"withSidebar" | "alone">();
  const [actionContext, setActionContext] = useState<
    MobilePullRequestActionContextRead | undefined
  >();
  const hostStale = healthStale || snapshotStale;
  const observed = detailView?.detail.state === "observed" ? detailView.detail : undefined;
  const actionContextCurrent =
    mayAct &&
    !hostStale &&
    !detailLoading &&
    !refreshing &&
    actionContext?.status === "read" &&
    observed?.freshness === "fresh";
  const {
    ready: draftsReady,
    draft,
    change,
    pageScroll,
    tab,
    setTab,
    openedDiffPath,
    setOpenedDiffPath,
    setReply,
    reviewed,
    visibleFiles,
    toggleReviewed,
    read: readDraft,
  } = useReviewDraft(
    reviewDrafts,
    props.scope,
    observed,
    props.pullRequest.initialTab,
    actionContextCurrent,
  );
  const { comment: commentDraft, lines: draftLineComments, editor: editingLineTarget } = draft;
  const lineCommentDraft = editingLineTarget?.body ?? "";
  const reviewNote = draft.note?.body ?? "";

  const [guideView, setGuideView] = useState<PullRequestGuideView | undefined>();
  const [guideLoading, setGuideLoading] = useState(false);
  const [guideError, setGuideError] = useState<string | undefined>();

  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<
    { readonly tone: "done" | "refused"; readonly text: string } | undefined
  >();
  const [reviewPreview, setReviewPreview] = useState<{
    readonly kind: ReviewKind;
    readonly headSha: string;
    readonly actor: string | undefined;
  }>();
  const [activeLogin, setActiveLogin] = useState<string>();
  const [labelsExpanded, setLabelsExpanded] = useState(false);

  const [reviewersExpanded, setReviewersExpanded] = useState(false);
  const [reviewerInput, setReviewerInput] = useState("");

  const [editSnapshot, setEditSnapshot] = useState<PullRequestEditSnapshot | undefined>();
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const editOpen = editSnapshot !== undefined;

  const [folderThreadBusy, setFolderThreadBusy] = useState(false);
  const [folderThreadNotice, setFolderThreadNotice] = useState<string | undefined>();
  const [checksSheetOpen, setChecksSheetOpen] = useState(false);
  const [rebaseBusy, setRebaseBusy] = useState(false);
  const [rebaseNotice, setRebaseNotice] = useState<
    { readonly tone: "done" | "refused"; readonly text: string } | undefined
  >();

  const [autoFix, setAutoFix] = useState<CodeProjectPullRequestAutoFixState>();
  const [babysitBusy, setBabysitBusy] = useState(false);
  const [babysitNotice, setBabysitNotice] = useState<string>();
  const [mergeWhenReadyConfirmed, setMergeWhenReadyOn] = useState<boolean>();
  const [mergeWhenReadyRead, setMergeWhenReadyRead] = useState(false);
  const loadGeneration = useRef(0);
  const loadedHeadShaRef = useRef("");

  const loadGuide = useCallback(
    async (baseRepository: string, number: number, headSha: string | undefined, run: number) => {
      if (transport === undefined) return;
      setGuideLoading(true);
      try {
        const nextGuide = await loadMobilePullRequestGuide({
          transport,
          target: { projectId: switchTarget.projectId, baseRepository, number },
          ...(headSha !== undefined && headSha.length > 0 ? { headSha } : {}),
        });
        if (loadGeneration.current !== run) return;
        setGuideView(nextGuide);
        setGuideError(undefined);
      } catch (caught) {
        if (loadGeneration.current !== run) return;
        setGuideError(
          caught instanceof Error ? caught.message : t("The review guide is unavailable."),
        );
      } finally {
        if (loadGeneration.current === run) setGuideLoading(false);
      }
    },
    [switchTarget.projectId, transport],
  );

  // A Project can move to a different GitLab installation with the same path,
  // number and even head SHA. Never carry this review to the new address.
  const acceptsDetail = useCallback(
    (view: CodeProjectPullRequestDetailView) => {
      if (!gitlab || view.detail.state !== "observed") return true;
      const previous = detailViewNow.current?.detail;
      if (
        new URL(view.detail.url).host.toLowerCase() === props.scope.forgeHost &&
        (previous?.state !== "observed" || previous.url === view.detail.url)
      )
        return true;
      snapshotStaleRef.current = true;
      setSnapshotStale(true);
      detailViewNow.current = undefined;
      setDetailView(undefined);
      setActionContext(undefined);
      setDetailError(
        t("The GitLab address changed. Return to Pull requests and open the merge request again."),
      );
      return false;
    },
    [gitlab, props.scope.forgeHost],
  );

  // The page saved on this phone stands in for a detail the computer cannot give.
  const showSavedPage = useCallback(async () => {
    if (keptPages === undefined) return;
    const kept = await keptPages.pullRequestPage(hostId, pullRequestRef(switchTarget));
    if (kept === undefined) return;
    if (detailViewNow.current !== undefined) return;
    // After an offline restart the saved list has no Project addresses.
    // The sealed page can still be read. Live reads must match the route.
    if (props.scope.forgeHost && !acceptsDetail(kept.page.view)) return;
    detailViewNow.current = kept.page.view;
    snapshotStaleRef.current = true;
    setDetailView(kept.page.view);
    setSnapshotStale(true);
    setSavedAt(kept.savedAt);
    setDetailError(undefined);
  }, [acceptsDetail, hostId, keptPages, props.scope.forgeHost, switchTarget]);

  useEffect(() => {
    if (transport === undefined) void showSavedPage();
  }, [showSavedPage, transport]);

  const loadAll = useCallback(
    async (refresh: boolean) => {
      if (transport === undefined) return;
      const run = (loadGeneration.current += 1);
      if (refresh) setRefreshing(true);
      else setDetailLoading(true);
      setDetailError(undefined);
      try {
        let detailRead = await loadMobilePullRequestDetail(transport, switchTarget, { refresh });
        // A first visit may have no cached detail.
        if (
          !refresh &&
          detailRead.status === "ready" &&
          detailRead.view.detail.state === "empty" &&
          !healthStale &&
          !snapshotStaleRef.current
        ) {
          detailRead = await loadMobilePullRequestDetail(transport, switchTarget, {
            refresh: true,
          });
        }
        if (loadGeneration.current !== run) return;
        if (detailRead.status === "ready") {
          if (!acceptsDetail(detailRead.view)) return;
          detailViewNow.current = detailRead.view;
          setDetailView(detailRead.view);
          setSavedAt(undefined);
          setDetailError(undefined);
          if (detailRead.view.detail.state === "observed") {
            loadedHeadShaRef.current = detailRead.view.detail.headSha;
            setPendingNewHeadSha(undefined);
            if (!gitlab)
              void loadGuide(
                detailRead.view.detail.baseRepository,
                detailRead.view.detail.number,
                detailRead.view.detail.headSha,
                run,
              );
          }
        } else {
          setDetailError(detailRead.message);
          // The saved page stands in only for a computer out of reach; one that
          // answered and refused leaves no page of this pull request behind.
          if (detailRead.status === "unavailable") void showSavedPage();
          else {
            reviewDrafts.forget(props.scope);
            void keptPages?.forgetPullRequestPage(hostId, pullRequestRef(switchTarget));
          }
        }

        const listRead = await listMobilePullRequests(transport, { refresh, forges: ["gitlab"] });
        if (loadGeneration.current !== run) return;
        let matched: CodeProjectPullRequestRow | undefined;
        if (listRead.status === "ready") {
          setSiblingRows(listRead.rows);
          matched = listRead.rows.find(
            (entry) => pullRequestKey({ hostId, row: entry }) === prIdentity,
          );
          if (matched !== undefined) setRow(matched);
        }
        if (detailRead.status === "ready" && detailRead.view.detail.state === "observed") {
          const kept = matched ?? props.pullRequest.row;
          void keptPages?.notePullRequestPage(hostId, pullRequestRef(switchTarget), {
            view: detailRead.view,
            ...(kept === undefined ? {} : { row: kept }),
          });
        }

        const detailFresh =
          detailRead.status === "ready" && detailRead.view.freshness.status === "fresh";
        const detailFailedOrStale =
          detailRead.status !== "ready" || detailRead.view.freshness.status === "stale";
        const listFresh = listRead.status === "ready" && listRead.freshness.status !== "stale";
        const listFailedOrStale =
          listRead.status === "unavailable" ||
          (listRead.status === "ready" && listRead.freshness.status === "stale");

        let nextSnapshotStale = snapshotStaleRef.current;
        if (detailFailedOrStale || listFailedOrStale) {
          nextSnapshotStale = true;
        } else if (refresh && !healthStale && detailFresh && listFresh) {
          nextSnapshotStale = false;
        }
        if (nextSnapshotStale !== snapshotStaleRef.current) {
          snapshotStaleRef.current = nextSnapshotStale;
          setSnapshotStale(nextSnapshotStale);
        }

        const effectiveStale = healthStale || nextSnapshotStale;
        const [switches, contextRead, accounts] = await Promise.all([
          readMobilePullRequestSwitches(transport, switchTarget),
          effectiveStale || !mayAct
            ? Promise.resolve(undefined)
            : readMobilePullRequestActionContext(transport, switchTarget),
          !accountAccess || effectiveStale ? [] : readMobileForgeAccounts(transport),
        ]);
        if (loadGeneration.current !== run) return;
        const reviewHost =
          detailRead.status === "ready" && detailRead.view.detail.state === "observed"
            ? forgeLink(detailRead.view.detail.url, true)?.host.toLowerCase()
            : undefined;
        const matchedAccounts = accounts.filter(
          (account) =>
            account.forge === (gitlab ? "gitlab" : "github") &&
            account.host.toLowerCase() === reviewHost &&
            reviewHost === props.scope.forgeHost,
        );
        setActiveLogin(matchedAccounts.length === 1 ? matchedAccounts[0]?.login : undefined);
        setAutoFix(switches?.autoFix);
        if (switches !== undefined) {
          setMergeWhenReadyRead(switches.mergeWhenReadyOn);
          if (gitlab && refresh && !effectiveStale && detailFresh) setMergeWhenReadyOn(undefined);
        }
        setActionContext(contextRead);
      } finally {
        if (loadGeneration.current === run) {
          setDetailLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      acceptsDetail,
      accountAccess,
      gitlab,
      mayAct,
      healthStale,
      hostId,
      keptPages,
      loadGuide,
      prIdentity,
      props.pullRequest.row,
      props.scope,
      reviewDrafts,
      showSavedPage,
      switchTarget,
      transport,
    ],
  );

  useEffect(() => {
    void loadAll(false);
    return () => {
      loadGeneration.current += 1;
    };
  }, [loadAll]);

  /**
   * Quietly checks whether the pull request's head commit has moved on the forge
   * without replacing the on-screen diff or clearing unsent drafts.
   */
  const checkForNewCommits = useCallback(async () => {
    if (transport === undefined || healthStale || snapshotStaleRef.current) return;
    const currentHead = loadedHeadShaRef.current;
    if (currentHead.length === 0) return;
    const run = loadGeneration.current;
    const probe = await loadMobilePullRequestDetail(transport, switchTarget, { refresh: true });
    if (loadGeneration.current !== run) return;
    if (
      probe.status === "ready" &&
      acceptsDetail(probe.view) &&
      probe.view.detail.state === "observed" &&
      probe.view.detail.headSha.length > 0 &&
      probe.view.detail.headSha !== currentHead
    ) {
      setPendingNewHeadSha(probe.view.detail.headSha);
    }
  }, [acceptsDetail, healthStale, switchTarget, transport]);

  useEffect(() => {
    if (transport === undefined || hostStale) return;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const timer = setInterval(() => {
      if (isActive()) void checkForNewCommits();
    }, HEAD_CHECK_INTERVAL_MS);
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (nextState) => {
            if (nextState === "active") void checkForNewCommits();
          })
        : undefined;
    return () => {
      clearInterval(timer);
      subscription?.remove();
    };
  }, [checkForNewCommits, hostStale, transport]);

  const guideRunning = guideView?.running === true;
  useEffect(() => {
    if (!guideRunning || tab !== "guide" || observed === undefined || transport === undefined) {
      return;
    }
    const run = loadGeneration.current;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const poll = () => {
      if (!isActive()) return;
      void loadGuide(observed.baseRepository, observed.number, observed.headSha, run);
    };
    let timer: ReturnType<typeof setTimeout> | undefined = isActive()
      ? setTimeout(poll, RUNNING_GUIDE_REFRESH_MS)
      : undefined;
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (nextState) => {
            if (nextState === "active") {
              clearTimeout(timer);
              poll();
            } else {
              clearTimeout(timer);
              timer = undefined;
            }
          })
        : undefined;
    return () => {
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [guideRunning, guideView, loadGuide, observed, tab, transport]);
  const effectiveState =
    observed !== undefined
      ? stateFromDetail(observed)
      : row !== undefined
        ? { state: row.state, draft: row.draft }
        : { state: "open" as const, draft: false };
  const stateChip =
    observed === undefined && row === undefined
      ? { state: "unknown" as const, label: t("Unknown") }
      : pullRequestStateChip(effectiveState);
  const stateInk = pullRequestStateInk(stateChip.state, colors);
  const stateMark = pullRequestStateMark(effectiveState);
  const open = effectiveState.state === "open";
  const closed = effectiveState.state === "closed";
  const merged = effectiveState.state === "merged";

  const title =
    observed !== undefined && observed.title.length > 0
      ? observed.title
      : (row?.title ?? `${gitlab ? t("Merge request") : t("Pull request")} ${numberLabel}`);
  const headBranch = observed?.headBranch ?? row?.headBranch ?? "";
  const baseBranch = observed?.baseBranch ?? row?.baseBranch ?? "";
  const author = observed?.author ?? row?.author ?? "";

  const additions =
    observed !== undefined && observed.files.length > 0
      ? observed.files.reduce((sum, file) => sum + file.additions, 0)
      : row?.additions;
  const deletions =
    observed !== undefined && observed.files.length > 0
      ? observed.files.reduce((sum, file) => sum + file.deletions, 0)
      : row?.deletions;

  const mergeTarget =
    open && !hostStale && mayAct
      ? {
          forge: switchTarget.forge,
          projectId: switchTarget.projectId,
          baseRepository: `${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`,
          number: switchTarget.number,
        }
      : undefined;

  const mergeWhenReadyOn = pullRequestMergeWhenReadyOn({
    turnedHere: mergeWhenReadyConfirmed,
    switchRead:
      mergeWhenReadyRead ||
      (gitlab && (observed?.mergeOptions?.autoMerge === true || row?.merging === "queued")),
    row: row ?? {},
  });

  const mergeMethods = gitlab
    ? MERGE_METHODS.filter((option) => observed?.mergeOptions?.methods.includes(option.id))
    : MERGE_METHODS;
  const canMerge = !gitlab || (!mergeWhenReadyOn && gitlabMergeAvailable(observed, "merge"));
  const canEnable = !gitlab || (!mergeWhenReadyOn && gitlabMergeAvailable(observed, "when-ready"));
  const needsMergeRefresh = gitlab && observed !== undefined && !observed.mergeOptions;
  const canCancel =
    mergeWhenReadyOn &&
    (!gitlab ||
      (observed?.mergeOptions !== undefined &&
        observed.mergeOptions.viewerMayCancelAutoMerge !== false));
  const canMergeStack =
    mergeTarget !== undefined && canMerge && (!gitlab || !observed?.mergeOptions?.rebaseNeeded);

  const shownRow: CodeProjectPullRequestRow | undefined =
    row === undefined
      ? undefined
      : mergeWhenReadyOn === (row.merging === "auto-merge")
        ? row
        : mergeWhenReadyOn
          ? row.merging === "queued"
            ? row
            : { ...row, merging: "auto-merge" }
          : withoutAutoMerge(row);

  const merge = usePullRequestMerge({
    transport,
    target: mergeTarget,
    reviewed: detailView,
    onQueued: () => {
      setMergeWhenReadyOn(true);
      setRow((current) => current && { ...current, merging: "queued" });
    },
    onMerged: () => {
      setRow((current) => (current === undefined ? undefined : mergedRow(current)));
      setDetailView((current) =>
        current?.detail.state === "observed"
          ? { ...current, detail: { ...current.detail, pullRequestState: "merged" } }
          : current,
      );
    },
    onMergeWhenReady: (on) => {
      setMergeWhenReadyOn(on);
      if (gitlab && (!on || observed?.mergeOptions?.train))
        setRow(
          (current) =>
            current && (on ? { ...current, merging: "queued" } : withoutAutoMerge(current)),
        );
    },
  });

  const stackLayers = useMemo(
    () =>
      pullRequestStackForRow(
        {
          forge: switchTarget.forge,
          projectId: decodeProjectId(switchTarget.projectId),
          repositoryOwner: switchTarget.repositoryOwner,
          repositoryName: switchTarget.repositoryName,
          number: switchTarget.number,
        },
        siblingRows,
      ),
    [siblingRows, switchTarget],
  );
  const stackBottom = stackLayers[0];
  const isStackBottom = stackBottom?.number === switchTarget.number;
  const stackTooLong = stackLayers.length > MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE;

  const confirmAndRebaseStack = () => {
    if (
      transport === undefined ||
      rebaseBusy ||
      stackBottom === undefined ||
      stackLayers.length < 2
    ) {
      return;
    }
    const targetBase = stackBottom.baseBranch;
    const run = loadGeneration.current;
    setRebaseBusy(true);
    setRebaseNotice(undefined);
    void (async () => {
      try {
        // Confirm the same freshly read branches and heads the host will receive.
        const fresh = await Promise.all(
          stackLayers.map((layer) =>
            loadMobilePullRequestDetail(
              transport,
              {
                projectId: String(layer.projectId),
                repositoryOwner: layer.repositoryOwner,
                repositoryName: layer.repositoryName,
                number: layer.number,
              },
              { refresh: true },
            ),
          ),
        );
        const items: Array<{ readonly number: number; readonly headSha: string }> = [];
        for (let index = 0; index < stackLayers.length; index += 1) {
          const layer = stackLayers[index];
          const read = fresh[index];
          if (
            layer === undefined ||
            read === undefined ||
            read.status !== "ready" ||
            read.view.detail.state !== "observed" ||
            read.view.freshness.status !== "fresh" ||
            read.view.detail.freshness !== "fresh" ||
            read.view.detail.ambiguous ||
            read.view.detail.number !== layer.number ||
            read.view.detail.baseBranch !== layer.baseBranch ||
            read.view.detail.headBranch !== layer.headBranch ||
            read.view.detail.headSha.length === 0
          ) {
            setRebaseNotice({
              tone: "refused",
              text: t("Could not confirm the current head commit for every layer in the stack."),
            });
            return;
          }
          items.push({ number: layer.number, headSha: read.view.detail.headSha });
        }
        if (run !== loadGeneration.current) return;
        const scope = items.map(
          (item, index) =>
            `#${item.number} ${stackLayers[index]?.headBranch} · ${item.headSha.slice(0, 7)}`,
        );
        const accepted = await new Promise<boolean>((resolve) => {
          Alert.alert(
            t("Rebase pull request stack?"),
            [
              repository,
              ...scope,
              t`Rebase ${String(stackLayers.length)} stacked pull requests onto ${targetBase} from #${String(stackBottom.number)} upward and force-push with lease?`,
            ].join("\n"),
            [
              { text: t("Cancel"), style: "cancel", onPress: () => resolve(false) },
              { text: t("Rebase stack"), onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          );
        });
        if (!accepted || run !== loadGeneration.current) return;
        const outcome = await rebaseMobilePullRequestStack(transport, {
          projectId: decodeProjectId(switchTarget.projectId),
          repositoryOwner: switchTarget.repositoryOwner,
          repositoryName: switchTarget.repositoryName,
          confirmed: true,
          baseBranch: targetBase,
          items,
        });
        if (outcome.status === "rebased") {
          const diverged =
            outcome.divergedBranches.length > 0
              ? t` Local branches diverged: ${outcome.divergedBranches.join(", ")} — pull them before committing.`
              : "";
          setRebaseNotice({
            tone: "done",
            text: t`Rebased ${String(outcome.layers.length)} layers onto ${targetBase}.${diverged}`,
          });
          await loadAll(true);
        } else if (outcome.status === "up-to-date") {
          setRebaseNotice({
            tone: "done",
            text: t`Stack is already up to date with ${targetBase}.`,
          });
        } else if (outcome.status === "conflict") {
          setRebaseNotice({
            tone: "refused",
            text: t`Conflict rebasing #${String(outcome.number)}${outcome.paths.length > 0 ? ` (${outcome.paths.slice(0, 3).join(", ")})` : ""}. Nothing was pushed; resolve on your computer.`,
          });
        } else if (outcome.status === "push-refused") {
          setRebaseNotice({
            tone: "refused",
            text:
              outcome.moved.length > 0
                ? t`Push stopped after updating ${outcome.moved.map((n) => `#${String(n)}`).join(", ")}. Check remaining layers on your computer.`
                : t("Push was refused by the remote; refresh and retry."),
          });
        } else if (outcome.status === "refused") {
          setRebaseNotice({
            tone: "refused",
            text:
              "hostMessage" in outcome && outcome.hostMessage !== undefined
                ? outcome.hostMessage
                : t`Could not rebase stack (${outcome.reason}).`,
          });
        } else {
          setRebaseNotice({
            tone: "refused",
            text:
              "hostMessage" in outcome && outcome.hostMessage !== undefined
                ? outcome.hostMessage
                : t("Rebase stack is unavailable right now."),
          });
        }
      } finally {
        setRebaseBusy(false);
      }
    })();
  };

  const parsedDiffFiles = useMemo<ReadonlyArray<MobileDiffFile>>(() => {
    if (observed === undefined || observed.diff.length === 0) return [];
    return parseMobileUnifiedDiff(observed.diff);
  }, [observed]);
  const currentReview =
    !hostStale &&
    savedAt === undefined &&
    detailError === undefined &&
    pendingNewHeadSha === undefined &&
    (!row?.headSha || row.headSha === observed?.headSha)
      ? detailView
      : undefined;
  const skipNotice = useMemo(
    () => currentReview && testSkipNotice(mobilePullRequestTestSkips(currentReview)),
    [currentReview],
  );
  const confirmation =
    merge.step?.kind === "confirm" || merge.step?.kind === "confirm-stack" ? merge.step : undefined;
  const mergeSkipNotice = confirmation?.skipNotice ? (
    <ListNote
      icon="warning-outline"
      testID="mobile-pr-merge-skips"
      text={tShared(confirmation.skipNotice)}
    />
  ) : null;
  const descriptionSegments = useMemo(
    () =>
      observed !== undefined && observed.description.trim().length > 0
        ? splitDescriptionWithTasks(observed.description)
        : [],
    [observed],
  );

  const linkedThreadsSource =
    detailView !== undefined && detailView.linkedThreads.length > 0
      ? detailView.linkedThreads
      : (row?.linkedThreads ?? []);
  const threads = linkedThreadsSource.map((linked) => ({
    linked,
    row: threadRows.find(
      (entry) =>
        entry.hostId === hostId &&
        entry.mode === THREAD_ROUTE.checkout &&
        entry.threadId === String(linked.threadId),
    ),
  }));

  const fixingOnly = gitlab && autoFix?.status === "on" && !autoFix.babysit;
  const babysitOffers: ReadonlyArray<{
    readonly kind: "on" | "off";
    readonly threadId: string;
    readonly title: string;
  }> =
    !open || hostStale || !mayAct || autoFix === undefined
      ? []
      : autoFix.status === "on"
        ? [{ kind: "off", threadId: String(autoFix.threadId), title: "" }]
        : threads.map((thread) => ({
            kind: "on",
            threadId: String(thread.linked.threadId),
            title: thread.linked.title,
          }));

  const changeBabysit = (
    offer: { readonly kind: "on" | "off"; readonly threadId: string },
    checks?: "required" | "all",
  ) => {
    if (transport === undefined || hostStale || !mayAct) return;
    setBabysitBusy(true);
    setBabysitNotice(undefined);
    void setMobilePullRequestBabysit(
      transport,
      offer.kind === "on"
        ? { ...switchTarget, on: true, threadId: offer.threadId, ...(checks ? { checks } : {}) }
        : { ...switchTarget, on: false, threadId: offer.threadId },
    ).then((change) => {
      setBabysitBusy(false);
      if (change.status === "applied") setAutoFix(change.autoFix);
      else setBabysitNotice(change.message);
      void loadAll(false);
    });
  };

  const askAutoFix = (offer: { readonly kind: "on" | "off"; readonly threadId: string }) => {
    const label = offer.kind === "on" ? t("Turn on Auto-fix") : t("Turn off Auto-fix");
    Alert.alert(
      `${label}?`,
      offer.kind === "on"
        ? t("The thread wakes when checks fail and can push fixes to this merge request.")
        : t("The thread stops fixing failed checks. Previous changes stay in place."),
      [
        { text: t("Cancel"), style: "cancel" },
        { text: label, onPress: () => changeBabysit(offer) },
      ],
    );
  };

  const askBabysit = (offer: { readonly kind: "on" | "off"; readonly threadId: string }) =>
    offer.kind === "off"
      ? Alert.alert(
          MOBILE_COPY.pullRequestBabysitOffTitle,
          gitlab
            ? t("The thread stops watching this merge request. Previous changes stay in place.")
            : MOBILE_COPY.pullRequestBabysitOffBody,
          [
            { text: MOBILE_COPY.pullRequestBabysitCancel, style: "cancel" },
            {
              text: MOBILE_COPY.pullRequestBabysitTurnOff,
              style: "destructive",
              onPress: () => changeBabysit(offer, "required"),
            },
          ],
        )
      : Alert.alert(
          MOBILE_COPY.pullRequestBabysitOnTitle,
          gitlab
            ? t(
                "The thread can push fixes and answer reviews on this merge request. Wait for which checks?",
              )
            : MOBILE_COPY.pullRequestBabysitOnBody,
          [
            {
              text: MOBILE_COPY.pullRequestBabysitRequiredChecks,
              onPress: () => changeBabysit(offer, "required"),
            },
            {
              text: MOBILE_COPY.pullRequestBabysitAllChecks,
              onPress: () => changeBabysit(offer, "all"),
            },
            { text: MOBILE_COPY.pullRequestBabysitCancel, style: "cancel" },
          ],
        );

  const runAction = async (
    command: CodeProjectPullRequestActionCommand,
    doneCopy: string,
    after?: () => void,
  ): Promise<void> => {
    if (transport === undefined || hostStale || !mayAct) return;
    if (
      gitlab &&
      (("body" in command && command.body && hasGitlabQuickActionLine(command.body)) ||
        ("comments" in command &&
          command.comments?.some((comment) => hasGitlabQuickActionLine(comment.body))))
    ) {
      setActionNotice({
        tone: "refused",
        text: t(
          "That was not sent. A line starting with / would run a GitLab quick action. Reword that line.",
        ),
      });
      return;
    }
    setActionBusy(true);
    setActionNotice(undefined);
    try {
      if (gitlab) {
        const run = loadGeneration.current;
        const current = await loadMobilePullRequestDetail(transport, switchTarget, {
          refresh: true,
        });
        if (loadGeneration.current !== run) return;
        if (
          current.status !== "ready" ||
          current.view.detail.state !== "observed" ||
          current.view.freshness.status !== "fresh" ||
          current.view.detail.freshness !== "fresh"
        ) {
          setActionNotice({
            tone: "refused",
            text: t("Could not verify the merge request. Refresh before trying again."),
          });
          return;
        }
        if (!acceptsDetail(current.view)) return;
      }
      const outcome = await actOnMobilePullRequest(transport, command);
      if (outcome.status === "done") {
        setActionNotice({ tone: "done", text: doneCopy });
        after?.();
        if (command.kind === "reply" || command.kind === "comment") void reviewDrafts.flush();
        await loadAll(true);
      } else {
        setActionNotice({
          tone: "refused",
          text: pullRequestActionRefusalCopy(outcome, switchTarget.forge),
        });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const targetPayload = {
    forge: switchTarget.forge,
    projectId: decodeProjectId(switchTarget.projectId),
    repositoryOwner: switchTarget.repositoryOwner,
    repositoryName: switchTarget.repositoryName,
    number: switchTarget.number,
  };

  const reviewedHead = observed?.headSha ?? "";
  const canDiscuss = draftsReady && actionContextCurrent;
  const canReview = canDiscuss && open && reviewedHead.length > 0;
  const isDraftStale = (draft: ReviewDraft["lines"][number]): boolean =>
    reviewedHead.length > 0 && draft.headSha !== reviewedHead;
  const hasStaleDraftLineComments = draftLineComments.some(isDraftStale);
  const currentHeadDraftLineComments = draftLineComments.filter((draft) => !isDraftStale(draft));

  const staleFromHeadSha =
    editingLineTarget && editingLineTarget.headSha !== reviewedHead
      ? editingLineTarget.headSha
      : undefined;
  const openLineComposer = (target: DiffLineCommentTarget) =>
    change({ editor: { headSha: reviewedHead, body: "", ...editingLineTarget, ...target } });

  const openDraftLineEditor = (draft: DraftDiffLineComment) => {
    const existing = draftLineComments.find((entry) => entry.id === draft.id);
    if (existing) change({ editor: existing });
  };

  const selectedLine = useMemo(
    () =>
      editingLineTarget === undefined
        ? undefined
        : diffTargetText(
            parsedDiffFiles.find((file) => file.path === editingLineTarget.path),
            editingLineTarget.side,
            editingLineTarget.line,
          ),
    [editingLineTarget, parsedDiffFiles],
  );
  const atDraftLimit =
    currentHeadDraftLineComments.length >= MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS &&
    !currentHeadDraftLineComments.some((draft) => draft.id === editingLineTarget?.id);
  const saveDraftLineComment = () => {
    if (editingLineTarget === undefined || !canReview || selectedLine === undefined || atDraftLimit)
      return;
    const trimmed = lineCommentDraft.trim();
    if (trimmed.length === 0) return;
    const comment = {
      ...editingLineTarget,
      id: editingLineTarget.id ?? nextLineId(draftLineComments),
      headSha: reviewedHead,
      body: trimmed,
      text: selectedLine,
    };
    change({
      lines:
        editingLineTarget.id === undefined
          ? [...draftLineComments, comment]
          : draftLineComments.map((entry) => (entry.id === comment.id ? comment : entry)),
      editor: undefined,
    });
  };

  const removeDraftLineComment = (id: string) => {
    change({
      lines: draftLineComments.filter((entry) => entry.id !== id),
      ...(editingLineTarget?.id === id ? { editor: undefined } : {}),
    });
  };

  const toggleReaction = (
    subjectId: string,
    content: CodePullRequestReactionContent,
    remove: boolean,
  ) => {
    void runAction(
      {
        kind: "react",
        ...targetPayload,
        subjectId,
        content,
        ...(remove ? { remove: true } : {}),
      },
      remove ? t("Removed reaction.") : t("Added reaction."),
    );
  };

  const toggleTaskCheckbox = (taskIndex: number) => {
    if (observed === undefined || hostStale || actionBusy) return;
    const nextBody = toggleDescriptionTaskItem(observed.description, taskIndex);
    if (nextBody === undefined) return;
    const expectedBodySha256 = observed.bodySha256;
    const expectedUpdatedAt = observed.updatedAt ?? row?.updatedAt;
    if (expectedBodySha256 === undefined && expectedUpdatedAt === undefined) return;
    void runAction(
      {
        kind: "edit",
        ...targetPayload,
        body: nextBody,
        ...(expectedBodySha256 === undefined ? {} : { expectedBodySha256 }),
        ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
      },
      t("Updated task list."),
    );
  };

  const openEditForm = () => {
    if (observed === undefined) return;
    const expectedUpdatedAt = observed.updatedAt ?? row?.updatedAt;
    setEditTitle(title);
    setEditBody(observed.description);
    setEditSnapshot({
      baseTitle: title,
      baseBody: observed.description,
      ...(observed.bodySha256 === undefined ? {} : { expectedBodySha256: observed.bodySha256 }),
      ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
    });
  };

  const saveEdit = () => {
    if (editSnapshot === undefined || hostStale || actionBusy) return;
    const trimmedTitle = editTitle.trim();
    const titleChanged = trimmedTitle.length > 0 && trimmedTitle !== editSnapshot.baseTitle;
    const bodyChanged = editBody !== editSnapshot.baseBody;
    if (!titleChanged && !bodyChanged) {
      setEditSnapshot(undefined);
      return;
    }
    const { expectedBodySha256, expectedUpdatedAt } = editSnapshot;
    if (bodyChanged && expectedBodySha256 === undefined && expectedUpdatedAt === undefined) {
      setActionNotice({
        tone: "refused",
        text: t("Refresh the pull request before editing its description."),
      });
      return;
    }
    void runAction(
      {
        kind: "edit",
        ...targetPayload,
        ...(titleChanged ? { title: trimmedTitle } : {}),
        ...(bodyChanged
          ? {
              body: editBody,
              ...(expectedBodySha256 === undefined ? {} : { expectedBodySha256 }),
              ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
            }
          : {}),
      },
      t("Saved pull request changes."),
      () => setEditSnapshot(undefined),
    );
  };

  const startWorkOnPullRequest = async () => {
    if (transport === undefined || hostStale || folderThreadBusy) return;
    setFolderThreadBusy(true);
    setFolderThreadNotice(undefined);
    try {
      const outcome = await startMobilePullRequestImplementationThread(transport, switchTarget);
      if (outcome.status === "created") {
        void refreshThreads();
        props.onOpenThread({
          hostId,
          mode: THREAD_ROUTE.checkout,
          threadId: String(outcome.threadId),
          title: outcome.title,
          status: "active",
          freshness: new Date().toISOString(),
          projectId: String(outcome.projectId),
        });
      } else {
        setFolderThreadNotice(pullRequestFolderThreadRefusalCopy(outcome));
      }
    } finally {
      setFolderThreadBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        content: {
          paddingTop: space.sm,
          paddingBottom: space.xl,
          width: "100%",
          maxWidth: STAGE_COLUMN_WIDTH,
          alignSelf: "center",
        },
        lead: { paddingHorizontal: space.md + 4, paddingBottom: space.md, gap: 6 },
        stateRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
        stateBadge: {
          paddingHorizontal: 9,
          paddingVertical: 3,
          borderRadius: radii.pill,
          overflow: "hidden",
          color: colors.statusForeground,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
        },
        deltaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
        added: {
          color: colors.forgeOpen,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        },
        removed: {
          color: colors.forgeClosed,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        },
        title: {
          color: colors.textStrong,
          fontSize: typography.title.fontSize,
          fontWeight: typography.title.fontWeight,
          letterSpacing: typography.title.letterSpacing,
        },
        nextReview: {
          flexDirection: "row",
          gap: space.sm,
          alignItems: "center",
          minHeight: MIN_TAP_TARGET,
        },
        branches: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
        branchChip: {
          paddingHorizontal: 7,
          paddingVertical: 2,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          color: colors.textPrimary,
          fontFamily: fonts.mono,
          fontSize: typography.meta.fontSize,
          overflow: "hidden",
        },
        meta: { color: colors.textSecondary, fontSize: typography.detail.fontSize },
        tabs: { paddingHorizontal: space.md, paddingBottom: space.sm },
        prose: { paddingHorizontal: space.md, paddingVertical: space.sm },
        timelineItem: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        timelineWho: { flexDirection: "row", alignItems: "center", gap: 8 },
        timelineAuthor: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
        timelineState: { color: colors.textSecondary, fontSize: typography.meta.fontSize },
        formBox: { paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm },
        textarea: {
          minHeight: 72,
          padding: space.sm,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surfaceElevatedSolid,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          textAlignVertical: "top",
        },
        actionBar: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: space.sm,
        },
        button: {
          paddingHorizontal: space.md,
          paddingVertical: 8,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
        },
        buttonPrimary: { backgroundColor: colors.send, borderColor: colors.send },
        buttonDanger: {
          backgroundColor: withAlpha(colors.danger, 0.12),
          borderColor: colors.danger,
        },
        buttonDisabled: { opacity: 0.45 },
        buttonText: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
        buttonPrimaryText: { color: colors.sendLabel },
        buttonDangerText: { color: colors.danger },
        labelsWrap: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: space.xs,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
        },
        labelChip: {
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: radii.pill,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
        },
        labelChipText: { color: colors.textPrimary, fontSize: typography.meta.fontSize },
        methodWrap: { paddingHorizontal: space.md, paddingVertical: space.xs },
        taskRow: {
          flexDirection: "row",
          alignItems: "flex-start",
          paddingVertical: 4,
          gap: 6,
        },
        taskText: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          lineHeight: 22,
        },
        inputSingle: {
          paddingHorizontal: space.sm,
          paddingVertical: 8,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surfaceElevatedSolid,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
        code: {
          color: colors.textPrimary,
          fontFamily: fonts.mono,
          fontSize: typography.meta.fontSize,
        },
        reviewHeader: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          gap: space.xs,
        },
        draftSummaryBar: {
          marginHorizontal: space.md,
          marginBottom: space.xs,
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          minHeight: MIN_TAP_TARGET,
          flexWrap: "wrap",
          borderRadius: radii.sm,
          backgroundColor: withAlpha(colors.accent, 0.12),
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
        },
        draftSummaryText: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
      }),
    [colors],
  );

  const checks = row || observed ? pullRequestChecks(row, observed) : undefined;
  const sortedObservedChecks = [...(checks?.runs ?? [])].sort(
    (a, b) => PULL_REQUEST_CHECK[a.state].order - PULL_REQUEST_CHECK[b.state].order,
  );
  const checksTruncated = checks?.partial === true;
  const failing = checks?.failingChecks ?? [];
  const failedChecksButton = (
    <FailedChecksButton
      total={checks?.meter?.total}
      reviewUrl={observed?.url}
      checks={
        sortedObservedChecks.length > 0
          ? sortedObservedChecks
          : failing.map(({ name }) => ({ name, state: "failure" }))
      }
      truncated={checksTruncated}
    />
  );

  const fileCount = observed?.files.length ?? 0;
  const progress =
    fileCount === 1
      ? t`${reviewed.size} of ${fileCount} file reviewed`
      : t`${reviewed.size} of ${fileCount} files reviewed`;
  const shownFiles = canReview ? visibleFiles : (observed?.files ?? []);
  const canMark = canReview && !actionBusy && pendingNewHeadSha === undefined;
  const reviewChanged =
    draft.previousHead && canReview && reviewedHead && reviewed.size < fileCount
      ? t`New revision ${draft.previousHead.slice(0, 7)} → ${reviewedHead.slice(0, 7)}. File marks reset. ${progress}.`
      : undefined;
  // Full-height native UnifiedDiff view when inspecting a single changed file.
  if (openedDiffPath !== undefined) {
    const summaryFile = observed?.files.find((entry) => entry.path === openedDiffPath);
    const parsedFile = parsedDiffFiles.find((entry) => entry.path === openedDiffPath) ?? {
      path: openedDiffPath,
      additions: summaryFile?.additions ?? 0,
      deletions: summaryFile?.deletions ?? 0,
      binary: false,
      lines: [],
    };
    const staleDraftsInFile = draftLineComments.filter(
      (draft) => draft.path === openedDiffPath && isDraftStale(draft),
    );
    const editing =
      canReview && editingLineTarget !== undefined && editingLineTarget.path === openedDiffPath;
    const saveDraftDisabled =
      lineCommentDraft.trim().length === 0 || selectedLine === undefined || atDraftLimit;
    const toggleFileFocus = () => {
      const bar = props.stageBar;
      if (fileFocus !== undefined) {
        if (fileFocus === "withSidebar" && bar && !bar.sidebarOpen) bar.onToggleSidebar();
        setFileFocus(undefined);
      } else {
        const hide = bar?.sidebarOpen === true && !bar.onCloseBeside;
        if (hide) bar.onToggleSidebar();
        setFileFocus(hide ? "withSidebar" : "alone");
      }
    };
    return (
      <View style={styles.fill}>
        {props.stageBar !== undefined ? (
          <StageHeaderBar
            controls={props.stageBar}
            subtitle={`${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`}
            title={numberLabel}
            titleTone={stateInk}
          />
        ) : (
          <ScreenHeader
            subtitle={`${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`}
            title={numberLabel}
            titleTone={stateInk}
          />
        )}
        {pendingNewHeadSha !== undefined && !editing ? (
          <ListSection testID="mobile-pr-new-commits-banner">
            <ListNote text={MOBILE_COPY.pullRequestNewCommitsBanner} tone={colors.accent} />
            <ListRow
              accessory="none"
              icon="refresh-outline"
              label={MOBILE_COPY.pullRequestLoadNewCommits}
              labelTone={colors.accent}
              last
              onPress={refreshing ? undefined : () => void loadAll(true)}
              testID="mobile-pr-load-new-commits"
            />
          </ListSection>
        ) : null}
        <ChangedFilePager
          backLabel={MOBILE_COPY.pullRequestBackToFiles}
          backTestID="mobile-pr-file-diff-back"
          editing={editing}
          files={shownFiles}
          focus={{ active: fileFocus !== undefined, toggle: toggleFileFocus }}
          onBack={() => {
            if (fileFocus !== undefined) toggleFileFocus();
            setTab("changes");
          }}
          onOpen={setOpenedDiffPath}
          path={openedDiffPath}
          style={styles.fill}
          testID="mobile-pr-file-diff"
        >
          {!editing && fileFocus === undefined ? (
            <View style={styles.reviewHeader}>
              {canMark && summaryFile ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => toggleReviewed(openedDiffPath)}
                  style={styles.button}
                  testID="mobile-pr-mark-reviewed"
                >
                  <Text style={styles.buttonText}>
                    {reviewed.has(openedDiffPath) ? t("Mark unreviewed") : t("Mark reviewed")}
                  </Text>
                </Pressable>
              ) : null}
              {canReview ? (
                <View>
                  <Text style={styles.meta} accessibilityLiveRegion="polite">
                    {progress}
                  </Text>
                  <Text style={styles.meta}>{t("Tap a line to draft a comment.")}</Text>
                </View>
              ) : null}
              {failedChecksButton}
            </View>
          ) : null}
          {draftLineComments.length > 0 && !editing && canReview && fileFocus === undefined ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setOpenedDiffPath(undefined);
                setTab("conversation");
              }}
              style={styles.draftSummaryBar}
              testID="mobile-pr-diff-review-drafts"
            >
              <Text style={styles.draftSummaryText} testID="mobile-pr-diff-draft-summary">
                {MOBILE_COPY.pullRequestDraftCommentsCount(draftLineComments.length)}
              </Text>
              <Text style={styles.draftSummaryText}>{t("Review drafts")}</Text>
            </Pressable>
          ) : null}
          {staleDraftsInFile.length > 0 && !editing ? (
            <ScrollView style={{ flexGrow: 0, maxHeight: "30%" }}>
              <ListSection testID="mobile-pr-diff-stale-drafts">
                <ListNote
                  text={MOBILE_COPY.pullRequestDraftCommentsStaleNotice}
                  tone={colors.danger}
                />
                {staleDraftsInFile.map((draft, index) => (
                  <ListRow
                    accessory="none"
                    key={draft.id}
                    label={`${draft.path}:${draft.line} (${draft.side}) · ${draft.body}`}
                    labelTone={colors.danger}
                    last={index === staleDraftsInFile.length - 1}
                    onPress={canReview ? () => openDraftLineEditor(draft) : undefined}
                    testID={`mobile-pr-diff-stale-draft-${index}`}
                    value={MOBILE_COPY.pullRequestLineCommentReanchor}
                  />
                ))}
              </ListSection>
            </ScrollView>
          ) : null}
          {editing ? (
            <ScrollView
              automaticallyAdjustKeyboardInsets
              contentContainerStyle={styles.formBox}
              keyboardShouldPersistTaps="handled"
              style={{ flexGrow: 0, maxHeight: "75%" }}
              testID="mobile-pr-line-comment-composer"
            >
              <Text style={styles.meta}>
                {`${editingLineTarget.id === undefined ? MOBILE_COPY.pullRequestLineCommentAdd : MOBILE_COPY.pullRequestLineCommentEdit} · ${editingLineTarget.path}:${editingLineTarget.line} (${editingLineTarget.side})`}
              </Text>
              {selectedLine !== undefined ? (
                <Text style={styles.code} numberOfLines={2}>
                  {selectedLine}
                </Text>
              ) : null}
              {atDraftLimit ? (
                <Text style={[styles.meta, { color: colors.danger }]}>
                  {t`A review can include up to ${MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS} line comments.`}
                </Text>
              ) : null}
              {staleFromHeadSha !== undefined ? (
                <Text
                  style={[styles.meta, { color: colors.danger }]}
                  testID="mobile-pr-line-comment-reanchor-hint"
                >
                  {selectedLine !== undefined
                    ? MOBILE_COPY.pullRequestLineCommentReanchorHint(staleFromHeadSha.slice(0, 7))
                    : MOBILE_COPY.pullRequestLineCommentReanchorPickLine}
                </Text>
              ) : null}
              <TextInput
                accessibilityLabel={MOBILE_COPY.pullRequestLineCommentPlaceholder}
                multiline
                onChangeText={(body) => change({ editor: { ...editingLineTarget, body } })}
                placeholder={MOBILE_COPY.pullRequestLineCommentPlaceholder}
                placeholderTextColor={colors.textTertiary}
                style={styles.textarea}
                testID="mobile-pr-line-comment-input"
                value={lineCommentDraft}
              />
              <View style={styles.actionBar}>
                <Pressable
                  accessibilityRole="button"
                  disabled={saveDraftDisabled}
                  onPress={saveDraftLineComment}
                  style={[
                    styles.button,
                    styles.buttonPrimary,
                    saveDraftDisabled ? styles.buttonDisabled : null,
                  ]}
                  testID="mobile-pr-line-comment-save"
                >
                  <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                    {staleFromHeadSha !== undefined
                      ? MOBILE_COPY.pullRequestLineCommentReanchorConfirm
                      : MOBILE_COPY.pullRequestLineCommentSave}
                  </Text>
                </Pressable>
                {editingLineTarget.id !== undefined ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      if (editingLineTarget.id !== undefined) {
                        removeDraftLineComment(editingLineTarget.id);
                      }
                    }}
                    style={[styles.button, styles.buttonDanger]}
                    testID="mobile-pr-line-comment-remove"
                  >
                    <Text style={[styles.buttonText, styles.buttonDangerText]}>
                      {MOBILE_COPY.pullRequestLineCommentRemove}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => change({ editor: undefined })}
                  style={styles.button}
                  testID="mobile-pr-line-comment-cancel"
                >
                  <Text style={styles.buttonText}>{MOBILE_COPY.pullRequestMergeCancel}</Text>
                </Pressable>
              </View>
            </ScrollView>
          ) : null}
          <UnifiedDiff
            draftLineComments={currentHeadDraftLineComments}
            file={parsedFile}
            key={JSON.stringify([reviewedHead, openedDiffPath, width, codeScale])}
            position={reviewDrafts.fileScroll(props.scope, reviewedHead, openedDiffPath)}
            onPressDraftComment={
              canReview && !editing && !actionBusy ? openDraftLineEditor : undefined
            }
            onPressLine={canReview && !actionBusy ? openLineComposer : undefined}
            testID="mobile-pr-unified-diff"
            truncated={observed?.diffTruncated === true}
          />
        </ChangedFilePager>
      </View>
    );
  }

  const review =
    row !== undefined
      ? pullRequestReview(
          observed?.reviewDecision === undefined
            ? row
            : { ...row, review: observed.reviewDecision },
        )
      : undefined;
  const mergeability = row !== undefined ? pullRequestMergeability(row) : undefined;
  const badges = shownRow !== undefined ? pullRequestBadges(shownRow) : [];
  const showStatus =
    badges.length > 0 || (open && review !== undefined && mergeability !== undefined);
  const nextFile = shownFiles.find((file) => !reviewed.has(file.path));
  const resumeDiscussion =
    editingLineTarget !== undefined || draftLineComments.length > 0 || reviewNote.length > 0;
  const readContext = actionContext?.status === "read" ? actionContext : undefined;
  const appliedLabels = new Set(readContext?.labels ?? []);
  const availableLabels = (readContext?.repositoryLabels ?? []).filter(
    (labelName) => !appliedLabels.has(labelName),
  );
  const requestedReviewers = readContext?.requestedReviewers ?? row?.reviewRequestedFrom ?? [];
  const requestedReviewerKeys = new Set(requestedReviewers.map((login) => login.toLowerCase()));
  const candidateReviewers = (readContext?.candidateReviewers ?? []).filter(
    (login) => !requestedReviewerKeys.has(login.toLowerCase()),
  );
  const openReviewThreads = (readContext?.reviewThreads ?? [])
    .filter((entry) => !entry.resolved)
    .map((thread) => ({ ...thread, reply: draft.replies.find((entry) => entry.id === thread.id) }));
  const orphanReplies = canDiscuss
    ? draft.replies.filter(
        (reply) => reply.body.trim() && !openReviewThreads.some((thread) => thread.id === reply.id),
      )
    : [];
  const showLabelsSection =
    !gitlab &&
    readContext !== undefined &&
    (readContext.labels.length > 0 || readContext.repositoryLabels.length > 0);
  const editRemoteChanged =
    editSnapshot !== undefined &&
    observed !== undefined &&
    (title !== editSnapshot.baseTitle ||
      observed.description !== editSnapshot.baseBody ||
      (observed.bodySha256 !== undefined &&
        editSnapshot.expectedBodySha256 !== undefined &&
        observed.bodySha256 !== editSnapshot.expectedBodySha256));

  const reviewActions: ReadonlyArray<ReviewKind> =
    !gitlab && draftLineComments.length > 0
      ? ["review-comment", "approve", "request-changes"]
      : ["approve", "request-changes"];
  const staleNote = draft.note !== undefined && draft.note.headSha !== reviewedHead;
  const reviewBlocked =
    !canReview ||
    actionBusy ||
    staleNote ||
    editingLineTarget !== undefined ||
    hasStaleDraftLineComments ||
    pendingNewHeadSha !== undefined;
  const actor = actionContextCurrent && accountAccess ? activeLogin : undefined;
  const postsAs =
    actor === undefined
      ? MOBILE_COPY.pullRequestPostsUnderYourName
      : t`Posts as ${actor} · ${props.scope.forgeHost}`;
  const confirmBlocked =
    reviewBlocked || reviewPreview?.headSha !== reviewedHead || reviewPreview.actor !== actor;
  const reviewNoteLabel =
    draftLineComments.length === 0
      ? MOBILE_COPY.pullRequestReviewNotePlaceholder
      : t("Add a review note (optional)");
  const postReview = () => {
    if (reviewPreview === undefined || confirmBlocked) return;
    const { kind, headSha } = reviewPreview;
    const comments = currentHeadDraftLineComments.map(({ path, side, line, body }) => ({
      path,
      side,
      line,
      body,
    }));
    const note = reviewNote.trim();
    const target = { ...targetPayload, headSha, ...(note.length === 0 ? {} : { body: note }) };
    setReviewPreview(undefined);
    void runAction(
      kind === "review-comment"
        ? { ...target, kind, comments }
        : { ...target, kind, ...(comments.length === 0 ? {} : { comments }) },
      gitlab && kind === "approve" ? t("Approved the merge request.") : REVIEW_ACTIONS[kind].done,
      () => {
        const current = readDraft();
        if (current?.headSha !== headSha) return;
        change({
          ...(current.note === draft.note ? { note: undefined } : {}),
          ...(current.lines === draftLineComments ? { lines: [] } : {}),
          previousHead: undefined,
          reviewed: [],
          hideReviewed: false,
          scrolls: {},
        });
        void reviewDrafts.flush();
      },
    );
  };
  const reviewForm =
    canReview && tab === "conversation" ? (
      <View style={styles.formBox}>
        {reviewChanged ? (
          <ListRow
            accessibilityLabel={reviewChanged}
            label={t("Review the new revision")}
            detail={reviewChanged}
            onPress={() => setTab("changes")}
            testID="mobile-pr-review-reset"
          />
        ) : null}
        {editingLineTarget ? (
          <ListRow
            label={t("Finish line comment")}
            detail={`${editingLineTarget.path}:${editingLineTarget.line}`}
            onPress={() => setOpenedDiffPath(editingLineTarget.path)}
            testID="mobile-pr-resume-line"
          />
        ) : null}
        {draftLineComments.length > 0 ? (
          <View style={{ gap: space.xs }} testID="mobile-pr-draft-comments">
            <View style={styles.actionBar}>
              <Text style={styles.draftSummaryText}>
                {MOBILE_COPY.pullRequestDraftCommentsCount(draftLineComments.length)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={actionBusy}
                onPress={() => change({ lines: [], editor: undefined })}
                style={styles.button}
                testID="mobile-pr-draft-comments-discard"
              >
                <Text style={styles.buttonText}>{MOBILE_COPY.pullRequestDraftCommentsDiscard}</Text>
              </Pressable>
            </View>
            {hasStaleDraftLineComments ? (
              <Text
                style={[styles.meta, { color: colors.danger }]}
                testID="mobile-pr-draft-comments-stale-notice"
              >
                {MOBILE_COPY.pullRequestDraftCommentsStaleNotice}
              </Text>
            ) : null}
            {draftLineComments.map((draft, draftIndex) => {
              const draftStale = isDraftStale(draft);
              return (
                <View
                  key={draft.id}
                  style={styles.timelineItem}
                  testID={`mobile-pr-draft-comment-${draftIndex}`}
                >
                  <Text style={styles.meta}>{`${draft.path}:${draft.line} (${draft.side})`}</Text>
                  {draftStale ? (
                    <Text
                      style={[styles.meta, { color: colors.danger }]}
                      testID={`mobile-pr-draft-comment-stale-${draftIndex}`}
                    >
                      {MOBILE_COPY.pullRequestDraftCommentOlderCommit(draft.headSha.slice(0, 7))}
                    </Text>
                  ) : null}
                  <Text style={styles.code} numberOfLines={2}>
                    {draft.text}
                  </Text>
                  <Text style={styles.buttonText}>{draft.body}</Text>
                  <View style={styles.actionBar}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={actionBusy}
                      onPress={() => {
                        openDraftLineEditor(draft);
                        setOpenedDiffPath(draft.path);
                      }}
                      style={styles.button}
                      testID={
                        draftStale
                          ? `mobile-pr-draft-comment-reanchor-${draftIndex}`
                          : `mobile-pr-draft-comment-edit-${draftIndex}`
                      }
                    >
                      <Text style={styles.buttonText}>
                        {draftStale
                          ? MOBILE_COPY.pullRequestLineCommentReanchor
                          : MOBILE_COPY.pullRequestLineCommentEdit}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={actionBusy}
                      onPress={() => removeDraftLineComment(draft.id)}
                      style={[styles.button, styles.buttonDanger]}
                      testID={`mobile-pr-draft-comment-remove-${draftIndex}`}
                    >
                      <Text style={[styles.buttonText, styles.buttonDangerText]}>
                        {MOBILE_COPY.pullRequestLineCommentRemove}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
        {staleNote && draft.note ? (
          <ListRow
            label={t("Use note on this commit")}
            detail={t`Written on ${draft.note.headSha.slice(0, 7)}. Check the changes before posting.`}
            disabled={actionBusy}
            onPress={() => change({ note: { headSha: reviewedHead, body: reviewNote } })}
            testID="mobile-pr-keep-review-note"
          />
        ) : null}
        <TextInput
          accessibilityLabel={reviewNoteLabel}
          editable={!actionBusy}
          multiline
          onChangeText={(body) =>
            change({
              note: body ? { headSha: draft.note?.headSha ?? reviewedHead, body } : undefined,
            })
          }
          placeholder={reviewNoteLabel}
          placeholderTextColor={colors.textTertiary}
          style={styles.textarea}
          testID="mobile-pr-review-note-input"
          value={reviewNote}
        />
        <Text style={styles.meta} testID="mobile-pr-review-account">
          {postsAs}
        </Text>
        <View style={styles.actionBar}>
          {reviewActions.map((kind) => {
            const disabled =
              reviewBlocked ||
              (kind === "request-changes" &&
                reviewNote.trim().length === 0 &&
                draftLineComments.length === 0);
            const changes = kind === "request-changes";
            return (
              <Pressable
                key={kind}
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => setReviewPreview({ kind, headSha: reviewedHead, actor })}
                style={[
                  styles.button,
                  changes ? styles.buttonDanger : styles.buttonPrimary,
                  disabled ? styles.buttonDisabled : null,
                ]}
                testID={`mobile-pr-action-${kind}`}
              >
                <Text
                  style={[
                    styles.buttonText,
                    changes ? styles.buttonDangerText : styles.buttonPrimaryText,
                  ]}
                >
                  {REVIEW_ACTIONS[kind].label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    ) : null;

  return (
    <ScreenBody style={styles.fill}>
      {props.stageBar !== undefined ? (
        <StageHeaderBar
          actions={[
            {
              label: MOBILE_COPY.pullRequestSwipeRefresh,
              icon: "refresh-outline",
              onPress: () => void loadAll(true),
              disabled: refreshing,
              testID: "mobile-pr-stage-refresh",
            },
          ]}
          controls={props.stageBar}
          subtitle={`${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`}
          title={numberLabel}
          titleTone={stateInk}
        />
      ) : (
        <ScreenHeader
          subtitle={`${switchTarget.repositoryOwner}/${switchTarget.repositoryName}`}
          title={numberLabel}
          titleTone={stateInk}
        />
      )}
      <KeyboardScroll
        key={tab}
        {...(tab === "changes" || tab === "conversation" ? pageScroll : {})}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            onRefresh={() => void loadAll(true)}
            refreshing={refreshing}
            tintColor={colors.accent}
          />
        }
        testID="mobile-pr-detail"
      >
        {savedAt !== undefined ? (
          <ListSection testID="mobile-pull-request-saved-page">
            <ListNote
              icon="time-outline"
              last
              text={[
                MOBILE_COPY.savedPage(relativeTimeLabel(savedAt)),
                parsedDiffFiles.length === 0
                  ? t("Last loaded details only. No saved diff.")
                  : t("Last loaded details and diff only."),
              ].join(" ")}
            />
          </ListSection>
        ) : null}
        <View style={styles.lead}>
          <View style={styles.stateRow}>
            <ForgeStatePill
              icon={STATUS_GLYPH_ICONS[stateMark.glyph]}
              ink={stateInk}
              label={stateChip.label}
            />
            {additions !== undefined && deletions !== undefined ? (
              <View style={styles.deltaRow} testID="mobile-pr-delta">
                <Text style={styles.added}>{`+${additions}`}</Text>
                <Text style={styles.removed}>{`−${deletions}`}</Text>
              </View>
            ) : null}
            {failedChecksButton}
            {hostStale ? (
              <Text
                style={[
                  styles.stateBadge,
                  { backgroundColor: colors.control, color: colors.textSecondary },
                ]}
              >
                {MOBILE_COPY.pullRequestStaleBadge}
              </Text>
            ) : null}
            {observed ? (
              <View style={{ marginLeft: "auto" }}>
                <ForgeLinkMenu
                  allowHttp
                  reference={`${noun} ${numberLabel}`}
                  url={observed.url}
                  testID="mobile-pr-links"
                />
              </View>
            ) : null}
          </View>
          <Text accessibilityRole="header" style={styles.title}>
            {formatScreenshotSafeLabel(title)}
          </Text>
          {headBranch.length > 0 || baseBranch.length > 0 ? (
            <View style={styles.branches}>
              <Text style={styles.branchChip}>{headBranch}</Text>
              <Text style={styles.meta}>→</Text>
              <Text style={styles.branchChip}>{baseBranch}</Text>
            </View>
          ) : null}
          {author.length > 0 ? (
            <Text style={styles.meta}>{formatScreenshotSafeLabel(author)}</Text>
          ) : null}
          {tab === "overview" && canReview && pendingNewHeadSha === undefined && fileCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              style={styles.nextReview}
              testID="mobile-pr-next-review"
              onPress={() =>
                resumeDiscussion || !nextFile
                  ? setTab("conversation")
                  : setOpenedDiffPath(nextFile.path)
              }
            >
              <Icon
                color={colors.accent}
                name={resumeDiscussion || !nextFile ? "reader-outline" : "document-text-outline"}
                size={18}
              />
              <Text
                style={[styles.meta, { color: colors.accent, flexShrink: 1 }]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {resumeDiscussion
                  ? t("Review drafts")
                  : nextFile
                    ? t`Review ${nextFile.path}`
                    : t("Finish review")}
              </Text>
              <Text style={styles.meta}>{`${reviewed.size}/${fileCount}`}</Text>
              <Icon color={colors.textTertiary} name="chevron-forward" size={14} />
            </Pressable>
          ) : null}
        </View>

        {hostStale ? (
          <ListSection testID="mobile-pr-host-stale">
            <ListNote
              icon="warning-outline"
              last={transport === undefined}
              text={MOBILE_COPY.pullRequestHostStaleReadOnly}
            />
            {transport !== undefined ? (
              <ListRow
                accessory="none"
                icon="refresh-outline"
                label={MOBILE_COPY.pullRequestSwipeRefresh}
                labelTone={colors.accent}
                last
                onPress={refreshing ? undefined : () => void loadAll(true)}
                testID="mobile-pr-refresh"
              />
            ) : null}
          </ListSection>
        ) : null}

        {detailError !== undefined ? (
          <ListSection testID="mobile-pr-detail-error">
            <ListNote last text={tShared(detailError)} tone={colors.danger} />
          </ListSection>
        ) : null}

        {pendingNewHeadSha !== undefined ? (
          <ListSection testID="mobile-pr-new-commits-banner">
            <ListNote text={MOBILE_COPY.pullRequestNewCommitsBanner} tone={colors.accent} />
            <ListRow
              accessory="none"
              icon="refresh-outline"
              label={MOBILE_COPY.pullRequestLoadNewCommits}
              labelTone={colors.accent}
              last
              onPress={refreshing ? undefined : () => void loadAll(true)}
              testID="mobile-pr-load-new-commits"
            />
          </ListSection>
        ) : null}

        {skipNotice && !(tab === "overview" && confirmation) ? (
          <ListSection testID="mobile-pr-test-skips">
            <ListNote icon="warning-outline" last text={tShared(skipNotice)} />
          </ListSection>
        ) : null}

        <View style={styles.tabs}>
          <SegmentedControl
            onSelect={setTab}
            optionTestID={(id) => `mobile-pr-tab-${id}`}
            options={gitlab ? DETAIL_TABS.filter((option) => option.id !== "guide") : DETAIL_TABS}
            selected={tab}
            testID="mobile-pr-tabs"
          />
        </View>

        {tab === "overview" ? (
          <>
            <ListSection
              testID="mobile-pr-description"
              title={MOBILE_COPY.pullRequestSectionDescription}
            >
              {detailLoading && observed === undefined ? (
                <View style={{ paddingVertical: space.md }}>
                  <ActivityIndicator color={colors.accent} />
                </View>
              ) : observed !== undefined && descriptionSegments.length > 0 ? (
                <View style={styles.prose} testID="mobile-pr-description-blocks">
                  {descriptionSegments.map((segment, segIndex) =>
                    segment.kind === "markdown" ? (
                      <PullRequestMarkdown key={`md-${segIndex}`} text={segment.text} />
                    ) : (
                      <View key={`tasks-${segIndex}`} style={{ gap: 2 }}>
                        {segment.items.map((task) => (
                          <Pressable
                            accessibilityLabel={`${task.checked ? t("Checked") : t("Unchecked")}: ${task.text}`}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: task.checked }}
                            disabled={gitlab || hostStale || actionBusy}
                            key={`task-${task.taskIndex}`}
                            onPress={() => toggleTaskCheckbox(task.taskIndex)}
                            style={styles.taskRow}
                            testID={`mobile-pr-task-item-${task.taskIndex}`}
                          >
                            <Text style={styles.taskText}>
                              {`${task.checked ? "☑ " : "☐ "}${formatScreenshotSafeLabel(task.text)}`}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ),
                  )}
                  {!gitlab ? (
                    <PullRequestReactionsRow
                      disabled={hostStale || actionBusy}
                      onToggle={toggleReaction}
                      reactions={observed.reactions}
                      subjectId={observed.pullRequestNodeId}
                      testID="mobile-pr-body-reactions"
                    />
                  ) : null}
                </View>
              ) : (
                <>
                  <ListNote
                    last={hostStale || observed === undefined}
                    text={MOBILE_COPY.pullRequestNoDescription}
                    tone={colors.textSecondary}
                  />
                  {observed !== undefined ? (
                    <View style={styles.prose}>
                      {!gitlab ? (
                        <PullRequestReactionsRow
                          disabled={hostStale || actionBusy}
                          onToggle={toggleReaction}
                          reactions={observed.reactions}
                          subjectId={observed.pullRequestNodeId}
                          testID="mobile-pr-body-reactions"
                        />
                      ) : null}
                    </View>
                  ) : null}
                </>
              )}
              {!gitlab && !hostStale && observed !== undefined ? (
                editOpen ? (
                  <View style={styles.formBox} testID="mobile-pr-edit-sheet">
                    {editRemoteChanged ? (
                      <Text
                        style={[styles.meta, { color: colors.danger }]}
                        testID="mobile-pr-edit-remote-changed"
                      >
                        {MOBILE_COPY.pullRequestEditRemoteChanged}
                      </Text>
                    ) : null}
                    <Text style={styles.meta}>{MOBILE_COPY.pullRequestEditTitleLabel}</Text>
                    <TextInput
                      accessibilityLabel={MOBILE_COPY.pullRequestEditTitleLabel}
                      onChangeText={setEditTitle}
                      placeholder={MOBILE_COPY.pullRequestEditTitleLabel}
                      placeholderTextColor={colors.textTertiary}
                      style={styles.inputSingle}
                      testID="mobile-pr-edit-title"
                      value={editTitle}
                    />
                    <Text style={styles.meta}>{MOBILE_COPY.pullRequestEditBodyLabel}</Text>
                    <TextInput
                      accessibilityLabel={MOBILE_COPY.pullRequestEditBodyLabel}
                      multiline
                      onChangeText={setEditBody}
                      placeholder={MOBILE_COPY.pullRequestEditBodyLabel}
                      placeholderTextColor={colors.textTertiary}
                      style={styles.textarea}
                      testID="mobile-pr-edit-body"
                      value={editBody}
                    />
                    <View style={styles.actionBar}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={actionBusy || editTitle.trim().length === 0}
                        onPress={saveEdit}
                        style={[
                          styles.button,
                          styles.buttonPrimary,
                          actionBusy || editTitle.trim().length === 0
                            ? styles.buttonDisabled
                            : null,
                        ]}
                        testID="mobile-pr-edit-save"
                      >
                        <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                          {MOBILE_COPY.pullRequestEditSave}
                        </Text>
                      </Pressable>
                      {editRemoteChanged ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={actionBusy}
                          onPress={openEditForm}
                          style={styles.button}
                          testID="mobile-pr-edit-reload"
                        >
                          <Text style={styles.buttonText}>
                            {MOBILE_COPY.pullRequestEditReloadLatest}
                          </Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        disabled={actionBusy}
                        onPress={() => setEditSnapshot(undefined)}
                        style={styles.button}
                        testID="mobile-pr-edit-cancel"
                      >
                        <Text style={styles.buttonText}>{MOBILE_COPY.pullRequestMergeCancel}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <ListRow
                    accessory="none"
                    icon="create-outline"
                    label={MOBILE_COPY.pullRequestEditAction}
                    labelTone={colors.accent}
                    last={actionNotice === undefined}
                    onPress={openEditForm}
                    testID="mobile-pr-edit-open"
                  />
                )
              ) : null}
              {actionNotice !== undefined ? (
                <ListNote
                  last
                  testID="mobile-pr-overview-action-notice"
                  text={actionNotice.text}
                  tone={actionNotice.tone === "done" ? colors.success : colors.danger}
                />
              ) : null}
            </ListSection>

            {showStatus ? (
              <ListSection title={MOBILE_COPY.pullRequestSectionStatus}>
                {open && review !== undefined && mergeability !== undefined ? (
                  <>
                    <ListRow
                      icon={STATUS_GLYPH_ICONS[review.glyph]}
                      label={review.label}
                      iconColor={forgeStatusInk(review.tone, colors)}
                      labelTone={forgeStatusInk(review.tone, colors)}
                    />
                    <ListRow
                      icon="git-branch-outline"
                      label={mergeability.label}
                      iconColor={forgeStatusInk(mergeability.tone, colors)}
                      labelTone={forgeStatusInk(mergeability.tone, colors)}
                      last={badges.length === 0}
                    />
                  </>
                ) : null}
                {badges.map((badge, index) => (
                  <ListRow
                    icon="time-outline"
                    key={badge.label}
                    label={badge.label}
                    iconColor={forgeStatusInk(badge.tone, colors)}
                    labelTone={forgeStatusInk(badge.tone, colors)}
                    last={index === badges.length - 1}
                  />
                ))}
              </ListSection>
            ) : null}

            <ListSection testID="mobile-pr-checks" title={MOBILE_COPY.pullRequestSectionChecks}>
              {sortedObservedChecks.length > 0 ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: space.md,
                    paddingTop: space.sm,
                    paddingBottom: space.xs,
                    gap: space.sm,
                  }}
                >
                  {checks?.meter ? <PullRequestChecksDonut {...checks.meter} /> : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setChecksSheetOpen(true)}
                    testID="mobile-pr-checks-open-sheet"
                  >
                    <Text style={[styles.meta, { color: colors.accent, fontWeight: "600" }]}>
                      {checksTruncated
                        ? t("Checks")
                        : t`All checks (${String(sortedObservedChecks.length)})`}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              {checks !== undefined ? (
                <ListRow
                  icon={STATUS_GLYPH_ICONS[checks.glyph]}
                  label={checks.label}
                  iconColor={forgeStatusInk(checks.tone, colors)}
                  labelTone={forgeStatusInk(checks.tone, colors)}
                  last={sortedObservedChecks.length === 0 && failing.length === 0}
                  onPress={
                    sortedObservedChecks.length > 0 ? () => setChecksSheetOpen(true) : undefined
                  }
                />
              ) : null}
              {sortedObservedChecks.length > 0 ? (
                sortedObservedChecks.map((check, index) => (
                  <ListRow
                    accessory={check.detailsUrl === undefined ? "none" : "chevron"}
                    icon={STATUS_GLYPH_ICONS[PULL_REQUEST_CHECK[check.state].glyph]}
                    iconColor={forgeStatusInk(PULL_REQUEST_CHECK[check.state].tone, colors)}
                    key={`${check.name}:${index}`}
                    label={formatScreenshotSafeLabel(check.name)}
                    last={index === sortedObservedChecks.length - 1}
                    onPress={
                      check.detailsUrl === undefined
                        ? undefined
                        : () => openExternalCheckUrl(check.detailsUrl ?? "", check.name)
                    }
                    value={PULL_REQUEST_CHECK[check.state].label}
                    valueTone={forgeStatusInk(PULL_REQUEST_CHECK[check.state].tone, colors)}
                  />
                ))
              ) : failing.length > 0 ? (
                failing.map((check, index) => (
                  <ListRow
                    icon="close-circle-outline"
                    iconColor={colors.forgeClosed}
                    key={check.name}
                    label={formatScreenshotSafeLabel(check.name)}
                    last={index === failing.length - 1}
                    value={MOBILE_COPY.pullRequestFailingCheck}
                    valueTone={colors.forgeClosed}
                  />
                ))
              ) : checks === undefined ? (
                <ListNote last text={t("No checks observed.")} tone={colors.textSecondary} />
              ) : null}
            </ListSection>

            {stackLayers.length > 1 ? (
              <ListSection
                testID="mobile-pr-stack"
                title={MOBILE_COPY.pullRequestSectionStack(stackLayers.length)}
              >
                {stackLayers.map((layer, index) => {
                  const isCurrent = layer.number === switchTarget.number;
                  return (
                    <ListRow
                      accessory={isCurrent ? "check" : props.onOpenPullRequest ? "chevron" : "none"}
                      icon="layers-outline"
                      key={layer.number}
                      label={`${pullRequestNumber(layer)} ${formatScreenshotSafeLabel(layer.title)}`}
                      last={index === stackLayers.length - 1 && !canMergeStack}
                      onPress={
                        isCurrent || props.onOpenPullRequest === undefined
                          ? undefined
                          : () =>
                              props.onOpenPullRequest?.({
                                hostId,
                                target: mobilePullRequestTarget(layer),
                                forgeHost: props.pullRequest.forgeHost,
                                row: layer,
                                hostStale,
                                siblingRows,
                              })
                      }
                      testID={`mobile-pr-stack-layer-${layer.number}`}
                    />
                  );
                })}
                {canMergeStack ? (
                  !isStackBottom && stackBottom !== undefined ? (
                    <ListNote
                      last
                      text={t`Merge the stack from its bottom, ${pullRequestNumber(stackBottom)}.`}
                      tone={colors.textSecondary}
                    />
                  ) : stackTooLong ? (
                    <ListNote
                      last
                      text={t`A stack merges up to ${MAX_CODE_PROJECT_PULL_REQUEST_STACK_MERGE} layers in one step.`}
                      tone={colors.textSecondary}
                    />
                  ) : merge.step?.kind === "confirm-stack" ? (
                    <>
                      <ListNote text={repository} />
                      <ListNote
                        text={stackMergeConfirmationCopy(
                          merge.step.stack,
                          merge.method,
                          switchTarget.forge,
                        )}
                      />
                      {mergeSkipNotice}
                      <ListRow
                        accessory="none"
                        label={MOBILE_COPY.pullRequestMergeStackConfirm}
                        labelTone={colors.danger}
                        onPress={pendingNewHeadSha ? undefined : () => void merge.confirm()}
                        testID="mobile-pr-merge-stack-confirm"
                      />
                      <ListRow
                        accessory="none"
                        label={MOBILE_COPY.pullRequestMergeCancel}
                        labelTone={colors.textSecondary}
                        last
                        onPress={merge.cancel}
                        testID="mobile-pr-merge-stack-cancel"
                      />
                    </>
                  ) : (
                    <>
                      {!gitlab ? (
                        <ListRow
                          accessory="none"
                          label={rebaseBusy ? t("Rebasing stack…") : t("Rebase stack")}
                          labelTone={colors.accent}
                          onPress={
                            rebaseBusy || merge.step !== undefined
                              ? undefined
                              : confirmAndRebaseStack
                          }
                          testID="mobile-pr-rebase-stack-open"
                        />
                      ) : null}
                      <ListRow
                        accessory="none"
                        label={MOBILE_COPY.pullRequestMergeStackAction}
                        labelTone={colors.accent}
                        last={rebaseNotice === undefined}
                        onPress={
                          merge.step !== undefined || rebaseBusy
                            ? undefined
                            : () => void merge.beginStack(stackLayers.map(mobilePullRequestTarget))
                        }
                        testID="mobile-pr-merge-stack-open"
                      />
                      {rebaseNotice === undefined ? null : (
                        <ListNote
                          last
                          testID="mobile-pr-rebase-stack-notice"
                          text={rebaseNotice.text}
                          tone={rebaseNotice.tone === "done" ? colors.success : colors.danger}
                        />
                      )}
                    </>
                  )
                ) : null}
              </ListSection>
            ) : null}

            {!gitlab && (!hostStale || requestedReviewers.length > 0) ? (
              <ListSection
                testID="mobile-pr-reviewers"
                title={MOBILE_COPY.pullRequestSectionReviewers}
              >
                {requestedReviewers.length === 0 ? (
                  <ListNote
                    last={hostStale || merged}
                    text={MOBILE_COPY.pullRequestNoReviewers}
                    tone={colors.textSecondary}
                  />
                ) : (
                  <View style={styles.labelsWrap}>
                    {requestedReviewers.map((login) => (
                      <Pressable
                        accessibilityLabel={t`Remove reviewer ${login}`}
                        accessibilityRole="button"
                        disabled={hostStale || actionBusy || merged}
                        key={login}
                        onPress={() =>
                          void runAction(
                            {
                              kind: "request-reviewers",
                              ...targetPayload,
                              add: [],
                              remove: [login],
                            },
                            t`Removed reviewer ${login}.`,
                          )
                        }
                        style={styles.labelChip}
                        testID={`mobile-pr-reviewer-remove-${login}`}
                      >
                        <Text style={styles.labelChipText}>
                          {!hostStale && !merged
                            ? `${formatScreenshotSafeLabel(login)} ×`
                            : formatScreenshotSafeLabel(login)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {!hostStale && !merged ? (
                  <>
                    <ListRow
                      accessory="none"
                      icon="person-add-outline"
                      label={MOBILE_COPY.pullRequestRequestReviewers(candidateReviewers.length)}
                      labelTone={colors.accent}
                      last={!reviewersExpanded}
                      onPress={() => setReviewersExpanded((current) => !current)}
                      testID="mobile-pr-reviewers-expand"
                    />
                    {reviewersExpanded ? (
                      <View style={styles.formBox} testID="mobile-pr-reviewers-picker">
                        {candidateReviewers.length > 0 ? (
                          <View style={styles.actionBar}>
                            {candidateReviewers.map((login) => (
                              <Pressable
                                accessibilityLabel={t`Request review from ${login}`}
                                accessibilityRole="button"
                                disabled={actionBusy}
                                key={login}
                                onPress={() =>
                                  void runAction(
                                    {
                                      kind: "request-reviewers",
                                      ...targetPayload,
                                      add: [login],
                                      remove: [],
                                    },
                                    t`Requested review from ${login}.`,
                                  )
                                }
                                style={styles.labelChip}
                                testID={`mobile-pr-reviewer-add-${login}`}
                              >
                                <Text style={styles.labelChipText}>
                                  {`+ ${formatScreenshotSafeLabel(login)}`}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}
                        <View style={styles.actionBar}>
                          <TextInput
                            accessibilityLabel={MOBILE_COPY.pullRequestReviewerPlaceholder}
                            autoCapitalize="none"
                            autoCorrect={false}
                            onChangeText={setReviewerInput}
                            placeholder={MOBILE_COPY.pullRequestReviewerPlaceholder}
                            placeholderTextColor={colors.textTertiary}
                            style={[styles.inputSingle, { flex: 1 }]}
                            testID="mobile-pr-reviewer-input"
                            value={reviewerInput}
                          />
                          <Pressable
                            accessibilityRole="button"
                            disabled={actionBusy || reviewerInput.trim().length === 0}
                            onPress={() => {
                              const login = reviewerInput.trim().replace(/^@/, "");
                              if (login.length === 0) return;
                              void runAction(
                                {
                                  kind: "request-reviewers",
                                  ...targetPayload,
                                  add: [login],
                                  remove: [],
                                },
                                t`Requested review from ${login}.`,
                                () => setReviewerInput(""),
                              );
                            }}
                            style={[
                              styles.button,
                              styles.buttonPrimary,
                              actionBusy || reviewerInput.trim().length === 0
                                ? styles.buttonDisabled
                                : null,
                            ]}
                            testID="mobile-pr-reviewer-submit"
                          >
                            <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                              {MOBILE_COPY.pullRequestReviewerAdd}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </>
                ) : null}
              </ListSection>
            ) : null}

            {!gitlab || threads.length > 0 ? (
              <ListSection
                footer={
                  gitlab || hostStale
                    ? undefined
                    : open
                      ? MOBILE_COPY.pullRequestWorkOnPrHelp
                      : MOBILE_COPY.pullRequestStartCheckoutThreadHelp
                }
                testID="mobile-pr-threads"
                title={MOBILE_COPY.pullRequestSectionThreads}
              >
                {threads.map((thread, index) => {
                  const found = thread.row;
                  return (
                    <ListRow
                      detail={
                        found === undefined ? MOBILE_COPY.pullRequestThreadElsewhere : undefined
                      }
                      icon="code-slash-outline"
                      key={String(thread.linked.threadId)}
                      label={formatScreenshotSafeLabel(thread.linked.title)}
                      last={(gitlab || hostStale) && index === threads.length - 1}
                      onPress={found === undefined ? undefined : () => props.onOpenThread(found)}
                      testID={`mobile-pr-thread-${String(thread.linked.threadId)}`}
                    />
                  );
                })}
                {!gitlab && !hostStale && open ? (
                  <ListRow
                    accessory="none"
                    icon="git-branch-outline"
                    label={MOBILE_COPY.pullRequestWorkOnPr}
                    labelTone={colors.accent}
                    onPress={folderThreadBusy ? undefined : () => void startWorkOnPullRequest()}
                    testID="mobile-pr-work-on-pr"
                  />
                ) : null}
                {folderThreadNotice !== undefined ? (
                  <ListNote
                    last={hostStale}
                    testID="mobile-pr-work-on-pr-notice"
                    text={tShared(folderThreadNotice)}
                    tone={colors.danger}
                  />
                ) : null}
                {!gitlab && !hostStale ? (
                  <ListRow
                    accessory="none"
                    icon="add-circle-outline"
                    label={MOBILE_COPY.pullRequestStartCheckoutThread}
                    labelTone={colors.accent}
                    last
                    onPress={() =>
                      startCheckoutThreadFromPullRequest({
                        hostId,
                        projectId: switchTarget.projectId,
                        repositoryOwner: switchTarget.repositoryOwner,
                        repositoryName: switchTarget.repositoryName,
                        ...(props.pullRequest.forgeHost === undefined
                          ? {}
                          : { host: props.pullRequest.forgeHost }),
                        number: switchTarget.number,
                        title,
                        headBranch,
                        baseBranch,
                        url: observed?.url,
                      })
                    }
                    testID="mobile-pr-start-thread"
                  />
                ) : null}
              </ListSection>
            ) : null}

            {row !== undefined && (!gitlab || row.babysit || babysitOffers.length > 0) ? (
              <ListSection
                footer={MOBILE_COPY.pullRequestBabysitHelp}
                testID="mobile-pr-babysit-section"
                title={gitlab ? t("Auto-fix and Babysit") : MOBILE_COPY.pullRequestSectionBabysit}
              >
                <ListRow
                  icon="construct-outline"
                  label={fixingOnly ? t("Auto-fix is on") : babysitStatusLabel(row)}
                  last={babysitOffers.length === 0 && babysitNotice === undefined}
                  testID="mobile-pr-babysit"
                />
                {gitlab && (!autoFix || autoFix.status !== "on" || fixingOnly)
                  ? babysitOffers.map((offer) => (
                      <ListRow
                        key={`auto-fix:${offer.threadId}`}
                        accessory="none"
                        label={
                          offer.kind === "off"
                            ? t("Turn off Auto-fix")
                            : t`Auto-fix with ${formatScreenshotSafeLabel(offer.title)}`
                        }
                        labelTone={offer.kind === "off" ? colors.danger : colors.accent}
                        last={offer.kind === "off" && !babysitNotice}
                        onPress={babysitBusy ? undefined : () => askAutoFix(offer)}
                        testID={`mobile-mr-auto-fix-${offer.kind}-${offer.threadId}`}
                      />
                    ))
                  : null}
                {fixingOnly
                  ? null
                  : babysitOffers.map((offer, index) => (
                      <ListRow
                        accessory="none"
                        key={`${offer.kind}:${offer.threadId}`}
                        label={
                          offer.kind === "off"
                            ? MOBILE_COPY.pullRequestBabysitTurnOff
                            : MOBILE_COPY.pullRequestBabysitTurnOn(
                                formatScreenshotSafeLabel(offer.title),
                              )
                        }
                        labelTone={offer.kind === "off" ? colors.danger : colors.accent}
                        last={index === babysitOffers.length - 1 && babysitNotice === undefined}
                        onPress={babysitBusy ? undefined : () => askBabysit(offer)}
                        testID={`mobile-pr-babysit-${offer.kind}-${offer.threadId}`}
                      />
                    ))}
                {babysitNotice === undefined ? null : (
                  <ListNote last text={tShared(babysitNotice)} />
                )}
              </ListSection>
            ) : null}

            {gitlab && !mergeTarget && merge.notice ? (
              <ListSection>
                <ListNote testID="mobile-pr-merge-notice" last text={tShared(merge.notice)} />
              </ListSection>
            ) : null}
            {mergeTarget === undefined ||
            transport === undefined ||
            (!canMerge &&
              !canEnable &&
              !canCancel &&
              !needsMergeRefresh &&
              !merge.notice) ? null : (
              <ListSection
                footer={MOBILE_COPY.pullRequestMergeHelp}
                testID="mobile-pr-merge"
                title={MOBILE_COPY.pullRequestSectionMerge}
              >
                {needsMergeRefresh ? (
                  <ListRow
                    accessory="none"
                    icon="refresh-outline"
                    label={t("Refresh merge options")}
                    labelTone={colors.accent}
                    last={!merge.notice}
                    onPress={refreshing ? undefined : () => void loadAll(true)}
                    testID="mobile-pr-merge-refresh"
                  />
                ) : null}
                {(canMerge || canEnable) && (!gitlab || merge.step === undefined) ? (
                  <View style={styles.methodWrap}>
                    <ChoicePill
                      onSelect={merge.setMethod}
                      options={mergeMethods}
                      selected={merge.method}
                      testID="mobile-pr-merge-method"
                      title={MOBILE_COPY.pullRequestMergeMethodLabel}
                    />
                  </View>
                ) : null}
                {merge.step?.kind === "confirm" ? (
                  <>
                    <ListNote
                      text={`${repository} · ${merge.step.branches}`}
                      testID="mobile-pr-merge-target"
                    />
                    {merge.step.state.headSha !== reviewedHead || pendingNewHeadSha ? (
                      <ListRow
                        label={t("Review the new revision")}
                        detail={t(
                          "New revision. Review the files and checks again before merging.",
                        )}
                        onPress={() => {
                          merge.cancel();
                          setTab("changes");
                          void loadAll(true);
                        }}
                        testID="mobile-pr-merge-recheck"
                      />
                    ) : null}
                    <ListNote
                      text={mergeConfirmationCopy(
                        merge.step.mode,
                        switchTarget.number,
                        merge.step.state.headSha,
                        merge.method,
                        merge.step.state.mergeOptions,
                      )}
                    />
                    {mergeSkipNotice}
                    <ListRow
                      accessory="none"
                      label={
                        merge.step.mode === "merge"
                          ? MOBILE_COPY.pullRequestMergeConfirm(numberLabel)
                          : MOBILE_COPY.pullRequestMergeWhenReadyConfirm
                      }
                      labelTone={colors.accent}
                      onPress={pendingNewHeadSha ? undefined : () => void merge.confirm()}
                      testID="mobile-pr-merge-confirm"
                    />
                    <ListRow
                      accessory="none"
                      label={MOBILE_COPY.pullRequestMergeCancel}
                      labelTone={colors.textSecondary}
                      last={merge.notice === undefined}
                      onPress={merge.cancel}
                      testID="mobile-pr-merge-cancel"
                    />
                  </>
                ) : merge.step === undefined ? (
                  <>
                    {canMerge ? (
                      <ListRow
                        accessory="none"
                        last={!canEnable && !canCancel && !merge.notice}
                        label={MOBILE_COPY.pullRequestMergeAction}
                        labelTone={colors.accent}
                        onPress={() => void merge.begin("merge")}
                        testID="mobile-pr-merge-open"
                      />
                    ) : null}
                    {canEnable ? (
                      <ListRow
                        accessory="none"
                        label={MOBILE_COPY.pullRequestMergeWhenReadyAction}
                        labelTone={colors.accent}
                        last={!mergeWhenReadyOn && merge.notice === undefined}
                        onPress={() => void merge.begin("when-ready")}
                        testID="mobile-pr-merge-when-ready-open"
                      />
                    ) : null}
                    {canCancel ? (
                      <ListRow
                        accessory="none"
                        label={MOBILE_COPY.pullRequestMergeWhenReadyOff}
                        labelTone={colors.danger}
                        last={merge.notice === undefined}
                        onPress={() => void merge.turnOffMergeWhenReady()}
                        testID="mobile-pr-merge-when-ready-off"
                      />
                    ) : null}
                  </>
                ) : merge.step.kind === "confirm-stack" ? null : (
                  <View style={{ paddingVertical: space.md }}>
                    <ActivityIndicator color={colors.accent} />
                  </View>
                )}
                {merge.notice === undefined ? null : (
                  <ListNote last testID="mobile-pr-merge-notice" text={tShared(merge.notice)} />
                )}
              </ListSection>
            )}
          </>
        ) : null}

        {tab === "changes" ? (
          <>
            <ListSection
              footer={
                observed?.diffTruncated === true
                  ? t("The diff hit the host's limit; later lines or files may be missing.")
                  : undefined
              }
              testID="mobile-pr-files"
              title={
                observed !== undefined && observed.files.length > 0
                  ? `${MOBILE_COPY.pullRequestSectionFiles} (${observed.files.length})`
                  : MOBILE_COPY.pullRequestSectionFiles
              }
            >
              {reviewChanged ? <ListNote text={reviewChanged} tone={colors.textSecondary} /> : null}
              {detailLoading && observed === undefined ? (
                <View style={{ paddingVertical: space.md }}>
                  <ActivityIndicator color={colors.accent} />
                </View>
              ) : observed === undefined || observed.files.length === 0 ? (
                <ListNote last text={MOBILE_COPY.pullRequestNoFiles} tone={colors.textSecondary} />
              ) : (
                <>
                  {canReview ? (
                    <ListRow
                      label={draft.hideReviewed ? t("Show all files") : t("Hide reviewed")}
                      detail={progress}
                      labelTone={colors.accent}
                      accessory="none"
                      onPress={() => change({ hideReviewed: !draft.hideReviewed })}
                      last={visibleFiles.length === 0}
                      testID="mobile-pr-hide-reviewed"
                    />
                  ) : null}
                  {shownFiles.map((file, index) => (
                    <ListRow
                      key={file.path}
                      label={file.path}
                      ellipsizeMode="middle"
                      accessory={reviewed.has(file.path) ? "check" : "chevron"}
                      accessibilityLabel={
                        reviewed.has(file.path)
                          ? t`${file.path}, reviewed, ${diffstatText(file.additions, file.deletions)}`
                          : `${file.path}, ${diffstatText(file.additions, file.deletions)}`
                      }
                      last={index === shownFiles.length - 1}
                      onPress={() => setOpenedDiffPath(file.path)}
                      testID={`mobile-pr-file-${index}`}
                      value={diffstatText(file.additions, file.deletions)}
                      valueMarks={diffstatMarks(file.additions, file.deletions, colors)}
                    />
                  ))}
                </>
              )}
            </ListSection>

            <ListSection
              testID="mobile-pr-commits"
              title={
                observed !== undefined && observed.commits.length > 0
                  ? `${MOBILE_COPY.pullRequestSectionCommits} (${observed.commits.length})`
                  : MOBILE_COPY.pullRequestSectionCommits
              }
            >
              {observed === undefined || observed.commits.length === 0 ? (
                <ListNote
                  last
                  text={MOBILE_COPY.pullRequestNoCommits}
                  tone={colors.textSecondary}
                />
              ) : (
                observed.commits.map((commit, index) => (
                  <ListRow
                    detail={
                      commit.author.length > 0
                        ? `${commit.oid.slice(0, 7)} · ${formatScreenshotSafeLabel(commit.author)}`
                        : commit.oid.slice(0, 7)
                    }
                    icon="git-commit-outline"
                    key={commit.oid}
                    label={formatScreenshotSafeLabel(commit.messageHeadline)}
                    last={index === observed.commits.length - 1}
                    testID={`mobile-pr-commit-${index}`}
                  />
                ))
              )}
            </ListSection>
          </>
        ) : null}

        {tab === "conversation" ? (
          <>
            {draftLineComments.length > 0 && reviewForm !== null ? (
              <ListSection title={t("Your review")}>{reviewForm}</ListSection>
            ) : null}
            {observed &&
            !observed.reviews.length &&
            !observed.comments.length &&
            canDiscuss ? null : (
              <ListSection
                testID="mobile-pr-conversation"
                title={MOBILE_COPY.pullRequestSectionConversation}
              >
                {detailLoading && observed === undefined ? (
                  <View style={{ paddingVertical: space.md }}>
                    <ActivityIndicator color={colors.accent} />
                  </View>
                ) : observed === undefined ||
                  (observed.reviews.length === 0 && observed.comments.length === 0) ? (
                  <ListNote
                    last
                    text={MOBILE_COPY.pullRequestNoConversation}
                    tone={colors.textSecondary}
                  />
                ) : (
                  <>
                    {observed.reviews.map((item, index) => (
                      <View key={`review-${item.author}-${index}`} style={styles.timelineItem}>
                        <View style={styles.timelineWho}>
                          <Text style={styles.timelineAuthor}>
                            {formatScreenshotSafeLabel(
                              item.author.length === 0 ? t("Unknown reviewer") : item.author,
                            )}
                          </Text>
                          <Text
                            style={[
                              styles.timelineState,
                              { color: forgeStatusInk(pullRequestReviewTone(item.state), colors) },
                            ]}
                          >
                            {REVIEW_WORD[item.state]}
                          </Text>
                        </View>
                        {item.body.trim().length > 0 ? (
                          <PullRequestMarkdown text={item.body} />
                        ) : null}
                        {!gitlab ? (
                          <PullRequestReactionsRow
                            disabled={hostStale || actionBusy}
                            onToggle={toggleReaction}
                            reactions={item.reactions}
                            subjectId={item.id}
                            testID={`mobile-pr-review-reactions-${index}`}
                          />
                        ) : null}
                      </View>
                    ))}
                    {observed.comments.map((item, index) => (
                      <View key={`comment-${item.author}-${index}`} style={styles.timelineItem}>
                        <View style={styles.timelineWho}>
                          <Text style={styles.timelineAuthor}>
                            {formatScreenshotSafeLabel(
                              item.author.length === 0 ? t("Unknown author") : item.author,
                            )}
                          </Text>
                          <Text style={styles.timelineState}>{t("commented")}</Text>
                        </View>
                        {item.body.trim().length > 0 ? (
                          <PullRequestMarkdown text={item.body} />
                        ) : null}
                        {!gitlab ? (
                          <PullRequestReactionsRow
                            disabled={hostStale || actionBusy}
                            onToggle={toggleReaction}
                            reactions={item.reactions}
                            subjectId={item.id}
                            testID={`mobile-pr-comment-reactions-${index}`}
                          />
                        ) : null}
                      </View>
                    ))}
                  </>
                )}
              </ListSection>
            )}

            {orphanReplies.length ? (
              <ListSection title={t("Unsent replies")} testID="mobile-pr-unavailable-replies">
                <ListNote
                  text={t(
                    "These threads are no longer open here. You can copy or discard your replies.",
                  )}
                  tone={colors.textSecondary}
                />
                {orphanReplies.map((reply) => (
                  <View key={reply.id} style={styles.timelineItem}>
                    <Text selectable style={styles.buttonText}>
                      {reply.body}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setReply(reply.id, undefined)}
                      style={styles.button}
                    >
                      <Text style={styles.buttonDangerText}>{t("Discard reply")}</Text>
                    </Pressable>
                  </View>
                ))}
              </ListSection>
            ) : null}
            {!hostStale && openReviewThreads.length > 0 ? (
              <ListSection
                testID="mobile-pr-review-threads"
                title={MOBILE_COPY.pullRequestOpenReviewThreads}
              >
                {openReviewThreads.map(({ reply, ...thread }, index) => (
                  <View key={thread.id} style={styles.timelineItem}>
                    <Text style={styles.meta}>
                      {[
                        thread.path === "" ? t("General") : thread.path,
                        thread.outdated ? "outdated" : undefined,
                        thread.author === "" ? undefined : formatScreenshotSafeLabel(thread.author),
                      ]
                        .filter((part): part is string => part !== undefined)
                        .join(" · ")}
                    </Text>
                    {thread.excerpt.length > 0 ? (
                      <Text style={styles.buttonText}>
                        {formatScreenshotSafeLabel(thread.excerpt)}
                      </Text>
                    ) : null}
                    {reply !== undefined ? (
                      <View style={{ gap: space.xs }}>
                        <TextInput
                          accessibilityLabel={MOBILE_COPY.pullRequestReplyPlaceholder}
                          multiline
                          editable={canDiscuss && !actionBusy}
                          onChangeText={(body) => setReply(thread.id, body)}
                          placeholder={MOBILE_COPY.pullRequestReplyPlaceholder}
                          placeholderTextColor={colors.textTertiary}
                          style={styles.textarea}
                          testID={`mobile-pr-reply-input-${index}`}
                          value={reply.body}
                        />
                        <View style={styles.actionBar}>
                          <Pressable
                            accessibilityRole="button"
                            disabled={!canDiscuss || actionBusy || reply.body.trim().length === 0}
                            onPress={() =>
                              void runAction(
                                {
                                  kind: "reply",
                                  ...targetPayload,
                                  reviewThreadId: thread.id,
                                  body: reply.body.trim(),
                                },
                                t("Posted your reply."),
                                () => {
                                  if (readDraft()?.replies.includes(reply))
                                    setReply(thread.id, undefined);
                                },
                              )
                            }
                            style={[
                              styles.button,
                              styles.buttonPrimary,
                              !canDiscuss || actionBusy || reply.body.trim().length === 0
                                ? styles.buttonDisabled
                                : null,
                            ]}
                            testID={`mobile-pr-reply-send-${index}`}
                          >
                            <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                              {MOBILE_COPY.pullRequestPostReply}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={actionBusy}
                            onPress={() => setReply(thread.id, undefined)}
                            style={styles.button}
                          >
                            <Text style={styles.buttonText}>
                              {MOBILE_COPY.pullRequestMergeCancel}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.actionBar}>
                        <Pressable
                          accessibilityRole="button"
                          disabled={!canDiscuss || actionBusy}
                          onPress={() => setReply(thread.id, "")}
                          style={styles.button}
                          testID={`mobile-pr-reply-open-${index}`}
                        >
                          <Text style={styles.buttonText}>{MOBILE_COPY.pullRequestReply}</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                ))}
              </ListSection>
            ) : null}

            {!hostStale &&
            showLabelsSection &&
            readContext !== undefined &&
            (readContext.labels.length > 0 || !merged) ? (
              <ListSection
                testID="mobile-pr-labels"
                title={readContext.labels.length ? MOBILE_COPY.pullRequestSectionLabels : undefined}
              >
                {readContext.labels.length === 0 ? null : (
                  <View style={styles.labelsWrap}>
                    {readContext.labels.map((labelName) => (
                      <Pressable
                        accessibilityLabel={t`Remove label ${labelName}`}
                        accessibilityRole="button"
                        disabled={actionBusy || merged}
                        key={labelName}
                        onPress={() =>
                          void runAction(
                            { kind: "labels", ...targetPayload, add: [], remove: [labelName] },
                            t`Removed label ${labelName}.`,
                          )
                        }
                        style={styles.labelChip}
                        testID={`mobile-pr-label-remove-${labelName}`}
                      >
                        <Text style={styles.labelChipText}>{`${labelName} ×`}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {availableLabels.length > 0 && !merged ? (
                  <>
                    <ListRow
                      accessory="none"
                      label={MOBILE_COPY.pullRequestAddLabel(availableLabels.length)}
                      labelTone={colors.accent}
                      last={!labelsExpanded}
                      onPress={() => setLabelsExpanded((openLabels) => !openLabels)}
                      testID="mobile-pr-labels-expand"
                    />
                    {labelsExpanded ? (
                      <View style={styles.labelsWrap}>
                        {availableLabels.map((labelName) => (
                          <Pressable
                            accessibilityLabel={t`Add label ${labelName}`}
                            accessibilityRole="button"
                            disabled={actionBusy}
                            key={labelName}
                            onPress={() =>
                              void runAction(
                                { kind: "labels", ...targetPayload, add: [labelName], remove: [] },
                                t`Added label ${labelName}.`,
                              )
                            }
                            style={styles.labelChip}
                            testID={`mobile-pr-label-add-${labelName}`}
                          >
                            <Text style={styles.labelChipText}>{`+ ${labelName}`}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </>
                ) : null}
              </ListSection>
            ) : null}

            {!hostStale && mayAct ? (
              <ListSection testID="mobile-pr-actions" title={MOBILE_COPY.pullRequestSectionActions}>
                {actionContext !== undefined && actionContext.status !== "read" ? (
                  <ListNote
                    text={pullRequestActionContextCopy(actionContext, switchTarget.forge)}
                    tone={colors.textSecondary}
                  />
                ) : null}

                <View style={styles.formBox}>
                  <TextInput
                    accessibilityLabel={MOBILE_COPY.pullRequestCommentPlaceholder}
                    multiline
                    editable={canDiscuss && !actionBusy}
                    onChangeText={(comment) => change({ comment })}
                    placeholder={MOBILE_COPY.pullRequestCommentPlaceholder}
                    placeholderTextColor={colors.textTertiary}
                    style={styles.textarea}
                    testID="mobile-pr-comment-input"
                    value={commentDraft}
                  />
                  <View style={styles.actionBar}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={!canDiscuss || actionBusy || commentDraft.trim().length === 0}
                      onPress={() =>
                        void runAction(
                          { kind: "comment", ...targetPayload, body: commentDraft.trim() },
                          t("Posted your comment."),
                          () => {
                            if (readDraft()?.comment === commentDraft) change({ comment: "" });
                          },
                        )
                      }
                      style={[
                        styles.button,
                        styles.buttonPrimary,
                        !canDiscuss || actionBusy || commentDraft.trim().length === 0
                          ? styles.buttonDisabled
                          : null,
                      ]}
                      testID="mobile-pr-action-comment"
                    >
                      <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                        {MOBILE_COPY.pullRequestPostComment}
                      </Text>
                    </Pressable>
                    <Text style={styles.meta}>{postsAs}</Text>
                  </View>
                </View>

                {draftLineComments.length === 0 ? reviewForm : null}

                {!merged && (!gitlab || canDiscuss) ? (
                  <ListRow
                    accessory="none"
                    label={
                      gitlab
                        ? closed
                          ? t("Reopen merge request")
                          : t("Close merge request")
                        : closed
                          ? MOBILE_COPY.pullRequestReopenAction
                          : MOBILE_COPY.pullRequestCloseAction
                    }
                    labelTone={closed ? colors.accent : colors.danger}
                    last={actionNotice === undefined}
                    onPress={
                      actionBusy
                        ? undefined
                        : () =>
                            void runAction(
                              closed
                                ? { kind: "reopen", ...targetPayload }
                                : { kind: "close", ...targetPayload },
                              closed ? t`Reopened the ${noun}.` : t`Closed the ${noun}.`,
                            )
                    }
                    testID={closed ? "mobile-pr-action-reopen" : "mobile-pr-action-close"}
                  />
                ) : null}

                {actionNotice === undefined ? null : (
                  <ListNote
                    last
                    testID="mobile-pr-action-notice"
                    text={actionNotice.text}
                    tone={actionNotice.tone === "done" ? colors.success : colors.danger}
                  />
                )}
              </ListSection>
            ) : null}
          </>
        ) : null}

        {!gitlab && tab === "guide" ? (
          <PullRequestGuideSection
            error={tShared(guideError)}
            loading={guideLoading}
            onOpenFile={(path) => setOpenedDiffPath(path)}
            view={guideView}
          />
        ) : null}
      </KeyboardScroll>
      <BottomSheet
        visible={reviewPreview !== undefined}
        onClose={() => setReviewPreview(undefined)}
        title={
          reviewPreview === undefined
            ? t("Confirm review")
            : REVIEW_ACTIONS[reviewPreview.kind].label
        }
        testID="mobile-pr-review-preview"
      >
        {reviewPreview !== undefined ? (
          <ScrollView contentContainerStyle={styles.formBox}>
            <Text
              style={styles.buttonText}
            >{`${repository} ${numberLabel} · ${headBranch} → ${baseBranch} · ${reviewPreview.headSha.slice(0, 7)}`}</Text>
            <Text style={styles.meta}>{postsAs}</Text>
            {reviewChanged ? <Text style={styles.meta}>{reviewChanged}</Text> : null}
            {pendingNewHeadSha ? (
              <Text
                style={[styles.meta, { color: colors.danger }]}
              >{t`New revision ${pendingNewHeadSha.slice(0, 7)}. Review the files and check any line comments and notes again.`}</Text>
            ) : null}
            {reviewNote.trim().length > 0 ? (
              <Text style={styles.buttonText}>{reviewNote.trim()}</Text>
            ) : null}
            {draftLineComments.map((draft) => (
              <View key={draft.id} style={styles.timelineItem}>
                <Text style={styles.meta}>{`${draft.path}:${draft.line} (${draft.side})`}</Text>
                <Text style={styles.code}>{draft.text}</Text>
                <Text style={styles.buttonText}>{draft.body}</Text>
              </View>
            ))}
            {confirmBlocked ? (
              <Text
                style={[styles.meta, { color: colors.danger }]}
              >{t`Close this preview and refresh the ${noun} before posting.`}</Text>
            ) : null}
            <View style={styles.actionBar}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setReviewPreview(undefined)}
                style={styles.button}
                testID="mobile-pr-review-cancel"
              >
                <Text style={styles.buttonText}>{MOBILE_COPY.pullRequestMergeCancel}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={confirmBlocked}
                onPress={postReview}
                style={[
                  styles.button,
                  styles.buttonPrimary,
                  confirmBlocked ? styles.buttonDisabled : null,
                ]}
                testID="mobile-pr-review-confirm"
              >
                <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                  {t("Post review")}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        ) : null}
      </BottomSheet>
      <PullRequestChecksSheet
        checks={sortedObservedChecks}
        total={checks?.meter?.total}
        reviewUrl={observed?.url}
        onClose={() => setChecksSheetOpen(false)}
        truncated={checksTruncated}
        visible={checksSheetOpen}
      />
    </ScreenBody>
  );
}
