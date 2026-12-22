import type { ContinuationMessage } from "@octant/contracts/continue-on-desktop";
import { Fragment, useMemo, useRef, type ReactElement } from "react";
import * as Clipboard from "expo-clipboard";
import { StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { buildMobilePromptDeepLink } from "../../notifications/deepLinks";
import {
  chatAttemptStatusLabel,
  mobileCodeTurnTargets,
  mobileWorkTurnTargets,
  threadRoutineReceipts,
  type MobileCodeConversation,
  type MobileModelOption,
  type MobileProviderDirectoryEntry,
  type MobileRemoteTransport,
  type MobileTurnTargets,
} from "@octant/client-runtime";
import type {
  ChatAttachment,
  ChatAttempt,
  ChatContentReference,
  ReplyDetailLevel,
  WorkTurnState,
} from "@octant/contracts";
import { MOBILE_COPY } from "../../copy";
import { useAppearance } from "../../appearance/AppearanceContext";
import { mobileSpacing, mobileTypography } from "../../theme/tokens";
import { radii, useTheme } from "../../../design-system";
import { AttemptStatus } from "../../ui/AttemptStatus";
import { MessageBubble } from "../../ui/MessageBubble";
import { RoutineReceiptCard } from "../../ui/RoutineReceiptCard";
import { TranscriptHandoffDivider } from "../../ui/TranscriptHandoffDivider";
import {
  mobileChatTranscriptAnnotations,
  resolveMobileTranscriptHandoff,
  type MobileChatTranscriptAnnotations,
  type MobileTranscriptHandoffEntry,
} from "../../ui/transcriptHandoffPresentation";
import { MessageActionsDisabledContext } from "../../ui/MessageActionsDisabledContext";
import type { MessageActionItem } from "../../ui/MessageActions";
import {
  chatAttemptActivity,
  codeTurnActivity,
  isLiveChatAttempt,
  isLiveWorkTurn,
  workTurnActivity,
  type TurnActivity,
} from "./turnActivity";
import { TurnActivityView, TurnFilesView } from "./TurnActivityView";
import { ThreadWorkShelf } from "../../ui/ThreadWorkShelf";
import { placeAttachments } from "./attachmentPlacement";
import { chatTranscriptMessages } from "./chatTranscriptMessages";
import { SentAttachments, type SentAttachmentSource } from "./SentAttachments";
import { LoadEarlier, type LoadEarlierState } from "./LoadEarlier";
import type { useChatThread } from "./useChatThread";
import type { MarkedRow, TurnMark } from "./readingPositions";
import type { ConnectorAppTurn } from "./connectorApp";

type ChatThread = ReturnType<typeof useChatThread>;

export interface ThreadTranscriptProps {
  readonly workTurns: ReadonlyArray<WorkTurnState> | undefined;
  readonly codeConversation: MobileCodeConversation | undefined;
  readonly chat: ChatThread;
  /** A list row can identify a Tools off conversation before the view arrives. */
  readonly toolsOff?: boolean;
  readonly onContinueOnDesktop?:
    | ((turnId: string, message: ContinuationMessage) => void)
    | undefined;
  /** Opens a Code thread's changes; absent where they cannot be read. */
  readonly onOpenReview?: (() => void) | undefined;
  /** Opens a file a Code reply cites; absent where the host cannot be asked to place it. */
  readonly onOpenCitedFile?: ((path: string) => void) | undefined;
  /** A held transcript exposes no message actions, including local copy and speech. */
  readonly awaitingLiveRead?: boolean;
  readonly allowProductMutations: boolean;
  /** Fork from here and Rewind to here for one message; empty where none can run. */
  readonly turnActionsFor: (
    targets: MobileTurnTargets | undefined,
  ) => ReadonlyArray<MessageActionItem>;
  /** The thread's Reply detail level, the host's per-thread choice or its default. */
  readonly replyDetail: ReplyDetailLevel;
  /** Host-advertised models, for resolving provider and model names on handoff dividers. */
  readonly modelOptions?: ReadonlyArray<MobileModelOption>;
  /** Full provider directory (including disabled/unready accounts) for historical handoff labels. */
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  /**
   * A turn to bring into view, from a message search hit: its row is marked
   * so the screen can scroll to it. The id is the
   * one each mode keys its turns by: a Chat or Work turn id, or the operation
   * of a Code provider turn.
   */
  readonly focus?: {
    readonly turnId: string;
    readonly message?: ContinuationMessage | undefined;
    readonly onReplyOffset?: (offset: number) => void;
  };
  /** Present while the thread holds turns before the oldest one shown; the row offers them. */
  readonly earlier?: { readonly state: LoadEarlierState; readonly onLoad: () => void } | undefined;
  /** Where the thread's attachments are read for their pictures; absent, each shows its name. */
  readonly attachments?: SentAttachmentSource | undefined;
  /** The computer and thread a call's connector app is asked from; absent, no app is drawn. */
  readonly connectorApps?: Pick<ConnectorAppTurn, "transport" | "origin" | "threadId"> | undefined;
  /** Transport for lazy kept tool-call records on Full host-person sessions; absent otherwise. */
  readonly toolRecordsTransport?: MobileRemoteTransport | undefined;
}

export interface TranscriptRow extends MarkedRow {
  /** The turn a message search named. */
  readonly focused: boolean;
  /** Load earlier and the Chat head: they stay above the turns as earlier ones arrive. */
  readonly aboveTurns?: true;
  readonly node: ReactElement;
}

/**
 * The person's messages the runtime took into a turn while it ran. The agent
 * read them mid-turn rather than in a turn of their own, so they sit inside
 * that turn, after its reply, and say so, as on the desktop.
 */
function SteeredMessages(props: {
  readonly steered: WorkTurnState["steeredMessages"];
  readonly replyDetail: ReplyDetailLevel;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  if (props.steered === undefined || props.steered.length === 0) return null;
  return props.steered.map((entry) => (
    // No accessibilityLabel: on a View it would replace the message's own text
    // for a screen reader, and the visible heading already says how it was sent.
    <View key={entry.messageId} testID={`${props.testID}-${entry.messageId}`}>
      <Text
        style={{
          color: colors.textSecondary,
          fontSize: mobileTypography.meta.fontSize,
          textAlign: "right",
        }}
      >
        {MOBILE_COPY.steeredMessage}
      </Text>
      <MessageBubble body={entry.body} replyDetail={props.replyDetail} role="user" />
    </View>
  ));
}

function TurnFiles(props: {
  readonly activity: TurnActivity;
  readonly onReview?: (() => void) | undefined;
  readonly testID: string;
}) {
  return props.activity.files === undefined ? null : (
    <TurnFilesView files={props.activity.files} onReview={props.onReview} testID={props.testID} />
  );
}

const EMPTY_MODEL_OPTIONS: ReadonlyArray<MobileModelOption> = [];
const EMPTY_PROVIDER_DIRECTORY: ReadonlyArray<MobileProviderDirectoryEntry> = [];
// A fresh empty list on each render made the rows memo miss on every keystroke.
const NO_ATTACHMENTS: ReadonlyArray<ChatAttachment> = [];

/**
 * The transcript as rows, one per turn or message, so a list can draw only
 * those in view.
 */
export function useThreadTranscriptRows(
  props: ThreadTranscriptProps,
): ReadonlyArray<TranscriptRow> {
  const { colors } = useTheme();
  const { threadDensity } = useAppearance().preferences;
  // The list already separates its rows. Each Chat message gets one row,
  // whereas a Work or Code row holds the whole turn.
  const extra = threadDensity === "compact" ? 0 : threadDensity === "spacious" ? 8 : 4;
  const gap = mobileSpacing.xs + extra;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        transcript: { gap, paddingTop: extra },
        chatHead: { gap },
        emptyChat: {
          flexGrow: 1,
          justifyContent: "center",
          alignItems: "center",
          paddingVertical: mobileSpacing.xxl,
          paddingHorizontal: mobileSpacing.lg,
          gap: mobileSpacing.sm,
        },
        emptyTitle: {
          color: colors.textStrong,
          fontSize: mobileTypography.title.fontSize,
          fontWeight: "600",
          letterSpacing: -0.4,
          textAlign: "center",
        },
        emptyBody: {
          color: colors.textSecondary,
          fontSize: mobileTypography.body.fontSize,
          lineHeight: 20,
          textAlign: "center",
          maxWidth: 280,
        },
        metaBlock: { gap: gap / 2 },
        chipRow: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: mobileSpacing.xs,
        },
        chipRowUser: { justifyContent: "flex-end", marginTop: -2 },
        chip: {
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          maxWidth: "84%",
          minHeight: 26,
          paddingHorizontal: 9,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
          backgroundColor: colors.glassFillThin,
        },
        messageWithAttachments: { gap: gap / 2, paddingBottom: extra / 2 },
        chipLabel: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: mobileTypography.meta.fontSize,
        },
        metaText: {
          color: colors.textSecondary,
          fontSize: mobileTypography.meta.fontSize,
          lineHeight: 16,
        },
        warningText: {
          color: colors.danger,
          fontSize: mobileTypography.meta.fontSize,
          lineHeight: 16,
        },
      }),
    [colors, extra, gap],
  );
  const { chat, workTurns, codeConversation } = props;
  const modelOptions = props.modelOptions ?? EMPTY_MODEL_OPTIONS;
  const providerDirectory = props.providerDirectory ?? EMPTY_PROVIDER_DIRECTORY;
  const codeTurns = codeConversation?.turns;
  const history = props.toolsOff || chat.view?.thread.toolsOff ? chat.view : undefined;
  const view = history ? undefined : chat.view;
  const chatActionsRef = useRef({
    retry: chat.retry,
    completeWorkItem: chat.completeWorkItem,
    cancelWorkItem: chat.cancelWorkItem,
    completeFollowUp: chat.completeFollowUp,
  });
  chatActionsRef.current = {
    retry: chat.retry,
    completeWorkItem: chat.completeWorkItem,
    cancelWorkItem: chat.cancelWorkItem,
    completeFollowUp: chat.completeFollowUp,
  };
  const onOpenReviewRef = useRef(props.onOpenReview);
  onOpenReviewRef.current = props.onOpenReview;
  const onLoadEarlierRef = useRef(props.earlier?.onLoad);
  onLoadEarlierRef.current = props.earlier?.onLoad;
  const hasEarlier = props.earlier !== undefined;
  const earlierState = props.earlier?.state ?? "idle";
  const onOpenCitedFileRef = useRef(props.onOpenCitedFile);
  onOpenCitedFileRef.current = props.onOpenCitedFile;
  const hasOpenReview = props.onOpenReview !== undefined;
  const hasOpenCitedFile = props.onOpenCitedFile !== undefined;
  const focusTurnId = props.focus?.turnId;
  const appTransport = props.connectorApps?.transport;
  const appOrigin = props.connectorApps?.origin;
  const appThreadId = props.connectorApps?.threadId;
  const toolRecordsTransport = props.toolRecordsTransport;
  const attachmentsTransport = props.attachments?.transport;
  const attachmentsMode = props.attachments?.mode;
  const attachmentsThreadId = props.attachments?.threadId;
  const attachmentSource = useMemo<SentAttachmentSource | undefined>(
    () =>
      attachmentsTransport === undefined ||
      attachmentsMode === undefined ||
      attachmentsThreadId === undefined
        ? undefined
        : {
            transport: attachmentsTransport,
            mode: attachmentsMode,
            threadId: attachmentsThreadId,
          },
    [attachmentsMode, attachmentsThreadId, attachmentsTransport],
  );
  const messages = useMemo(() => (view === undefined ? [] : chatTranscriptMessages(view)), [view]);
  // A Chat's message holds no time; the turn it opened does.
  const sentAt = useMemo(
    () =>
      new Map(
        (view?.turns ?? []).map((turn) => [String(turn.userMessageRef.contentId), turn.createdAt]),
      ),
    [view],
  );
  const chatAnnotations = useMemo<MobileChatTranscriptAnnotations>(() => {
    if (view === undefined) {
      return { beforeContentId: new Map(), afterContentId: new Map(), trailing: [] };
    }
    const shownIds = new Set(messages.map((entry) => String(entry.content.contentId)));
    return mobileChatTranscriptAnnotations(view, modelOptions, providerDirectory, shownIds);
  }, [messages, modelOptions, providerDirectory, view]);
  const workHandoffs = useMemo(() => {
    const map = new Map<string, MobileTranscriptHandoffEntry>();
    if (workTurns === undefined) return map;
    for (let index = 0; index < workTurns.length; index += 1) {
      const turn = workTurns[index];
      if (turn === undefined) continue;
      const previous = index > 0 ? workTurns[index - 1] : undefined;
      const entry = resolveMobileTranscriptHandoff({
        previous: previous?.authority,
        current: turn.authority,
        handoff: turn.handoff,
        modelOptions,
        providerDirectory,
      });
      if (entry !== undefined) map.set(String(turn.turnId), entry);
    }
    return map;
  }, [modelOptions, providerDirectory, workTurns]);
  const codeHandoffs = useMemo(() => {
    const map = new Map<string, MobileTranscriptHandoffEntry>();
    if (codeTurns === undefined) return map;
    let previous: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
    for (const turn of codeTurns) {
      const current =
        turn.providerInstanceId !== undefined && turn.modelId !== undefined
          ? { providerInstanceId: turn.providerInstanceId, modelId: turn.modelId }
          : undefined;
      const entry = resolveMobileTranscriptHandoff({
        previous,
        current,
        handoff: turn.handoff,
        modelOptions,
        providerDirectory,
      });
      if (entry !== undefined) map.set(turn.operationId, entry);
      if (current !== undefined) previous = current;
    }
    return map;
  }, [codeTurns, modelOptions, providerDirectory]);
  const attachmentsByMessage = useMemo(
    () =>
      view === undefined
        ? new Map<string, ReadonlyArray<ChatAttachment>>()
        : placeAttachments({
            attachments: view.attachments,
            turns: view.turns,
            shownMessageIds: messages.map((entry) => String(entry.content.contentId)),
          }),
    [messages, view],
  );
  const looseAttachments = attachmentsByMessage.get("") ?? NO_ATTACHMENTS;
  const onReplyOffset =
    props.focus?.message?.role === "assistant" ? props.focus.onReplyOffset : undefined;
  const focusContentId =
    props.focus?.message?.contentId ??
    (focusTurnId === undefined || chat.view === undefined
      ? undefined
      : chat.view.turns
          .find((turn) => String(turn.id) === focusTurnId)
          ?.userMessageRef.contentId.toString());
  const { awaitingLiveRead = false, replyDetail, turnActionsFor, onContinueOnDesktop } = props;
  const allowProductMutations = !awaitingLiveRead && props.allowProductMutations;
  const { pendingPrompt, pendingFailure, activeAttempt, retryableAttempt } = chat;
  return useMemo(() => {
    const attachmentChips = (attachments: ReadonlyArray<ChatAttachment>, user: boolean) => (
      <SentAttachments
        attachments={attachments.map((attachment) => ({
          id: String(attachment.id),
          displayName: attachment.displayName,
          mediaType: attachment.mediaType,
          byteLength: attachment.byteLength,
          digest: attachment.digest,
        }))}
        source={attachmentSource}
        user={user}
      />
    );
    /** What a Work or Code turn's message was sent with, under that message. */
    const sentWithTurn = (
      attachments:
        | ReadonlyArray<{
            readonly attachmentId: unknown;
            readonly displayName: string;
            readonly mediaType: string;
            readonly byteLength: number;
            readonly digest: string;
          }>
        | undefined,
    ) =>
      attachments === undefined || attachments.length === 0 ? null : (
        <SentAttachments
          attachments={attachments.map((attachment) => ({
            id: String(attachment.attachmentId),
            displayName: attachment.displayName,
            mediaType: attachment.mediaType,
            byteLength: attachment.byteLength,
            digest: attachment.digest,
          }))}
          source={attachmentSource}
          user
        />
      );
    const appsFor = (
      mode: ConnectorAppTurn["mode"],
      threadId: string,
      turnId: string,
    ): ConnectorAppTurn | undefined =>
      appTransport === undefined || appOrigin === undefined
        ? undefined
        : { transport: appTransport, origin: appOrigin, mode, threadId, turnId };
    const promptActions = (
      input: Parameters<typeof buildMobilePromptDeepLink>[0],
    ): ReadonlyArray<MessageActionItem> =>
      awaitingLiveRead
        ? []
        : [
            {
              id: "copy-prompt-link",
              label: "Copy prompt link",
              icon: "link-outline",
              onPress: () => void Clipboard.setStringAsync(buildMobilePromptDeepLink(input)),
            },
          ];
    const messageActions = (
      turnId: string | undefined,
      message: ContinuationMessage,
      targets?: MobileTurnTargets,
    ): ReadonlyArray<MessageActionItem> => {
      if (awaitingLiveRead) return [];
      const actions = turnActionsFor(targets);
      if (turnId === undefined || onContinueOnDesktop === undefined) return actions;
      return [
        {
          id: "continue-on-desktop",
          label: "Continue on desktop",
          icon: "desktop-outline",
          onPress: () => onContinueOnDesktop(turnId, message),
        },
        ...actions,
      ];
    };
    const stableOpenReview = hasOpenReview ? () => onOpenReviewRef.current?.() : undefined;
    const stableOpenCitedFile = hasOpenCitedFile
      ? (path: string) => onOpenCitedFileRef.current?.(path)
      : undefined;
    // A search hit names a turn; its row is marked so the list can bring it into view.
    const focusMark = (focused: boolean, testID: string) => (focused ? { testID } : {});
    const rows: TranscriptRow[] = [];
    const row = (key: string, node: ReactElement, focused = false, mark?: TurnMark) =>
      rows.push({
        key,
        focused,
        node: (
          <MessageActionsDisabledContext.Provider value={awaitingLiveRead}>
            {node}
          </MessageActionsDisabledContext.Provider>
        ),
        ...(mark === undefined ? {} : { mark }),
      });
    const rowAboveTurns = (key: string, node: ReactElement) =>
      rows.push({ key, focused: false, aboveTurns: true, node });
    if (hasEarlier) {
      rowAboveTurns(
        "earlier",
        <LoadEarlier state={earlierState} onPress={() => onLoadEarlierRef.current?.()} />,
      );
    }

    // Only committed text belongs here. Ordinary Chat also draws loose content,
    // tool activity, prompt links and actions that can start another turn.
    if (history) {
      const byId = new Map(history.contents.map((body) => [body.contentId, body]));
      const textFor = (ref: ChatContentReference, role: "user" | "assistant") => {
        const content = byId.get(ref.contentId);
        return content?.role === role && content.digest === ref.digest ? content.body : undefined;
      };
      if (history.turns.length === 0)
        row("chat-empty", <Text style={styles.metaText}>No messages yet</Text>);
      for (const turn of history.turns) {
        const prompt = turn.userMessageRef;
        const attempt = turn.attempts.at(-1);
        const reply = attempt?.outcome === "completed" ? attempt.responseRefs[0] : undefined;
        const answer = reply ? (textFor(reply, "assistant") ?? "Reply unavailable.") : undefined;
        const pending = attempt?.outcome === "queued" || attempt?.outcome === "streaming";
        const focusReply = reply !== undefined && reply.contentId === focusContentId;
        const focused = prompt.contentId === focusContentId || focusReply;
        row(
          `chat:${prompt.contentId}`,
          <View style={styles.transcript} {...focusMark(focused, "mobile-thread-focused-message")}>
            <MessageBubble
              role="user"
              providerDirectory={providerDirectory}
              agentLabels={props.agentLabels}
              body={textFor(prompt, "user") ?? "Message content is unavailable."}
              at={turn.createdAt}
              testID={`mobile-message-${prompt.contentId}`}
            />
            {reply && answer !== undefined ? (
              <MessageBubble
                onReplyLayout={
                  focusReply && onReplyOffset
                    ? (event) => onReplyOffset(event.nativeEvent.layout.y)
                    : undefined
                }
                role="assistant"
                body={answer}
                parts={[{ kind: "markdown", text: answer }]}
                testID={`mobile-message-${reply.contentId}`}
              />
            ) : (
              <Text accessibilityLiveRegion="polite" style={styles.metaText}>
                {pending
                  ? "Waiting for a reply…"
                  : attempt?.outcome === "cancelled"
                    ? "The reply was cancelled."
                    : "No reply was received."}
              </Text>
            )}
          </View>,
          focused,
          { status: attempt?.outcome ?? "message" },
        );
      }
      return rows;
    }

    if (workTurns !== undefined) {
      if (workTurns.length === 0)
        row("work-empty", <Text style={styles.metaText}>{MOBILE_COPY.transcriptEmpty}</Text>);
      workTurns.forEach((turn, index) => {
        const handoff = workHandoffs.get(String(turn.turnId));
        row(
          `work:${String(turn.turnId)}`,
          <View
            style={styles.transcript}
            {...focusMark(String(turn.turnId) === focusTurnId, "mobile-thread-focused-turn")}
          >
            {handoff === undefined ? null : (
              <TranscriptHandoffDivider
                entry={handoff}
                testID={`mobile-work-handoff-${String(turn.turnId)}`}
              />
            )}
            <MessageBubble
              at={turn.acceptedAt}
              extraActions={promptActions({
                mode: "work",
                prompt: turn.prompt,
                projectId: String(turn.projectId),
              })}
              replyDetail={replyDetail}
              body={turn.prompt}
              providerDirectory={providerDirectory}
              agentLabels={props.agentLabels}
              role="user"
              testID={`mobile-work-prompt-${String(turn.turnId)}`}
              turnActions={messageActions(
                String(turn.turnId),
                { role: "user" },
                mobileWorkTurnTargets(workTurns, index, "user"),
              )}
            />
            {sentWithTurn(turn.attachments)}
            <TurnActivityView
              activity={workTurnActivity(turn)}
              connectorApps={appsFor("work", String(turn.threadId), String(turn.requestId))}
              live={isLiveWorkTurn(turn)}
              replyDetail={replyDetail}
              testID={`mobile-work-activity-${String(turn.turnId)}`}
              toolRecords={
                toolRecordsTransport === undefined
                  ? undefined
                  : {
                      transport: toolRecordsTransport,
                      mode: "work",
                      threadId: String(turn.threadId),
                      turnId: String(turn.requestId),
                    }
              }
            />
            {turn.response !== undefined && turn.response.length > 0 ? (
              <MessageBubble
                onReplyLayout={
                  String(turn.turnId) === focusTurnId && onReplyOffset
                    ? (event) => onReplyOffset(event.nativeEvent.layout.y)
                    : undefined
                }
                {...(turn.status === "completed" ? { at: turn.updatedAt } : {})}
                actionRow={index === workTurns.length - 1}
                {...(stableOpenCitedFile === undefined
                  ? {}
                  : { onOpenCitedFile: stableOpenCitedFile })}
                replyDetail={replyDetail}
                body={turn.response}
                role="assistant"
                testID={`mobile-work-reply-${String(turn.turnId)}`}
                turnActions={messageActions(
                  String(turn.turnId),
                  { role: "assistant" },
                  turn.status === "completed"
                    ? mobileWorkTurnTargets(workTurns, index, "assistant")
                    : undefined,
                )}
              />
            ) : turn.failure !== undefined ? (
              <Text style={styles.warningText}>{turn.failure.message}</Text>
            ) : null}
            <SteeredMessages
              replyDetail={replyDetail}
              steered={turn.steeredMessages}
              testID={`mobile-work-steered-${String(turn.turnId)}`}
            />
            <TurnFiles
              activity={workTurnActivity(turn)}
              testID={`mobile-work-files-${String(turn.turnId)}`}
            />
            {threadRoutineReceipts(turn.toolSteps).map((routine) => (
              <RoutineReceiptCard
                key={routine.routineId}
                routine={routine}
                testID={`mobile-work-routine-${routine.routineId}`}
              />
            ))}
          </View>,
          String(turn.turnId) === focusTurnId,
          {
            status: turn.status,
            files: turn.wroteFiles?.paths.length,
            truncated: turn.wroteFiles?.truncated,
          },
        );
      });
    }
    if (codeTurns !== undefined) {
      if (codeTurns.length === 0)
        row("code-empty", <Text style={styles.metaText}>{MOBILE_COPY.transcriptEmpty}</Text>);
      codeTurns.forEach((turn, turnIndex) => {
        const handoff = codeHandoffs.get(turn.operationId);
        row(
          `code:${turn.operationId}`,
          <View
            style={styles.transcript}
            {...focusMark(String(turn.operationId) === focusTurnId, "mobile-thread-focused-turn")}
          >
            {handoff === undefined ? null : (
              <TranscriptHandoffDivider
                entry={handoff}
                testID={`mobile-code-handoff-${turn.operationId}`}
              />
            )}
            {turn.prompt.length === 0 ? null : (
              <MessageBubble
                at={turn.startedAt}
                extraActions={promptActions({ mode: "code", prompt: turn.prompt })}
                replyDetail={replyDetail}
                body={turn.prompt}
                role="user"
                providerDirectory={providerDirectory}
                agentLabels={props.agentLabels}
                testID={`mobile-code-prompt-${turn.operationId}`}
                turnActions={messageActions(
                  turn.operationId,
                  { role: "user" },
                  mobileCodeTurnTargets(codeTurns, turnIndex, "user"),
                )}
              />
            )}
            {sentWithTurn(turn.attachments)}
            <TurnActivityView
              activity={codeTurnActivity(turn)}
              connectorApps={
                appThreadId === undefined
                  ? undefined
                  : appsFor("code", appThreadId, turn.operationId)
              }
              live={turn.status === "waiting"}
              replyDetail={replyDetail}
              testID={`mobile-code-activity-${turn.operationId}`}
            />
            {turn.assistant.map((part, index) => (
              <MessageBubble
                key={`${turn.operationId}-${index}`}
                onReplyLayout={
                  index === 0 && String(turn.operationId) === focusTurnId && onReplyOffset
                    ? (event) => onReplyOffset(event.nativeEvent.layout.y)
                    : undefined
                }
                replyDetail={replyDetail}
                body={part}
                {...(stableOpenCitedFile === undefined
                  ? {}
                  : { onOpenCitedFile: stableOpenCitedFile })}
                role="assistant"
                testID={`mobile-code-reply-${turn.operationId}-${index}`}
                turnActions={messageActions(
                  turn.operationId,
                  { role: "assistant" },
                  index === turn.assistant.length - 1
                    ? mobileCodeTurnTargets(codeTurns, turnIndex, "assistant")
                    : undefined,
                )}
                {...(index === turn.assistant.length - 1
                  ? {
                      actionRow: turnIndex === codeTurns.length - 1,
                      ...(turn.status === "completed" ? { at: turn.updatedAt } : {}),
                    }
                  : {})}
              />
            ))}
            <SteeredMessages
              replyDetail={replyDetail}
              steered={turn.steeredMessages}
              testID={`mobile-code-steered-${turn.operationId}`}
            />
            {/* A turn held at a usage limit says so once, in the working pill
            over the composer, with its reset; a line here repeated it. */}
            {turn.status === "failed" || turn.status === "interrupted" ? (
              <Text style={styles.warningText}>{chatAttemptStatusLabel(turn.status)}</Text>
            ) : null}
            <TurnFiles
              activity={codeTurnActivity(turn)}
              onReview={stableOpenReview}
              testID={`mobile-code-files-${turn.operationId}`}
            />
            {turn.routines.map((routine) => (
              <RoutineReceiptCard
                key={routine.routineId}
                routine={routine}
                testID={`mobile-code-routine-${routine.routineId}`}
              />
            ))}
          </View>,
          String(turn.operationId) === focusTurnId,
          { status: turn.status, files: turn.changedFiles?.total },
        );
      });
    }
    if (view !== undefined) {
      rowAboveTurns(
        "chat-head",
        <View style={styles.chatHead}>
          {pendingPrompt !== undefined ? (
            <Text style={styles.metaText} testID="mobile-chat-pending">
              Sending… {pendingPrompt}
            </Text>
          ) : null}
          {pendingFailure !== undefined ? (
            <Text style={styles.warningText} testID="mobile-chat-failure">
              {pendingFailure}
            </Text>
          ) : null}
          {activeAttempt !== undefined ? (
            <AttemptStatus outcome={activeAttempt.outcome} testID="mobile-thread-attempt-status" />
          ) : retryableAttempt !== undefined ? (
            <AttemptStatus
              outcome={retryableAttempt.outcome}
              testID="mobile-thread-attempt-status"
            />
          ) : null}
          {view.thread.handoffWarning !== undefined ? (
            <Text style={styles.warningText} testID="mobile-thread-handoff-warning">
              {MOBILE_COPY.handoffWarning}
            </Text>
          ) : null}
          <ThreadWorkShelf
            items={view.workItems}
            {...(view.followUp === undefined ? {} : { followUp: view.followUp })}
            {...(allowProductMutations
              ? {
                  onCompleteItem: (item) => chatActionsRef.current.completeWorkItem(item),
                  onCancelItem: (item) => chatActionsRef.current.cancelWorkItem(item),
                  onCompleteFollowUp: (followUp) =>
                    chatActionsRef.current.completeFollowUp(followUp),
                }
              : {})}
          />
          {looseAttachments.length > 0 || view.citations.length > 0 ? (
            <View style={styles.metaBlock} testID="mobile-thread-meta">
              {looseAttachments.length > 0 ? attachmentChips(looseAttachments, false) : null}
              {view.citations.map((citation) => (
                <Text key={String(citation.citationId)} style={styles.metaText}>
                  {MOBILE_COPY.citationLabel}: {citation.sourceTitle}
                </Text>
              ))}
            </View>
          ) : null}
        </View>,
      );
      if (messages.length === 0)
        row(
          "chat-empty",
          <View style={styles.emptyChat} testID="mobile-thread-empty">
            <Text style={styles.emptyTitle}>{MOBILE_COPY.threadStart}</Text>
            <Text style={styles.emptyBody}>{MOBILE_COPY.threadStartHelp}</Text>
          </View>,
        );
      let lastAssistantIndex = -1;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const role = messages[i]?.content.role.toLowerCase();
        if (role !== undefined && role !== "user" && role !== "human") {
          lastAssistantIndex = i;
          break;
        }
      }
      const attemptByResponseContentId = new Map<string, ChatAttempt>();
      // A Chat turn may have many message rows, but its outcome belongs to
      // the last reply alone, or to the prompt if it never got a reply.
      const outcomeByContentId = new Map<string, ChatAttempt["outcome"]>();
      const turnByContentId = new Map<string, string>();
      for (const turn of view.turns) {
        if (onContinueOnDesktop !== undefined) {
          turnByContentId.set(String(turn.userMessageRef.contentId), String(turn.id));
          for (const attempt of turn.attempts) {
            for (const ref of attempt.responseRefs)
              turnByContentId.set(String(ref.contentId), String(turn.id));
            if (attempt.researchRef)
              turnByContentId.set(String(attempt.researchRef.contentId), String(turn.id));
          }
        }
        const latestAttempt = turn.attempts.at(-1);
        if (latestAttempt !== undefined) {
          const last = latestAttempt.responseRefs.at(-1) ?? turn.userMessageRef;
          outcomeByContentId.set(String(last.contentId), latestAttempt.outcome);
        }
        const firstResponse = latestAttempt?.responseRefs[0];
        if (latestAttempt !== undefined && firstResponse !== undefined) {
          attemptByResponseContentId.set(String(firstResponse.contentId), latestAttempt);
        }
      }
      const fallbackByContentId = new Map<string, string>();
      if (view.routeDecisions !== undefined && view.routeDecisions.length > 0) {
        const decisionByTurnId = new Map(
          view.routeDecisions.map((entry) => [String(entry.turnId), entry.decision]),
        );
        for (const turn of view.turns) {
          const decision = decisionByTurnId.get(String(turn.id));
          if (decision?.kind === "selected" && decision.selectionKind === "fallback") {
            const latestAttempt = turn.attempts.at(-1);
            const firstResponse = latestAttempt?.responseRefs[0];
            if (firstResponse !== undefined) {
              fallbackByContentId.set(
                String(firstResponse.contentId),
                `Fallback route · ${String(decision.selectedCandidate.modelId)} — ${decision.reason}`,
              );
            }
          }
        }
      }
      messages.forEach(({ content, targets, reply }, index) => {
        const focused =
          String(content.contentId) === focusContentId ||
          (focusContentId !== undefined &&
            reply?.refs.some((ref) => ref.contentId === focusContentId) === true);
        const lastId = reply?.refs.at(-1)?.contentId ?? content.contentId;
        const fallbackNote = fallbackByContentId.get(String(content.contentId));
        const responseAttempt = attemptByResponseContentId.get(String(content.contentId));
        const responseAttemptHasActivity =
          responseAttempt !== undefined &&
          ((responseAttempt.toolSteps?.length ?? 0) > 0 ||
            (responseAttempt.tasks?.length ?? 0) > 0 ||
            responseAttempt.reasoningMs !== undefined);
        const isLastAssistant = index === lastAssistantIndex;
        const retryable = retryableAttempt;
        const showRetry =
          isLastAssistant &&
          retryable !== undefined &&
          activeAttempt === undefined &&
          allowProductMutations;
        const sentWith = attachmentsByMessage.get(String(content.contentId)) ?? [];
        const annotationsBefore =
          chatAnnotations.beforeContentId.get(String(content.contentId)) ?? [];
        const annotationsAfter =
          chatAnnotations.afterContentId.get(String(content.contentId)) ?? [];
        row(
          `chat:${String(content.contentId)}`,
          <View
            {...focusMark(focused, "mobile-thread-focused-message")}
            style={styles.messageWithAttachments}
          >
            {annotationsBefore.map((annotation, itemIndex) =>
              annotation.kind === "handoff" ? (
                <TranscriptHandoffDivider
                  entry={annotation.entry}
                  key={`before-${String(content.contentId)}-${String(itemIndex)}`}
                  testID={`mobile-chat-handoff-${String(content.contentId)}`}
                />
              ) : annotation.kind === "steered-message" ? (
                <SteeredMessages
                  key={`steered-before-${String(content.contentId)}-${String(itemIndex)}`}
                  replyDetail={replyDetail}
                  steered={[annotation.entry]}
                  testID={`mobile-chat-steered-${String(content.contentId)}-${String(itemIndex)}`}
                />
              ) : (
                <Text
                  key={`described-before-${String(content.contentId)}-${String(itemIndex)}`}
                  style={styles.metaText}
                  testID={`mobile-chat-${annotation.kind}-${String(content.contentId)}-${String(itemIndex)}`}
                >
                  {annotation.text}
                </Text>
              ),
            )}
            {responseAttemptHasActivity && responseAttempt !== undefined ? (
              <TurnActivityView
                activity={chatAttemptActivity(responseAttempt)}
                connectorApps={appsFor(
                  "chat",
                  String(responseAttempt.threadId),
                  String(responseAttempt.id),
                )}
                live={isLiveChatAttempt(responseAttempt)}
                replyDetail={replyDetail}
                testID={`mobile-chat-activity-${String(responseAttempt.id)}`}
                toolRecords={
                  toolRecordsTransport === undefined
                    ? undefined
                    : {
                        transport: toolRecordsTransport,
                        mode: "chat",
                        threadId: String(responseAttempt.threadId),
                        turnId: String(responseAttempt.id),
                      }
                }
              />
            ) : null}
            <MessageBubble
              at={sentAt.get(String(content.contentId))}
              replyDetail={replyDetail}
              body={reply?.body ?? content.body}
              role={content.role}
              providerDirectory={providerDirectory}
              agentLabels={props.agentLabels}
              actionRow={isLastAssistant}
              {...(content.role === "assistant" && stableOpenCitedFile !== undefined
                ? { onOpenCitedFile: stableOpenCitedFile }
                : {})}
              testID={`mobile-message-${content.contentId}`}
              turnActions={messageActions(
                turnByContentId.get(String(content.contentId)),
                {
                  role: content.role.toLowerCase() === "user" ? "user" : "assistant",
                  contentId: String(content.contentId),
                },
                targets,
              )}
              {...(reply === undefined && content.parts !== undefined
                ? { parts: content.parts }
                : {})}
              {...(content.role === "user"
                ? {
                    extraActions: promptActions({ mode: "chat", prompt: content.body }),
                  }
                : showRetry
                  ? {
                      extraActions: [
                        {
                          id: "retry",
                          label: `Retry ${chatAttemptStatusLabel(retryable.outcome).toLowerCase()}`,
                          icon: "refresh-outline" as const,
                          onPress: () => void chatActionsRef.current.retry(),
                        },
                      ],
                    }
                  : {})}
            />
            {fallbackNote === undefined ? null : (
              <Text
                style={styles.metaText}
                testID={`mobile-chat-fallback-route-${String(content.contentId)}`}
              >
                {fallbackNote}
              </Text>
            )}
            {sentWith.length > 0 ? attachmentChips(sentWith, true) : null}
            {annotationsAfter.map((annotation, itemIndex) =>
              annotation.kind === "handoff" ? (
                <TranscriptHandoffDivider
                  entry={annotation.entry}
                  key={`after-${String(content.contentId)}-${String(itemIndex)}`}
                  testID={`mobile-chat-handoff-after-${String(content.contentId)}-${String(itemIndex)}`}
                />
              ) : annotation.kind === "steered-message" ? (
                <SteeredMessages
                  key={`steered-after-${String(content.contentId)}-${String(itemIndex)}`}
                  replyDetail={replyDetail}
                  steered={[annotation.entry]}
                  testID={`mobile-chat-steered-${String(content.contentId)}-${String(itemIndex)}`}
                />
              ) : (
                <Text
                  key={`described-after-${String(content.contentId)}-${String(itemIndex)}`}
                  style={styles.metaText}
                  testID={`mobile-chat-${annotation.kind}-after-${String(content.contentId)}-${String(itemIndex)}`}
                >
                  {annotation.text}
                </Text>
              ),
            )}
          </View>,
          focused,
          { status: outcomeByContentId.get(String(lastId)) ?? "message" },
        );
      });
      if (chatAnnotations.trailing.length > 0)
        row(
          "chat-trailing",
          <View style={styles.transcript}>
            {chatAnnotations.trailing.map((annotation, itemIndex) =>
              annotation.kind === "handoff" ? (
                <TranscriptHandoffDivider
                  entry={annotation.entry}
                  key={`trailing-${String(itemIndex)}`}
                  testID={`mobile-chat-handoff-trailing-${String(itemIndex)}`}
                />
              ) : annotation.kind === "steered-message" ? (
                <SteeredMessages
                  key={`steered-trailing-${String(itemIndex)}`}
                  replyDetail={replyDetail}
                  steered={[annotation.entry]}
                  testID={`mobile-chat-steered-trailing-${String(itemIndex)}`}
                />
              ) : (
                <Text
                  key={`described-trailing-${String(itemIndex)}`}
                  style={styles.metaText}
                  testID={`mobile-chat-${annotation.kind}-trailing-${String(itemIndex)}`}
                >
                  {annotation.text}
                </Text>
              ),
            )}
          </View>,
        );
    }
    return rows;
  }, [
    activeAttempt,
    allowProductMutations,
    awaitingLiveRead,
    appOrigin,
    appThreadId,
    appTransport,
    attachmentSource,
    attachmentsByMessage,
    chatAnnotations,
    codeHandoffs,
    codeTurns,
    earlierState,
    focusContentId,
    onReplyOffset,
    focusTurnId,
    hasEarlier,
    hasOpenCitedFile,
    hasOpenReview,
    history,
    looseAttachments,
    messages,
    pendingFailure,
    pendingPrompt,
    props.agentLabels,
    providerDirectory,
    replyDetail,
    retryableAttempt,
    sentAt,
    styles,
    toolRecordsTransport,
    turnActionsFor,
    onContinueOnDesktop,
    view,
    workHandoffs,
    workTurns,
  ]);
}

/** The transcript drawn whole, where it is short or no list holds it. */
export function ThreadTranscript(props: ThreadTranscriptProps) {
  return (
    <>
      {useThreadTranscriptRows(props).map((entry) => (
        <Fragment key={entry.key}>{entry.node}</Fragment>
      ))}
    </>
  );
}
