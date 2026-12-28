import { MAX_ISSUE_ACTION_COMMENT_BYTES } from "@octant/contracts/issue-actions";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Linking,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { relativeTimeLabel } from "../hosts/accessActivityPresentation";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { useNewThread } from "../inbox/NewThreadContext";
import { ScreenBody } from "../navigation/ScreenBody";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { StageHeaderBar, type StageBarControls } from "../navigation/StageHeaderBar";
import { PullRequestMarkdown } from "../pulls/PullRequestMarkdownView";
import { hasFullForgeAccess, hostHealthIsStale } from "../pulls/pullRequestPresentation";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { BottomSheet } from "../ui/BottomSheet";
import { KeyboardScroll } from "../ui/KeyboardScroll";
import { ForgeStatePill } from "../ui/ForgeStatePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { IssueChoiceSheet } from "./IssueChoiceSheet";
import { IssueButton, IssueField } from "./issueControls";
import {
  readIssueAnswers,
  readIssueDetail,
  type IssueAnswers,
  type IssueDetail,
} from "./issueDetail";
import { issueDrafts } from "./issueDrafts";
import {
  issueActionTarget,
  linearIssueState,
  issueReference,
  issueRouteKey,
  utf8Bytes,
  type MobileIssueRouteParams,
} from "./issuePresentation";
import { issueStateIcon, issueStateInk } from "../ui/statusPresentation";
import { ISSUES_COPY } from "./issuesCopy";
import { useIssueAnswer, type IssueAnswer } from "./useIssueAnswer";

type OpenSheet = "status" | "labels" | "people" | "close";

/** Opens a tracker's own page; nothing but https leaves the app. */
function openPage(url: string): void {
  if (url.startsWith("https://")) void Linking.openURL(url).catch(() => undefined);
}

/**
 * One issue: its text and comments, a thread to start from it, and the
 * person's answers. Everything goes through the computer it was read on, with
 * the accounts signed in there.
 */
