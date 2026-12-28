import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  loadMobileCheckoutThread,
  loadMobilePullRequestDiff,
  MobileInboxFailure,
  observeMobilePullRequest,
  type MobileDiffFile,
  type MobileRemoteTransport,
  type MobileTestSkips,
} from "@octant/client-runtime";
import { loadMobilePullRequestGuide } from "@octant/client-runtime/pull-request-guide-client";
import type {
  CodeOperationCommand,
  CodePullRequestReview,
  CodePullRequestReviewObserved,
  ThreadWithCheckout,
} from "@octant/contracts";
import { CreatePullRequestSheet } from "../pulls/CreatePullRequestSheet";
import { ChangedFilePager } from "../pulls/ChangedFilePager";
import { FailedChecksButton, openExternalCheckUrl } from "../pulls/PullRequestChecksSheet";
import type {
  PullRequestGuideAnchor,
  PullRequestGuideView,
} from "@octant/contracts/pull-request-guide";
import { markedText } from "../ui/markedText";
import { diffstatText, diffstatMarks, numberedDiffLines } from "../panes/threadPanesPresentation";
import { mergeConfirmationCopy, testSkipNotice } from "./pullRequestMergePresentation";
import { usePullRequestMerge } from "./usePullRequestMerge";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { useTheme } from "../../design-system/theme";
import { fonts } from "../../design-system/tokens";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { Icon } from "../ui/Icon";
import { PULL_REQUEST_CHECK } from "../pulls/pullRequestPresentation";
import {
  STATUS_GLYPH_ICONS,
  statusInk,
  forgeStatusInk,
  pullRequestStateInk,
} from "../ui/statusPresentation";
import { t, tShared } from "../language/translate";

const RUNNING_GUIDE_REFRESH_MS = 3_000;

export interface PullRequestReviewPanelProps {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly watchingOnly?: boolean | undefined;
  readonly confirmOperation?:
    | ((command: CodeOperationCommand) => Promise<string | undefined>)
    | undefined;
}

interface OpenedFileTarget {
  readonly path: string;
  readonly anchor?: PullRequestGuideAnchor;
}

type DiffLoadState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly operationId: string }
  | (MobileTestSkips & {
      readonly status: "ready";
      readonly operationId: string;
      readonly files: ReadonlyArray<MobileDiffFile>;
    })
  | { readonly status: "error"; readonly operationId: string; readonly message: string };

function anchorLabel(anchor: PullRequestGuideAnchor): string {
  return anchor.startLine === anchor.endLine
    ? `${String(anchor.path)}:${anchor.startLine}`
    : `${String(anchor.path)}:${anchor.startLine}–${anchor.endLine}`;
}

function anchorRangeLabel(anchor: PullRequestGuideAnchor): string {
  return anchor.startLine === anchor.endLine
    ? t`Line ${anchor.startLine}`
    : t`Lines ${anchor.startLine}–${anchor.endLine}`;
}