export function IssueDetailScreen(props: {
  readonly issue: MobileIssueRouteParams;
  /** On the workbench the page has the stage's own bar. */
  readonly stageBar?: StageBarControls | undefined;
}) {
  const { hostId, issue } = props.issue;
  const issueKey = issueRouteKey(props.issue);
  const reference = issueReference(issue);
  const number = issue.forge === "github" ? `#${issue.number}` : issue.identifier;
  const { colors } = useTheme();
  const { transportForHost, health } = useMobileSession();
  const { lastStanding } = useMobileThreads();
  const { startCheckoutThreadFromIssue } = useNewThread();
  const transport = transportForHost(hostId);
  const standing = lastStanding(hostId);
  const mayRead = hasFullForgeAccess(standing);
  // Not yet answered is not a refusal.
  const accessRefused = standing !== undefined && !mayRead;
  const offline = transport === undefined || hostHealthIsStale(hostId, health);

  const [detail, setDetail] = useState<IssueDetail>();
  const [unread, setUnread] = useState<{ readonly text: string; readonly again: boolean }>();
  const [answers, setAnswers] = useState<IssueAnswers>();
  const [refreshing, setRefreshing] = useState(false);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (transport === undefined || !mayRead) {
      setRefreshing(false);
      return;
    }
    const stop = new AbortController();
    void Promise.all([
      readIssueDetail(transport, issue, stop.signal).then((answer) => {
        if (stop.signal.aborted) return;
        if (answer.status === "read") {
          setDetail(answer.value);
          setUnread(undefined);
        } else setUnread(answer);
      }),
      readIssueAnswers(transport, issue, stop.signal).then((answer) => {
        if (!stop.signal.aborted) setAnswers(answer);
      }),
    ]).then(() => {
      if (!stop.signal.aborted) setRefreshing(false);
    });
    return () => stop.abort();
    // The key stands for the issue, whose params are a new object on each render.
  }, [issueKey, mayRead, reads, transport]);
  const refresh = useCallback(() => {
    setRefreshing(true);
    setReads((count) => count + 1);
  }, []);

  const [comment, setComment] = useState(() => issueDrafts.read(issueKey));
  const commentNow = useRef(comment);
  commentNow.current = comment;
  const changeComment = (text: string) => {
    setComment(text);
    issueDrafts.keep(issueKey, text);
  };
  const [sheet, setSheet] = useState<OpenSheet>();
  const [linkCopied, setLinkCopied] = useState(false);
  const { busy, notice, send: sendAnswer } = useIssueAnswer(transport);
  // Which part of the page the last answer belongs to, where its outcome stands.
  const [answered, setAnswered] = useState<"facts" | "comment">("comment");
  const send = useCallback(
    async (answer: IssueAnswer, part: "facts" | "comment", onDone?: () => void) => {
      setSheet(undefined);
      setAnswered(part);
      const result = await sendAnswer(answer);
      if (result.done) onDone?.();
      // A refusal often means the issue is no longer what the page shows.
      if (result.done || result.reread) setReads((count) => count + 1);
    },
    [sendAnswer],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        content: {
          paddingTop: space.sm,
          paddingBottom: space.xl,
          width: "100%",
          maxWidth: 820,
          alignSelf: "center",
        },
        lead: {
          paddingHorizontal: space.md + 4,
          paddingBottom: space.md,
          alignItems: "flex-start",
          gap: 8,
        },
        title: {
          color: colors.textStrong,
          fontSize: typography.title.fontSize,
          fontWeight: typography.title.fontWeight,
          letterSpacing: typography.title.letterSpacing,
        },
        meta: { color: colors.textSecondary, fontSize: typography.detail.fontSize },
        actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
        prose: { paddingHorizontal: space.md, paddingVertical: space.sm },
        comment: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm + 2,
          gap: 6,
        },
        commentRule: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        who: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
        author: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
        },
        when: { color: colors.textSecondary, fontSize: typography.meta.fontSize },
        form: { paddingHorizontal: space.md, paddingVertical: space.sm + 2, gap: space.sm },
        loading: { paddingVertical: space.xl },
      }),
    [colors],
  );

  const stateInk = detail === undefined ? undefined : issueStateInk(detail.state, colors);
  const header =
    props.stageBar === undefined ? (
      <ScreenHeader
        subtitle={issue.forge === "github" ? `${issue.owner}/${issue.name}` : ISSUES_COPY.linear}
        title={number}
        titleTone={stateInk}
      />
    ) : (
      <StageHeaderBar
        actions={[
          {
            label: ISSUES_COPY.refresh,
            icon: "refresh-outline",
            onPress: refresh,
            disabled: refreshing,
            testID: "mobile-issue-stage-refresh",
          },
        ]}
        controls={props.stageBar}
        subtitle={issue.forge === "github" ? `${issue.owner}/${issue.name}` : ISSUES_COPY.linear}
        title={number}
        titleTone={stateInk}
      />
    );

  const context = answers?.status === "offered" ? answers.context : undefined;
  const github = context?.forge === "github" ? context : undefined;
  const linear = context?.forge === "linear" ? context : undefined;
  const target = issueActionTarget(issue);
  const mayWrite = !offline && !busy;
  const mayTriage = mayWrite && (github?.canTriage === true || linear?.canWrite === true);
  const mayComment = mayWrite && (github?.canComment === true || linear?.canWrite === true);
  const labels = github?.labels ?? linear?.labels.map((label) => label.name) ?? detail?.labels;
  const people =
    github?.assignees ??
    (linear === undefined
      ? detail?.assignee === undefined
        ? undefined
        : [detail.assignee]
      : linear.assignee === undefined
        ? []
        : [linear.assignee.name]);
  const labelChoices = useMemo(() => {
    if (github !== undefined)
      return [...new Set([...github.repositoryLabels, ...github.labels])].map((name) => ({
        id: name,
        label: name,
      }));
    if (linear === undefined) return [];
    // A label the team's list left out keeps its name here.
    const offered = new Set(linear.teamLabels.map(({ id }) => id));
    return [...linear.teamLabels, ...linear.labels.filter(({ id }) => !offered.has(id))].map(
      ({ id, name }) => ({ id, label: name }),
    );
  }, [github, linear]);
  const commentBytes = utf8Bytes(comment);
  const commentTooLong = commentBytes > MAX_ISSUE_ACTION_COMMENT_BYTES[issue.forge];
  const withheld =
    github?.archived === true
      ? ISSUES_COPY.archived
      : linear?.canWrite === false
        ? ISSUES_COPY.linearReadOnly
        : github !== undefined && !github.canComment
          ? github.locked
            ? ISSUES_COPY.locked
            : ISSUES_COPY.refusal("missing-permission", "github")
          : answers?.status === "withheld"
            ? answers.text
            : undefined;
  const noticeRow = (part: "facts" | "comment", last: boolean) =>
    busy && answered === part ? (
      <ListNote last={last} text={ISSUES_COPY.sending} />
    ) : notice === undefined || answered !== part ? null : (
      <ListNote
        last={last}
        testID="mobile-issue-answer-notice"
        text={notice.text}
        {...(notice.tone === "caution" ? { icon: "warning-outline" as const } : {})}
        tone={
          notice.tone === "done"
            ? colors.success
            : notice.tone === "failed"
              ? colors.danger
              : colors.textPrimary
        }
      />
    );
  const factsNotice =
    noticeRow("facts", true) ??
    (github !== undefined && !github.canTriage && !github.archived ? (
      <ListNote last testID="mobile-issue-no-triage" text={ISSUES_COPY.mayNotTriage} />
    ) : null);
  const joined = (names: ReadonlyArray<string> | undefined, none: string) =>
    names === undefined || names.length === 0
      ? none
      : names.map((name) => formatScreenshotSafeLabel(name)).join(", ");

  return (
    <ScreenBody style={styles.fill}>
      {header}
      <KeyboardScroll
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl onRefresh={refresh} refreshing={refreshing} tintColor={colors.accent} />
        }
        testID="mobile-issue-detail"
      >
        {accessRefused ? (
          <ListSection testID="mobile-issue-needs-access">
            <ListNote last text={ISSUES_COPY.needsFullAccess} />
          </ListSection>
        ) : offline ? (
          <ListSection testID="mobile-issue-offline">
            <ListNote
              icon="warning-outline"
              last
              text={detail === undefined ? ISSUES_COPY.offline : ISSUES_COPY.offlineKept}
            />
          </ListSection>
        ) : unread !== undefined ? (
          <ListSection testID="mobile-issue-unread">
            <ListNote last={!unread.again} text={unread.text} tone={colors.danger} />
            {unread.again ? (
              <ListRow
                accessory="none"
                icon="refresh-outline"
                label={ISSUES_COPY.tryAgain}
                labelTone={colors.accent}
                last
                onPress={refresh}
                testID="mobile-issue-try-again"
              />
            ) : null}
          </ListSection>
        ) : detail?.stale === true ? (
          <ListSection testID="mobile-issue-stale">
            <ListNote icon="time-outline" last text={ISSUES_COPY.stale} />
          </ListSection>
        ) : null}

        {detail === undefined ? (
          unread === undefined && !accessRefused && !offline ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : null
        ) : (
          <>
            <View style={styles.lead}>
              <ForgeStatePill
                icon={issueStateIcon(detail.state)}
                ink={issueStateInk(detail.state, colors)}
                label={formatScreenshotSafeLabel(detail.state.label)}
                testID="mobile-issue-state"
              />
              <Text accessibilityRole="header" style={styles.title}>
                {formatScreenshotSafeLabel(detail.title, 256)}
              </Text>
              {detail.author === undefined || detail.createdAt === undefined ? null : (
                <Text style={styles.meta}>
                  {ISSUES_COPY.openedBy(
                    formatScreenshotSafeLabel(detail.author),
                    relativeTimeLabel(detail.createdAt),
                  )}
                </Text>
              )}
              <View style={styles.actions}>
                <IssueButton
                  disabled={offline}
                  label={ISSUES_COPY.startThread}
                  onPress={() =>
                    startCheckoutThreadFromIssue({
                      hostId,
                      reference,
                      title: detail.title,
                      issue:
                        issue.forge === "github"
                          ? {
                              issueContext: {
                                owner: issue.owner,
                                name: issue.name,
                                number: issue.number,
                              },
                            }
                          : {
                              linearIssueContext: {
                                id: issue.issueId,
                                ...(issue.accountRef === undefined
                                  ? {}
                                  : { accountRef: issue.accountRef }),
                              },
                            },
                      ...(issue.forge === "github"
                        ? { repository: `${issue.owner}/${issue.name}` }
                        : {}),
                    })
                  }
                  primary
                  testID="mobile-issue-start-thread"
                />
                <IssueButton
                  label={ISSUES_COPY.openOn(issue.forge)}
                  onPress={() => openPage(detail.url)}
                  role="link"
                  testID="mobile-issue-open-external"
                />
                <IssueButton
                  label={linkCopied ? ISSUES_COPY.linkCopied : ISSUES_COPY.copyLink}
                  onPress={() => {
                    void Clipboard.setStringAsync(detail.url)
                      .then(() => {
                        setLinkCopied(true);
                        AccessibilityInfo.announceForAccessibility(ISSUES_COPY.linkCopied);
                        setTimeout(() => setLinkCopied(false), 1_500);
                      })
                      .catch(() => undefined);
                  }}
                  testID="mobile-issue-copy-link"
                />
              </View>
            </View>

            <ListSection testID="mobile-issue-facts">
              {linear === undefined ? null : (
                <ListRow
                  detail={formatScreenshotSafeLabel(linear.state.name)}
                  detailTone={issueStateInk(linearIssueState(linear.state), colors)}
                  label={ISSUES_COPY.status}
                  onPress={mayTriage ? () => setSheet("status") : undefined}
                  testID="mobile-issue-status"
                />
              )}
              <ListRow
                detail={joined(labels, ISSUES_COPY.noLabels)}
                label={ISSUES_COPY.labels}
                onPress={mayTriage ? () => setSheet("labels") : undefined}
                testID="mobile-issue-labels"
              />
              <ListRow
                detail={joined(people, ISSUES_COPY.noAssignee)}
                label={issue.forge === "github" ? ISSUES_COPY.assignees : ISSUES_COPY.assignee}
                last={factsNotice === null}
                onPress={mayTriage ? () => setSheet("people") : undefined}
                testID="mobile-issue-people"
              />
              {factsNotice}
            </ListSection>

            <ListSection testID="mobile-issue-description" title={ISSUES_COPY.description}>
              {detail.body.trim() === "" ? (
                <ListNote last text={ISSUES_COPY.noDescription} />
              ) : (
                <>
                  <View style={styles.prose}>
                    <PullRequestMarkdown text={detail.body} />
                  </View>
                  {detail.bodyCut ? (
                    <ListNote last text={ISSUES_COPY.descriptionCut(issue.forge)} />
                  ) : null}
                </>
              )}
            </ListSection>

            <ListSection testID="mobile-issue-comments" title={ISSUES_COPY.comments}>
              {detail.older > 0 ? (
                <ListNote text={ISSUES_COPY.olderComments(detail.older, issue.forge)} />
              ) : null}
              {detail.comments.length === 0 ? (
                <ListNote last text={ISSUES_COPY.noComments} />
              ) : (
                detail.comments.map((entry, index) => (
                  <View
                    key={`${entry.at}:${index}`}
                    style={[
                      styles.comment,
                      index === detail.comments.length - 1 ? null : styles.commentRule,
                    ]}
                  >
                    <View style={styles.who}>
                      <Text style={styles.author}>{formatScreenshotSafeLabel(entry.author)}</Text>
                      <Text style={styles.when}>{relativeTimeLabel(entry.at)}</Text>
                    </View>
                    <PullRequestMarkdown text={entry.body} />
                    {entry.cut ? <Text style={styles.when}>{ISSUES_COPY.commentCut}</Text> : null}
                  </View>
                ))
              )}
            </ListSection>

            {offline ? null : (
              <ListSection testID="mobile-issue-answer" title={ISSUES_COPY.yourAnswer}>
                {withheld === undefined ? null : (
                  <ListNote
                    last={
                      !(answers?.status === "withheld" && answers.again) &&
                      github?.canChangeState !== true
                    }
                    testID="mobile-issue-answer-withheld"
                    text={withheld}
                  />
                )}
                {answers?.status === "withheld" && answers.again ? (
                  <ListRow
                    accessory="none"
                    icon="refresh-outline"
                    label={ISSUES_COPY.tryAgain}
                    labelTone={colors.accent}
                    last
                    onPress={refresh}
                    testID="mobile-issue-answer-again"
                  />
                ) : null}
                {answers === undefined ? (
                  <ActivityIndicator color={colors.accent} style={styles.prose} />
                ) : null}
                {github?.canComment === true || linear?.canWrite === true ? (
                  <View style={styles.form}>
                    <IssueField
                      editable={!busy}
                      label={ISSUES_COPY.commentPlaceholder}
                      onChangeText={changeComment}
                      tall
                      testID="mobile-issue-comment-input"
                      value={comment}
                    />
                    {commentTooLong ? (
                      <Text
                        accessibilityLiveRegion="polite"
                        style={[styles.meta, { color: colors.danger }]}
                      >
                        {ISSUES_COPY.commentTooLong(issue.forge)}
                      </Text>
                    ) : null}
                    <View style={styles.actions}>
                      <IssueButton
                        busy={busy && answered === "comment"}
                        disabled={!mayComment || comment.trim() === "" || commentTooLong}
                        label={ISSUES_COPY.postComment}
                        onPress={() =>
                          void send(
                            { kind: "comment", ...target, body: comment.trim() } as IssueAnswer,
                            "comment",
                            () => {
                              // Words typed while it was sent are the next comment.
                              if (commentNow.current === comment) changeComment("");
                            },
                          )
                        }
                        primary
                        testID="mobile-issue-comment-post"
                      />
                      <Text style={styles.meta}>
                        {github === undefined
                          ? ISSUES_COPY.postsAsYou
                          : ISSUES_COPY.postsAs(github.login)}
                      </Text>
                    </View>
                  </View>
                ) : null}
                {noticeRow("comment", github?.canChangeState !== true)}
                {github?.canChangeState === true ? (
                  <ListRow
                    accessory="none"
                    icon={github.open ? "checkmark-circle-outline" : "refresh-outline"}
                    label={github.open ? ISSUES_COPY.close : ISSUES_COPY.reopen}
                    labelTone={colors.accent}
                    last
                    onPress={
                      !mayWrite
                        ? undefined
                        : github.open
                          ? () => setSheet("close")
                          : () => void send({ kind: "reopen", ...target } as IssueAnswer, "comment")
                    }
                    testID={github.open ? "mobile-issue-close" : "mobile-issue-reopen"}
                  />
                ) : null}
              </ListSection>
            )}
          </>
        )}
      </KeyboardScroll>

      <BottomSheet
        onClose={() => setSheet(undefined)}
        size="fitted"
        testID="mobile-issue-close-sheet"
        title={ISSUES_COPY.closeTitle}
        visible={sheet === "close"}
      >
        <ListSection>
          {(["completed", "not-planned"] as const).map((reason, index) => (
            <ListRow
              accessory="none"
              detail={ISSUES_COPY.closeHelp[reason]}
              key={reason}
              label={ISSUES_COPY.closeReasons[reason]}
              last={index === 1}
              onPress={() =>
                void send({ kind: "close", ...target, reason } as IssueAnswer, "comment")
              }
              testID={`mobile-issue-close-${reason}`}
            />
          ))}
        </ListSection>
      </BottomSheet>
      {linear === undefined ? null : (
        <>
          <BottomSheet
            onClose={() => setSheet(undefined)}
            size="half"
            testID="mobile-issue-status-sheet"
            title={ISSUES_COPY.status}
            visible={sheet === "status"}
          >
            <KeyboardScroll>
              <ListSection>
                {[...linear.states]
                  .sort((a, b) => a.position - b.position)
                  .map((state, index, states) => (
                    <ListRow
                      accessory={state.id === linear.state.id ? "check" : "none"}
                      key={state.id}
                      label={formatScreenshotSafeLabel(state.name)}
                      labelTone={issueStateInk(linearIssueState(state), colors)}
                      last={index === states.length - 1}
                      onPress={() =>
                        state.id === linear.state.id
                          ? setSheet(undefined)
                          : void send(
                              { kind: "set-state", ...target, stateId: state.id } as IssueAnswer,
                              "facts",
                            )
                      }
                      testID={`mobile-issue-status-${state.id}`}
                    />
                  ))}
              </ListSection>
            </KeyboardScroll>
          </BottomSheet>
          <BottomSheet
            onClose={() => setSheet(undefined)}
            size="half"
            testID="mobile-issue-people-sheet"
            title={ISSUES_COPY.assignee}
            visible={sheet === "people"}
          >
            <KeyboardScroll>
              <ListSection>
                {[{ id: undefined, name: ISSUES_COPY.nobody }, ...linear.members].map(
                  (member, index, members) => (
                    <ListRow
                      accessory={member.id === linear.assignee?.id ? "check" : "none"}
                      key={member.id ?? "nobody"}
                      label={formatScreenshotSafeLabel(member.name)}
                      last={index === members.length - 1}
                      onPress={() =>
                        member.id === linear.assignee?.id
                          ? setSheet(undefined)
                          : void send(
                              {
                                kind: "assign",
                                ...target,
                                ...(member.id === undefined ? {} : { assigneeId: member.id }),
                              } as IssueAnswer,
                              "facts",
                            )
                      }
                      testID={`mobile-issue-assignee-${member.id ?? "nobody"}`}
                    />
                  ),
                )}
              </ListSection>
            </KeyboardScroll>
          </BottomSheet>
        </>
      )}
      <IssueChoiceSheet
        choices={labelChoices}
        chosen={github?.labels ?? linear?.labels.map((label) => label.id) ?? []}
        none={ISSUES_COPY.noOffered.labels}
        onClose={() => setSheet(undefined)}
        onSave={(changes) =>
          void send({ kind: "labels", ...target, ...changes } as IssueAnswer, "facts")
        }
        searchLabel={ISSUES_COPY.searchLabels}
        testID="mobile-issue-labels-sheet"
        title={ISSUES_COPY.labels}
        visible={sheet === "labels"}
      />
      {github === undefined ? null : (
        <IssueChoiceSheet
          choices={github.assignable.map((login) => ({ id: login, label: login }))}
          chosen={github.assignees}
          none={ISSUES_COPY.noOffered.people}
          onClose={() => setSheet(undefined)}
          onSave={(changes) =>
            void send({ kind: "assignees", ...target, ...changes } as IssueAnswer, "facts")
          }
          searchLabel={ISSUES_COPY.searchPeople}
          testID="mobile-issue-assignees-sheet"
          title={ISSUES_COPY.assignees}
          visible={sheet === "people"}
        />
      )}
    </ScreenBody>
  );
}