export function PullRequestReviewPanel(props: PullRequestReviewPanelProps) {
  const { colors } = useTheme();
  const [review, setReview] = useState<CodePullRequestReview | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [projectId, setProjectId] = useState<string | undefined>();
  const [loadedThread, setLoadedThread] = useState<ThreadWithCheckout | undefined>();
  const [createPrOpen, setCreatePrOpen] = useState(false);
  const [guideView, setGuideView] = useState<PullRequestGuideView | undefined>();
  const [guideBusy, setGuideBusy] = useState(false);
  const [guideError, setGuideError] = useState<string | undefined>();
  const [openedFile, setOpenedFile] = useState<OpenedFileTarget | undefined>();
  const [diffState, setDiffState] = useState<DiffLoadState>({ status: "idle" });
  const refreshRunRef = useRef(0);
  const diffRunRef = useRef(0);

  const refresh = useCallback(async () => {
    const run = (refreshRunRef.current += 1);
    setBusy(true);
    setError(undefined);
    setGuideView(undefined);
    setGuideError(undefined);
    setOpenedFile(undefined);
    setDiffState({ status: "idle" });
    try {
      const thread = await loadMobileCheckoutThread(props.transport, props.threadId);
      const next = await observeMobilePullRequest({
        transport: props.transport,
        threadId: thread.id,
        checkoutId: thread.checkoutId,
      });
      if (refreshRunRef.current !== run) return;
      const nextProjectId = String(thread.projectId);
      setProjectId(nextProjectId);
      setLoadedThread(thread);
      setReview(next);
      if (next.state === "observed") {
        setGuideBusy(true);
        const headSha = next.headSha;
        try {
          const guide = await loadMobilePullRequestGuide({
            transport: props.transport,
            target: {
              projectId: nextProjectId,
              baseRepository: next.baseRepository,
              number: next.number,
            },
            ...(headSha === undefined ? {} : { headSha }),
          });
          if (refreshRunRef.current !== run) return;
          setGuideView(guide);
          setGuideError(undefined);
        } catch (caught) {
          if (refreshRunRef.current !== run) return;
          setGuideError(
            caught instanceof Error ? caught.message : t("The review guide is unavailable."),
          );
        } finally {
          if (refreshRunRef.current === run) setGuideBusy(false);
        }
      }
    } catch (cause) {
      if (refreshRunRef.current !== run) return;
      setError(
        cause instanceof MobileInboxFailure
          ? cause.message
          : t("Could not observe the linked pull request."),
      );
    } finally {
      if (refreshRunRef.current === run) setBusy(false);
    }
  }, [props.threadId, props.transport]);

  useEffect(() => {
    void refresh();
    return () => {
      refreshRunRef.current += 1;
      diffRunRef.current += 1;
    };
  }, [refresh]);

  const guideRunning = guideView?.running === true;
  const observedReview = review?.state === "observed" ? review : undefined;
  useEffect(() => {
    if (!guideRunning || observedReview === undefined || projectId === undefined) return;
    let cancelled = false;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const poll = () => {
      if (cancelled || !isActive()) return;
      void loadMobilePullRequestGuide({
        transport: props.transport,
        target: {
          projectId,
          baseRepository: observedReview.baseRepository,
          number: observedReview.number,
        },
        ...(observedReview.headSha === undefined ? {} : { headSha: observedReview.headSha }),
      })
        .then((nextGuide) => {
          if (cancelled) return;
          setGuideView(nextGuide);
          setGuideError(undefined);
        })
        .catch(() => undefined);
    };
    let timer: ReturnType<typeof setTimeout> | undefined = isActive()
      ? setTimeout(poll, RUNNING_GUIDE_REFRESH_MS)
      : undefined;
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            if (next === "active") {
              clearTimeout(timer);
              poll();
            } else {
              clearTimeout(timer);
              timer = undefined;
            }
          })
        : undefined;
    return () => {
      cancelled = true;
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [guideRunning, guideView, observedReview, projectId, props.transport]);

  const openChangedFile = useCallback(
    (observed: CodePullRequestReviewObserved, target: OpenedFileTarget) => {
      setOpenedFile(target);
      const operationId = String(observed.operationId);
      if (
        (diffState.status === "ready" || diffState.status === "loading") &&
        diffState.operationId === operationId
      ) {
        return;
      }
      const run = (diffRunRef.current += 1);
      setDiffState({ status: "loading", operationId });
      void loadMobilePullRequestDiff(props.transport, {
        threadId: props.threadId,
        operationId,
        diff: {
          contentId: String(observed.diff.contentId),
          byteLength: observed.diff.byteLength,
          ...(observed.diff.truncated === undefined ? {} : { truncated: observed.diff.truncated }),
        },
      }).then((result) => {
        if (diffRunRef.current !== run) return;
        if (result.status === "ready") {
          setDiffState({
            status: "ready",
            operationId,
            ...result.value,
          });
        } else {
          setDiffState({ status: "error", operationId, message: result.message });
        }
      });
    },
    [diffState, props.threadId, props.transport],
  );

  const mergeTarget =
    review?.state === "observed" && projectId !== undefined
      ? { projectId, baseRepository: review.baseRepository, number: review.number }
      : undefined;

  const merge = usePullRequestMerge({
    transport: props.transport,
    target: mergeTarget,
    onMerged: () => void refresh(),
  });
  const mergeStep = merge.step;
  const mergeNotice = merge.notice;

  const styles = useMemo(
    () =>
      StyleSheet.create({
        block: {
          marginTop: mobileSpacing.md,
          gap: mobileSpacing.sm,
          flex: 1,
        },
        title: {
          ...mobileTypography.title,
          color: colors.textStrong,
        },
        section: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
          marginTop: mobileSpacing.sm,
        },
        meta: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        help: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        // A caution that asks nothing of the person: the reading ink, set apart
        // by the warning glyph in the strong ink rather than by amber.
        caution: { flexDirection: "row", alignItems: "flex-start", gap: mobileSpacing.sm },
        cautionMark: { marginTop: 3 },
        cautionText: {
          ...mobileTypography.body,
          flex: 1,
          color: colors.textPrimary,
        },
        error: {
          ...mobileTypography.body,
          color: colors.danger,
        },
        link: {
          ...mobileTypography.body,
          color: colors.accent,
        },
        actionRow: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: mobileSpacing.md,
        },
        fileList: {
          maxHeight: 160,
        },
        file: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
          fontFamily: fonts.mono,
        },
        fileRow: {
          paddingVertical: 4,
        },
        guideStops: {
          gap: mobileSpacing.sm,
        },
        stop: {
          gap: 4,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.separator,
        },
        stopHeader: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
        },
        stopTitle: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        // A decision waits on the person: its glyph is amber, its word is not.
        decision: { flexDirection: "row", alignItems: "center", gap: 4 },
        decisionBadge: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
          fontWeight: "600",
        },
        anchors: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
          marginTop: 2,
        },
        anchorLink: {
          ...mobileTypography.caption,
          color: colors.accent,
          fontFamily: fonts.mono,
        },
        diffScroll: {
          maxHeight: 320,
        },
        diffLine: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
          fontFamily: fonts.mono,
        },
        diffAdded: {
          color: colors.forgeOpen,
        },
        diffRemoved: {
          color: colors.forgeClosed,
        },
        diffHunk: {
          color: colors.textSecondary,
        },
        diffAnchorLine: {
          backgroundColor: colors.control,
        },
      }),
    [colors],
  );
  const cautionMark = (
    <Icon color={colors.textStrong} name="warning-outline" size={16} style={styles.cautionMark} />
  );

  if (busy && review === undefined) {
    return <ActivityIndicator color={colors.accent} />;
  }

  if (error !== undefined && review === undefined) {
    return (
      <View style={styles.block}>
        <Text style={styles.error}>{tShared(error)}</Text>
        <Pressable onPress={() => void refresh()} testID="mobile-pr-retry">
          <Text style={styles.link}>{t("Retry")}</Text>
        </Pressable>
      </View>
    );
  }

  if (review === undefined) return null;

  if (review.state !== "observed") {
    if (review.state === "none") {
      return (
        <View style={styles.block} testID="mobile-pr-none">
          <Text style={styles.help}>{t("No linked pull request for this branch.")}</Text>
          {props.watchingOnly !== true &&
          loadedThread !== undefined &&
          loadedThread.executionPolicy !== "plan" ? (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCreatePrOpen(true)}
                testID="mobile-pr-create-open"
              >
                <Text style={styles.link}>{t("Create pull request…")}</Text>
              </Pressable>
              <CreatePullRequestSheet
                confirmOperation={props.confirmOperation}
                onClose={() => setCreatePrOpen(false)}
                onCreated={() => void refresh()}
                thread={loadedThread}
                transport={props.transport}
                visible={createPrOpen}
              />
            </>
          ) : null}
        </View>
      );
    }
    return (
      <Text style={styles.error} testID="mobile-pr-unavailable">
        {t("Pull request observation is unavailable on this host.")}
      </Text>
    );
  }

  // The thread reads evidence on demand. Only use the batch for this observation.
  const skipNotice =
    diffState.status === "ready" &&
    diffState.operationId === review.operationId &&
    !error &&
    review.headSha &&
    review.freshness === "fresh" &&
    !review.ambiguous &&
    !review.staleSections.includes("diff")
      ? testSkipNotice(
          openedFile
            ? {
                ...diffState,
                skips: diffState.skips.filter((skip) => skip.path === openedFile.path),
              }
            : diffState,
        )
      : undefined;
  const skipCaution = skipNotice ? (
    <View style={styles.caution}>
      {cautionMark}
      <Text style={styles.cautionText} testID="mobile-pr-test-skips">
        {tShared(skipNotice)}
      </Text>
    </View>
  ) : null;

  if (openedFile !== undefined) {
    const summaryFile = review.files.find((file) => file.path === openedFile.path);
    const parsedFile =
      diffState.status === "ready"
        ? diffState.files.find((file) => file.path === openedFile.path)
        : undefined;
    const numbered = parsedFile === undefined ? [] : numberedDiffLines(parsedFile.lines);
    const anchor = openedFile.anchor;
    const anchorVerified =
      anchor !== undefined && guideView?.stale === false && review.headSha !== undefined;
    return (
      <ChangedFilePager
        backLabel={t("Back to pull request")}
        backTestID="mobile-pr-file-back"
        files={review.files}
        onBack={() => setOpenedFile(undefined)}
        onOpen={(path) => openChangedFile(review, { path })}
        path={openedFile.path}
        style={styles.block}
        testID="mobile-pr-file-view"
      >
        <Text style={styles.title} testID="mobile-pr-file-path">
          {openedFile.path}
        </Text>
        <Text style={styles.meta}>
          {summaryFile === undefined
            ? t("Changed file")
            : markedText(
                diffstatText(summaryFile.additions, summaryFile.deletions),
                diffstatMarks(summaryFile.additions, summaryFile.deletions, colors),
              )}
          {anchor === undefined ? "" : ` · ${anchorRangeLabel(anchor)}`}
        </Text>
        {skipCaution}
        {anchor !== undefined && !anchorVerified ? (
          <View style={styles.caution}>
            {cautionMark}
            <Text style={styles.cautionText} testID="mobile-pr-file-anchor-stale">
              {guideView?.stale === true
                ? t`Written for an older push (${anchorRangeLabel(anchor)} may have moved), so no lines are highlighted here.`
                : t`Guide freshness is unknown (${anchorRangeLabel(anchor)} may have moved), so no lines are highlighted here.`}
            </Text>
          </View>
        ) : null}
        {diffState.status === "ready" && diffState.truncated ? (
          <View style={styles.caution}>
            {cautionMark}
            <Text style={styles.cautionText} testID="mobile-pr-file-truncated">
              {t(
                "The pull request diff hit the phone's diff limit; later changes or anchor lines may be missing. Open the desktop host for the full patch.",
              )}
            </Text>
          </View>
        ) : null}
        {diffState.status === "loading" ? (
          <ActivityIndicator color={colors.accent} />
        ) : diffState.status === "error" ? (
          <Text style={styles.error}>{tShared(diffState.message)}</Text>
        ) : parsedFile === undefined ? (
          <Text style={styles.help} testID="mobile-pr-file-no-diff">
            {diffState.status === "ready" && diffState.truncated
              ? t(
                  "This file's patch was cut off at the phone's diff limit. Open the desktop host to read it.",
                )
              : t("No diff lines are available for this file on the phone.")}
          </Text>
        ) : parsedFile.binary ? (
          <Text style={styles.help}>{t("Binary file.")}</Text>
        ) : (
          <ScrollView key={openedFile.path} nestedScrollEnabled style={styles.diffScroll}>
            {numbered.map((line, index) => {
              const inAnchor =
                anchorVerified &&
                line.newNumber !== undefined &&
                line.newNumber >= anchor.startLine &&
                line.newNumber <= anchor.endLine;
              const prefix =
                line.newNumber !== undefined
                  ? `${String(line.newNumber).padStart(4, " ")} `
                  : line.oldNumber !== undefined
                    ? `${String(line.oldNumber).padStart(4, " ")} `
                    : "     ";
              return (
                <Text
                  key={`${index}:${line.text}`}
                  style={[
                    styles.diffLine,
                    line.kind === "added"
                      ? styles.diffAdded
                      : line.kind === "removed"
                        ? styles.diffRemoved
                        : line.kind === "hunk" || line.kind === "meta"
                          ? styles.diffHunk
                          : null,
                    inAnchor ? styles.diffAnchorLine : null,
                  ]}
                  testID={inAnchor ? `mobile-pr-file-anchor-line-${line.newNumber}` : undefined}
                >
                  {prefix}
                  {line.text}
                </Text>
              );
            })}
          </ScrollView>
        )}
      </ChangedFilePager>
    );
  }

  const stateInk = pullRequestStateInk(review.pullRequestState, colors);
  const guide = guideView?.guide;
  const stops = guide?.stops ?? [];

  return (
    <View style={styles.block} testID="mobile-pr-review">
      <Text style={styles.title}>
        <Text style={{ color: stateInk }}>#{review.number}</Text>{" "}
        {formatScreenshotSafeLabel(review.title)}
      </Text>
      <Text style={styles.meta}>
        <Text style={{ color: stateInk }}>{review.pullRequestState}</Text> · {review.baseRepository}{" "}
        · {review.headBranch} → {review.baseBranch}
      </Text>
      <Text style={styles.meta}>
        {review.ambiguous
          ? t`freshness ${review.freshness} · waiting on stale sections`
          : t`freshness ${review.freshness}`}
      </Text>
      <FailedChecksButton checks={review.checks} reviewUrl={review.url} />
      {mergeStep?.kind !== "confirm" ? skipCaution : null}
      <View style={styles.guideStops} testID="mobile-pr-guide">
        <Text style={styles.section}>{t("Review guide")}</Text>
        {guideBusy && guideView === undefined ? (
          <Text style={styles.help}>{t("Reading the guide…")}</Text>
        ) : guideError !== undefined && guideView === undefined ? (
          <Text style={styles.help}>{tShared(guideError)}</Text>
        ) : guideView === undefined ? null : (
          <>
            {guideView.stale ? (
              <View style={styles.caution}>
                {cautionMark}
                <Text style={styles.cautionText} testID="mobile-pr-guide-stale">
                  {t("Written for an older push.")}
                </Text>
              </View>
            ) : guide !== undefined && review.headSha === undefined ? (
              <Text style={styles.help} testID="mobile-pr-guide-freshness-unknown">
                {t("Guide freshness could not be checked against the latest push.")}
              </Text>
            ) : null}
            {guideView.running ? (
              <Text style={styles.help}>{t("Writing a guide for this push…")}</Text>
            ) : null}
            {guide === undefined ? (
              <Text style={styles.help} testID="mobile-pr-guide-empty">
                {t("No guide for this push yet.")}
              </Text>
            ) : (
              <>
                <Text style={styles.meta}>
                  {stops.length === 1
                    ? t`${stops.length} stop · ${String(guide.modelId)} on ${guide.headSha.slice(0, 7)}`
                    : t`${stops.length} stops · ${String(guide.modelId)} on ${guide.headSha.slice(0, 7)}`}
                </Text>
                {stops.map((stop, stopIndex) => (
                  <View
                    key={stop.id}
                    style={styles.stop}
                    testID={`mobile-pr-guide-stop-${stopIndex}`}
                  >
                    <View style={styles.stopHeader}>
                      <Text style={styles.stopTitle}>
                        {stopIndex + 1}. {stop.title}
                      </Text>
                      {stop.needsDecision ? (
                        <View style={styles.decision}>
                          <Icon
                            color={statusInk(ASK_PRESENTATION["user-input"].tone, colors)}
                            name={STATUS_GLYPH_ICONS[ASK_PRESENTATION["user-input"].glyph]}
                            size={14}
                          />
                          <Text
                            style={styles.decisionBadge}
                            testID={`mobile-pr-guide-decision-${stop.id}`}
                          >
                            {t("Needs your decision")}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    {stop.why.length === 0 ? null : <Text style={styles.help}>{stop.why}</Text>}
                    {stop.anchors.length === 0 ? (
                      <Text style={styles.help}>{t("Not anchored to the diff.")}</Text>
                    ) : (
                      <View style={styles.anchors}>
                        {stop.anchors.map((anchor, anchorIndex) => (
                          <Pressable
                            accessibilityRole="button"
                            key={anchorLabel(anchor)}
                            onPress={() =>
                              openChangedFile(review, { path: String(anchor.path), anchor })
                            }
                            testID={`mobile-pr-guide-anchor-${stop.id}-${anchorIndex}`}
                          >
                            <Text style={styles.anchorLink}>{anchorLabel(anchor)}</Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                  </View>
                ))}
              </>
            )}
          </>
        )}
      </View>
      <Text style={styles.section}>{t("Changed files")}</Text>
      <ScrollView nestedScrollEnabled style={styles.fileList}>
        {review.files.map((file) => (
          <Pressable
            accessibilityRole="button"
            key={file.path}
            onPress={() => openChangedFile(review, { path: file.path })}
            style={styles.fileRow}
            testID={`mobile-pr-changed-file-${file.path}`}
          >
            <Text style={styles.file}>
              {file.path} (
              {markedText(
                diffstatText(file.additions, file.deletions),
                diffstatMarks(file.additions, file.deletions, colors),
              )}
              )
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <Text style={styles.section}>{t("Checks")}</Text>
      {review.checks.length === 0 ? (
        <Text style={styles.help}>{t("No checks reported.")}</Text>
      ) : (
        review.checks.slice(0, 8).map((check) =>
          check.detailsUrl === undefined ? (
            <Text key={check.name} style={styles.file}>
              {check.name}:{" "}
              <Text style={{ color: forgeStatusInk(PULL_REQUEST_CHECK[check.state].tone, colors) }}>
                {PULL_REQUEST_CHECK[check.state].label}
              </Text>
            </Text>
          ) : (
            <Pressable
              accessibilityRole="link"
              key={check.name}
              onPress={() => openExternalCheckUrl(check.detailsUrl ?? "", check.name)}
              style={styles.fileRow}
            >
              <Text style={[styles.file, { color: colors.accent }]}>
                {check.name}:{" "}
                <Text
                  style={{ color: forgeStatusInk(PULL_REQUEST_CHECK[check.state].tone, colors) }}
                >
                  {PULL_REQUEST_CHECK[check.state].label}
                </Text>{" "}
                ↗
              </Text>
            </Pressable>
          ),
        )
      )}
      <Text style={styles.help}>
        {t(
          "Focused review on the phone. Merging asks you first. Conflict resolution stays on the desktop host.",
        )}
      </Text>
      {mergeTarget !== undefined && review.pullRequestState === "open" ? (
        <View style={styles.block} testID="mobile-pr-merge">
          {mergeStep?.kind === "confirm" ? (
            <>
              <Text style={styles.meta}>{`${review.baseRepository} · ${mergeStep.branches}`}</Text>
              {review.headSha && review.headSha !== mergeStep.state.headSha ? (
                <Text style={styles.meta}>
                  {t("New revision. Review the files and checks again before merging.")}
                </Text>
              ) : null}
              <Text style={styles.meta}>
                {mergeConfirmationCopy(mergeStep.mode, review.number, mergeStep.state.headSha)}
              </Text>
              {mergeStep.skipNotice ? (
                <View style={styles.caution}>
                  {cautionMark}
                  <Text style={styles.cautionText} testID="mobile-pr-merge-skips">
                    {tShared(mergeStep.skipNotice)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.actionRow}>
                <Pressable
                  accessibilityRole="button"
                  onPress={merge.cancel}
                  testID="mobile-pr-merge-cancel"
                >
                  <Text style={styles.link}>{t("Cancel")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void merge.confirm()}
                  testID="mobile-pr-merge-confirm"
                >
                  <Text style={styles.link}>
                    {mergeStep.mode === "merge"
                      ? t`Merge #${review.number}`
                      : t("Merge when ready")}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : mergeStep === undefined ? (
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void merge.begin("merge")}
                testID="mobile-pr-merge-open"
              >
                <Text style={styles.link}>{t("Merge…")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void merge.begin("when-ready")}
                testID="mobile-pr-merge-when-ready-open"
              >
                <Text style={styles.link}>{t("Merge when ready…")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => void merge.turnOffMergeWhenReady()}
                testID="mobile-pr-merge-when-ready-off"
              >
                <Text style={styles.link}>{t("Turn off Merge when ready")}</Text>
              </Pressable>
            </View>
          ) : (
            <ActivityIndicator color={colors.accent} />
          )}
          {mergeNotice === undefined ? null : (
            <Text accessibilityRole="alert" style={styles.help} testID="mobile-pr-merge-notice">
              {tShared(mergeNotice)}
            </Text>
          )}
        </View>
      ) : null}
      {error !== undefined ? <Text style={styles.error}>{tShared(error)}</Text> : null}
    </View>
  );
}
