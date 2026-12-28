import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ContinuationMessage } from "@octant/contracts/continue-on-desktop";
import {
  Fragment,
  memo,
  useCallback,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactElement,
} from "react";
import * as Clipboard from "expo-clipboard";
import { StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { buildMobilePromptDeepLink } from "../../notifications/deepLinks";
import {
  mobileCheckoutTurnTargets,
  mobileFolderTurnTargets,
  threadRoutineReceipts,
  type MobileCheckoutConversation,
  type MobileCheckoutConversationTurn,
  type MobileModelOption,
  type MobileProviderDirectoryEntry,
  type MobileRemoteTransport,
  type MobileTurnTargets,
} from "@octant/client-runtime";
import {
  messageSenderOf,
  sameMessageSender,
  steeredMessageSender,
} from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import type {
  FolderlessAttachment,
  FolderlessAttempt,
  FolderlessCitation,
  FolderlessContentBody,
  FolderlessContentId,
  FolderlessContentReference,
  FolderlessThreadView,
  ReplyDetailLevel,
  ThreadDeliveryMark,
  FolderTurnState,
} from "@octant/contracts";
import { showsStrictNotice, strictKeptSentence } from "@octant/domain";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import { turnWorkedFor } from "@octant/domain/turn-outcome-words";
import { MOBILE_COPY } from "../../copy";
import { useAppearance } from "../../appearance/AppearanceContext";
import { mobileSpacing, mobileTypography } from "../../theme/tokens";
import { useTheme } from "../../../design-system";
import { MessageBubble } from "../../ui/MessageBubble";
import { RoutineReceiptCard } from "../../ui/RoutineReceiptCard";
import { TranscriptHandoffDivider } from "../../ui/TranscriptHandoffDivider";
import {
  mobileFolderlessTranscriptAnnotations,
  providerMeta,
  resolveMobileTranscriptHandoff,
  type MobileFolderlessTranscriptAnnotation,
  type MobileFolderlessTranscriptAnnotations,
  type MobileTranscriptHandoffEntry,
} from "../../ui/transcriptHandoffPresentation";
import { MessageActionsDisabledContext } from "../../ui/MessageActionsDisabledContext";
import { ThreadLinksContext, type ThreadLinks } from "../../ui/threadLinks";
import type { MessageActionItem } from "../../ui/MessageActions";
import { messageTime } from "../../ui/turnTime";
import {
  folderlessAttemptActivity,
  folderlessAttemptRuns,
  checkoutTurnActivity,
  isLiveFolderlessAttempt,
  folderTurnActivity,
  folderTurnRuns,
  type TurnActivity,
} from "./turnActivity";
import { isCheckoutTurnUnderWay } from "./checkoutConversationPage";
import { TurnActivityView, TurnFilesView, TurnPlanView } from "./TurnActivityView";
import {
  folderlessAttemptOutcome,
  checkoutTurnOutcome,
  usageLimitLine,
  folderTurnOutcome,
} from "./turnOutcome";
import { TurnNote, TurnNotices, TurnOutcomeLine } from "./TurnNotes";
import { DeliveredMessage } from "./DeliveredMessage";
import { SenderMessage, SenderRun, SentMessage } from "./SenderMessage";
import { placeAttachments } from "./attachmentPlacement";
import { folderlessTranscriptMessages } from "./folderlessTranscriptMessages";
import { SentAttachments, type SentAttachment, type SentAttachmentSource } from "./SentAttachments";
import { LoadEarlier, type LoadEarlierState } from "./LoadEarlier";
import type { useFolderlessThread } from "./useFolderlessThread";
import type { MarkedRow, TurnMark } from "./readingPositions";
import { ThreadCanvasSlot } from "../../canvas/ThreadInlineCanvases";
import type { ConnectorAppTurn } from "./connectorApp";
import { t, tShared } from "../../language/translate";

type ConversationState = ReturnType<typeof useFolderlessThread>;

export interface ThreadTranscriptProps {
  readonly folderTurns: ReadonlyArray<FolderTurnState> | undefined;
  readonly checkoutConversation: MobileCheckoutConversation | undefined;
  readonly textState: ConversationState;
  /** A list row can identify a Tools off conversation before the view arrives. */
  readonly toolsOff?: boolean;
  readonly onContinueOnDesktop?:
    | ((turnId: string, message: ContinuationMessage) => void)
    | undefined;
  /** Opens a checkout thread's changes; absent where they cannot be read. */
  readonly onOpenReview?: (() => void) | undefined;
  /** Opens a file a Code reply cites; absent where the host cannot be asked to place it. */
  readonly onOpenCitedFile?: ((path: string) => void) | undefined;
  /** The threads a reply's links are named and opened by. */
  readonly threadLinks?: ThreadLinks | undefined;
  /** A held transcript exposes no message actions, including local copy and speech. */
  readonly awaitingLiveRead?: boolean;
  readonly allowProductMutations: boolean;
  /** Fork from here and Rewind to here for one message; empty where none can run. */
  readonly turnActionsFor: (
    targets: MobileTurnTargets | undefined,
  ) => ReadonlyArray<MessageActionItem>;
  /** The thread's Reply detail level, the host's per-thread choice or its default. */
  readonly replyDetail: ReplyDetailLevel;
  /** The turn or attempt whose usage-limit stop the working pill names, which needs no line. */
  readonly stopInPill?: string | undefined;
  /** Host-advertised models, for resolving provider and model names on handoff dividers. */
  readonly modelOptions?: ReadonlyArray<MobileModelOption>;
  /** Full provider directory (including disabled/unready accounts) for historical handoff labels. */
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  /**
   * A turn to bring into view, from a message search hit: its row is marked
   * so the screen can scroll to it. The id is the
   * one each mode keys its turns by: a folderless or folder turn id, or the operation
   * of a Code provider turn.
   */
  readonly focus?: {
    readonly turnId: string;
    readonly visualId?: string | undefined;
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
  /** References to the text drawn in this row, never put in reading positions. */
  readonly findText?: readonly (string | undefined)[];
  /** Load earlier and the Chat head: they stay above the turns as earlier ones arrive. */
  readonly aboveTurns?: true;
  readonly node: ReactElement;
}

const EMPTY_MODEL_OPTIONS: ReadonlyArray<MobileModelOption> = [];
const EMPTY_PROVIDER_DIRECTORY: ReadonlyArray<MobileProviderDirectoryEntry> = [];
// A fresh empty list on each render made the rows memo miss on every keystroke.
const NO_ATTACHMENTS: ReadonlyArray<FolderlessAttachment> = [];

/** What every row of one transcript shares. It changes with the thread, not with its turns. */
interface TranscriptShared {
  readonly styles: ReturnType<typeof useTranscriptStyles>;
  readonly replyDetail: ReplyDetailLevel;
  readonly providerDirectory: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels: ReadonlyMap<string, string> | undefined;
  readonly awaitingLiveRead: boolean;
  readonly turnActionsFor: ThreadTranscriptProps["turnActionsFor"];
  readonly onContinueOnDesktop: ThreadTranscriptProps["onContinueOnDesktop"];
  readonly openReview: (() => void) | undefined;
  readonly openCitedFile: ((path: string) => void) | undefined;
  readonly retry: () => void;
  readonly onReplyOffset: ((offset: number) => void) | undefined;
  readonly attachmentSource: SentAttachmentSource | undefined;
  readonly appTransport: MobileRemoteTransport | undefined;
  readonly appOrigin: string | undefined;
  readonly appThreadId: string | undefined;
  readonly toolRecordsTransport: MobileRemoteTransport | undefined;
}

function sameData(before: unknown, after: unknown): boolean {
  if (Object.is(before, after)) return true;
  if (typeof before !== "object" || typeof after !== "object") return false;
  if (before === null || after === null) return false;
  const was = Object.entries(before);
  const is = new Map(Object.entries(after));
  return (
    was.length === is.size &&
    was.every(([key, value]) => is.has(key) && sameData(value, is.get(key)))
  );
}

/**
 * Whether a row would draw the same again. A read rebuilds a turn's targets,
 * its handoff and its attachment list around the same contents, so what a row
 * draws is compared by what it holds. `shared` carries functions and
 * transports, so only its identity counts.
 */
function sameRow<Row extends { readonly shared: TranscriptShared }>(
  before: Row,
  after: Row,
): boolean {
  return before.shared === after.shared && sameData(before, after);
}

function promptActions(
  shared: TranscriptShared,
  input: Parameters<typeof buildMobilePromptDeepLink>[0],
): ReadonlyArray<MessageActionItem> {
  return shared.awaitingLiveRead
    ? []
    : [
        {
          id: "copy-prompt-link",
          label: t("Copy prompt link"),
          icon: "link-outline",
          onPress: () => void Clipboard.setStringAsync(buildMobilePromptDeepLink(input)),
        },
      ];
}

function messageActions(
  shared: TranscriptShared,
  turnId: string | undefined,
  message: ContinuationMessage,
  targets: MobileTurnTargets | undefined,
): ReadonlyArray<MessageActionItem> {
  if (shared.awaitingLiveRead) return [];
  const { onContinueOnDesktop } = shared;
  const actions = shared.turnActionsFor(targets);
  if (turnId === undefined || onContinueOnDesktop === undefined) return actions;
  return [
    {
      id: "continue-on-desktop",
      label: t("Continue on desktop"),
      icon: "desktop-outline",
      onPress: () => onContinueOnDesktop(turnId, message),
    },
    ...actions,
  ];
}

function appsFor(
  shared: TranscriptShared,
  mode: ConnectorAppTurn["mode"],
  threadId: string | undefined,
  turnId: string,
): ConnectorAppTurn | undefined {
  const { appTransport: transport, appOrigin: origin } = shared;
  return transport === undefined || threadId === undefined
    ? undefined
    : { transport, origin, mode, threadId, turnId };
}

function toolRecordsFor(
  shared: TranscriptShared,
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder,
  threadId: string,
  turnId: string,
): ComponentProps<typeof TurnActivityView>["toolRecords"] {
  const transport = shared.toolRecordsTransport;
  return transport === undefined ? undefined : { transport, mode, threadId, turnId };
}

// A search hit names a turn; its row is marked so the list can bring it into view.
const focusMark = (focused: boolean, testID: string) => (focused ? { testID } : {});

const folderlessAttachment = (attachment: FolderlessAttachment): SentAttachment => ({
  id: String(attachment.id),
  displayName: attachment.displayName,
  mediaType: attachment.mediaType,
  byteLength: attachment.byteLength,
  digest: attachment.digest,
});

/** What a folder or checkout turn's message was sent with, under that message. */
function SentWithTurn(props: {
  readonly shared: TranscriptShared;
  readonly turn: Pick<
    FolderTurnState | MobileCheckoutConversationTurn,
    "attachments" | "prompt" | "sender"
  >;
}) {
  const { attachments, prompt, sender } = props.turn;
  if (attachments === undefined || attachments.length === 0) return null;
  return (
    <SentAttachments
      attachments={attachments.map((attachment) => ({
        id: String(attachment.attachmentId),
        displayName: attachment.displayName,
        mediaType: attachment.mediaType,
        byteLength: attachment.byteLength,
        digest: attachment.digest,
      }))}
      source={props.shared.attachmentSource}
      user={messageSenderOf(sender, prompt) === undefined}
    />
  );
}

/** The message that opened a turn: the person's own bubble, or a line naming who else sent it. */
function OpeningMessage(
  props: Omit<ComponentProps<typeof MessageBubble>, "role"> & {
    readonly shared: TranscriptShared;
    readonly sender: MessageSender | undefined;
    readonly testID: string;
  },
) {
  const { shared, sender: recorded, ...bubble } = props;
  const sender = messageSenderOf(recorded, bubble.body);
  return sender === undefined ? (
    <MessageBubble
      agentLabels={shared.agentLabels}
      providerDirectory={shared.providerDirectory}
      replyDetail={shared.replyDetail}
      {...bubble}
      role="user"
    />
  ) : (
    <SenderMessage
      at={bubble.at}
      prompt={bubble.body}
      sender={sender}
      testID={bubble.testID}
      {...(bubble.turnActions === undefined ? {} : { turnActions: bubble.turnActions })}
    />
  );
}

type SteeredMessage = NonNullable<FolderTurnState["steeredMessages"]>[number];

/** More than this many in a row from one sender fold under one line. */
const LINES_BEFORE_FOLD = 3;

/**
 * The messages the runtime took into a turn while it ran: the person's, or
 * another thread's or agent's. The agent read them mid-turn rather than in a
 * turn of their own, so they sit inside that turn, after its reply, and say so
 * and who wrote them, as on the desktop.
 */
function SteeredMessages(props: {
  readonly steered: FolderTurnState["steeredMessages"];
  readonly replyDetail: ReplyDetailLevel;
  readonly testID: string;
}) {
  return steeredRuns(props.steered ?? []).map(({ sender, entries }) => {
    const [first] = entries;
    if (first === undefined) return null;
    const testID = `${props.testID}-${first.messageId}`;
    if (sender === undefined)
      return <OwnSteeredMessage entry={first} key={testID} {...props} testID={testID} />;
    const lines = entries.map((entry) => (
      <SenderMessage
        at={entry.steeredAt}
        key={entry.messageId}
        prompt={entry.body}
        sender={steeredMessageSender(entry) ?? sender}
        steered
        testID={`${props.testID}-${entry.messageId}`}
      />
    ));
    return entries.length > LINES_BEFORE_FOLD ? (
      <SenderRun count={entries.length} key={testID} sender={sender} testID={`${testID}-run`}>
        {lines}
      </SenderRun>
    ) : (
      lines
    );
  });
}

/** The messages in order, each run from one sender together; the person's stand alone. */
function steeredRuns(steered: ReadonlyArray<SteeredMessage>) {
  const runs: Array<{ readonly sender: MessageSender | undefined; entries: SteeredMessage[] }> = [];
  for (const entry of steered) {
    const sender = steeredMessageSender(entry);
    const last = runs.at(-1);
    if (
      sender !== undefined &&
      last?.sender !== undefined &&
      sameMessageSender(sender, last.sender)
    )
      last.entries.push(entry);
    else runs.push({ sender, entries: [entry] });
  }
  return runs;
}

function OwnSteeredMessage(props: {
  readonly entry: SteeredMessage;
  readonly replyDetail: ReplyDetailLevel;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const time = messageTime(props.entry.steeredAt, new Date());
  return (
    // No accessibilityLabel: on a View it would replace the message's own text
    // for a screen reader, and the visible heading already says how it was sent.
    <View testID={props.testID}>
      <Text
        style={{
          color: colors.textSecondary,
          fontSize: mobileTypography.meta.fontSize,
          textAlign: "right",
        }}
      >
        {time === "" ? MOBILE_COPY.steeredMessage : `${MOBILE_COPY.steeredMessage} · ${time}`}
      </Text>
      <MessageBubble body={props.entry.body} replyDetail={props.replyDetail} role="user" />
    </View>
  );
}

/** What the turn's calls sent to other threads; it stays in sight when the calls are folded. */
function SentMessages(props: { readonly sent: TurnActivity["sent"]; readonly testID: string }) {
  return props.sent.map((receipt, index) => (
    // Receipts are kept in the order they were sent, so a place in the turn is a key.
    <SentMessage key={index} receipt={receipt} testID={`${props.testID}-${index}`} />
  ));
}

/** What a turn says once about Strict: the first time, and again when what it kept changes. */
function strictNote(
  kept: FolderTurnState["strictKept"],
  previous: FolderTurnState["strictKept"],
): string | undefined {
  return kept !== undefined && showsStrictNotice(kept, previous)
    ? tShared(strictKeptSentence(kept))
    : undefined;
}

interface TurnRowProps {
  readonly shared: TranscriptShared;
  readonly handoff: MobileTranscriptHandoffEntry | undefined;
  readonly strict: string | undefined;
  /** The thread's first turn, with nothing above it to stand apart from. */
  readonly first: boolean;
  readonly newest: boolean;
  readonly focused: boolean;
  readonly promptTargets: MobileTurnTargets;
  readonly replyTargets: MobileTurnTargets | undefined;
}

const FolderTurnRow = memo(function FolderTurnRow(
  props: TurnRowProps & {
    readonly turn: FolderTurnState;
    readonly limitNote: string | undefined;
  },
) {
  const { shared, turn, focused } = props;
  const { styles, replyDetail, onReplyOffset } = shared;
  const id = String(turn.turnId);
  const live = folderTurnRuns(turn);
  const activity = useMemo(() => folderTurnActivity(turn), [turn]);
  const reply = turn.response ?? "";
  return (
    <View
      style={[styles.turn, props.first ? null : styles.nextTurn]}
      {...focusMark(focused, "mobile-thread-focused-turn")}
    >
      {props.handoff === undefined ? null : (
        <TranscriptHandoffDivider entry={props.handoff} testID={`mobile-folder-handoff-${id}`} />
      )}
      {turn.delivery === undefined ? (
        <OpeningMessage
          at={turn.acceptedAt}
          body={turn.prompt}
          extraActions={promptActions(shared, {
            mode: THREAD_ROUTE.folder,
            prompt: turn.prompt,
            projectId: String(turn.projectId),
          })}
          sender={turn.sender}
          shared={shared}
          testID={`mobile-folder-prompt-${id}`}
          turnActions={messageActions(shared, id, { role: "user" }, props.promptTargets)}
        />
      ) : (
        <DeliveredMessage
          delivery={turn.delivery}
          testID={`mobile-folder-delivery-${id}`}
          text={turn.prompt}
        />
      )}
      <SentWithTurn shared={shared} turn={turn} />
      <TurnActivityView
        activity={activity}
        connectorApps={appsFor(
          shared,
          THREAD_ROUTE.folder,
          String(turn.threadId),
          String(turn.requestId),
        )}
        live={live}
        replyDetail={replyDetail}
        testID={`mobile-folder-activity-${id}`}
        toolRecords={toolRecordsFor(
          shared,
          THREAD_ROUTE.folder,
          String(turn.threadId),
          String(turn.requestId),
        )}
        waiting={turn.status === "waiting"}
        workedFor={tShared(turnWorkedFor(turn.status, turn.acceptedAt, turn.updatedAt))}
      />
      <SentMessages sent={activity.sent} testID={`mobile-folder-sent-${id}`} />
      {props.strict === undefined ? null : (
        <TurnNote testID={`mobile-folder-strict-${id}`}>{props.strict}</TurnNote>
      )}
      <ThreadCanvasSlot turnId={id} />
      {reply.length === 0 ? null : (
        <MessageBubble
          actionRow={props.newest}
          body={reply}
          streaming={live}
          onReplyLayout={
            focused && onReplyOffset
              ? (event) => onReplyOffset(event.nativeEvent.layout.y)
              : undefined
          }
          replyDetail={replyDetail}
          role="assistant"
          testID={`mobile-folder-reply-${id}`}
          turnActions={messageActions(shared, id, { role: "assistant" }, props.replyTargets)}
          {...(live ? {} : { at: turn.updatedAt })}
          {...(shared.openCitedFile === undefined ? {} : { onOpenCitedFile: shared.openCitedFile })}
        />
      )}
      <TurnOutcomeLine outcome={folderTurnOutcome(turn)} testID={`mobile-folder-outcome-${id}`} />
      {props.limitNote === undefined ? null : (
        <TurnNote testID={`mobile-folder-limit-${id}`}>{props.limitNote}</TurnNote>
      )}
      <TurnNotices
        loopNotice={turn.loopNotice}
        stallNotice={turn.stallNotice}
        testID={`mobile-folder-notice-${id}`}
      />
      <SteeredMessages
        replyDetail={replyDetail}
        steered={turn.steeredMessages}
        testID={`mobile-folder-steered-${id}`}
      />
      <TurnPlanView
        live={live}
        plan={activity.plan}
        replyDetail={replyDetail}
        testID={`mobile-folder-plan-${id}`}
      />
      {activity.files === undefined ? null : (
        <TurnFilesView files={activity.files} testID={`mobile-folder-files-${id}`} />
      )}
      {threadRoutineReceipts(turn.toolSteps).map((routine) => (
        <RoutineReceiptCard
          key={routine.routineId}
          routine={routine}
          testID={`mobile-folder-routine-${routine.routineId}`}
        />
      ))}
    </View>
  );
}, sameRow);

const CheckoutTurnRow = memo(function CheckoutTurnRow(
  props: TurnRowProps & {
    readonly turn: MobileCheckoutConversationTurn;
    readonly live: boolean;
    readonly limitNote: string | undefined;
  },
) {
  const { shared, turn, live, focused } = props;
  const { styles, replyDetail, onReplyOffset } = shared;
  const id = turn.operationId;
  // Held at a usage limit the turn is under way, with nothing of it running.
  const runs = live && turn.usageLimit === undefined;
  const activity = useMemo(() => checkoutTurnActivity(turn, runs), [runs, turn]);
  const settled =
    turn.status === "completed" || turn.status === "failed" || turn.status === "interrupted";
  return (
    <View
      style={[styles.turn, props.first ? null : styles.nextTurn]}
      {...focusMark(focused, "mobile-thread-focused-turn")}
    >
      {props.handoff === undefined ? null : (
        <TranscriptHandoffDivider entry={props.handoff} testID={`mobile-checkout-handoff-${id}`} />
      )}
      {turn.delivery !== undefined ? (
        <DeliveredMessage
          delivery={turn.delivery}
          testID={`mobile-checkout-delivery-${id}`}
          text={turn.prompt}
        />
      ) : turn.prompt.length > 0 || turn.sender !== undefined ? (
        <OpeningMessage
          at={turn.startedAt}
          body={turn.prompt}
          extraActions={promptActions(shared, { mode: THREAD_ROUTE.checkout, prompt: turn.prompt })}
          sender={turn.sender}
          shared={shared}
          testID={`mobile-checkout-prompt-${id}`}
          turnActions={messageActions(shared, id, { role: "user" }, props.promptTargets)}
        />
      ) : turn.promptMissing === true ? (
        <Text
          style={[styles.metaText, styles.promptMissing]}
          testID={`mobile-checkout-prompt-missing-${id}`}
        >
          {MOBILE_COPY.promptMissing}
        </Text>
      ) : null}
      <SentWithTurn shared={shared} turn={turn} />
      <TurnActivityView
        activity={activity}
        connectorApps={appsFor(shared, THREAD_ROUTE.checkout, shared.appThreadId, id)}
        live={runs}
        replyDetail={replyDetail}
        testID={`mobile-checkout-activity-${id}`}
        waiting={turn.status === "waiting"}
        workedFor={tShared(turnWorkedFor(turn.status, turn.startedAt, turn.updatedAt))}
      />
      <SentMessages sent={activity.sent} testID={`mobile-checkout-sent-${id}`} />
      {props.strict === undefined ? null : (
        <TurnNote testID={`mobile-checkout-strict-${id}`}>{props.strict}</TurnNote>
      )}
      <ThreadCanvasSlot turnId={id} />
      {turn.reply.length > 0 ? (
        <MessageBubble
          actionRow={props.newest}
          body={turn.reply}
          streaming={runs}
          onReplyLayout={
            focused && onReplyOffset
              ? (event) => onReplyOffset(event.nativeEvent.layout.y)
              : undefined
          }
          replyDetail={replyDetail}
          role="assistant"
          testID={`mobile-checkout-reply-${id}`}
          turnActions={messageActions(shared, id, { role: "assistant" }, props.replyTargets)}
          {...(settled ? { at: turn.updatedAt } : {})}
          {...(shared.openCitedFile === undefined ? {} : { onOpenCitedFile: shared.openCitedFile })}
        />
      ) : turn.status === "completed" && turn.replyMissing !== true ? (
        <TurnNote testID={`mobile-checkout-no-reply-${id}`}>{MOBILE_COPY.replyNone}</TurnNote>
      ) : null}
      {turn.replyMissing === true ? (
        <TurnNote testID={`mobile-checkout-reply-missing-${id}`}>
          {turn.reply.length > 0 ? MOBILE_COPY.replyPartMissing : MOBILE_COPY.replyMissing}
        </TurnNote>
      ) : null}
      {turn.replyTruncated === true && !live ? (
        <TurnNote testID={`mobile-checkout-cut-${id}`}>{MOBILE_COPY.replyCutShort}</TurnNote>
      ) : null}
      <TurnOutcomeLine
        outcome={checkoutTurnOutcome(turn)}
        testID={`mobile-checkout-outcome-${id}`}
      />
      {props.limitNote === undefined ? null : (
        <TurnNote testID={`mobile-checkout-limit-${id}`}>{props.limitNote}</TurnNote>
      )}
      <TurnNotices
        loopNotice={turn.loopNotice}
        stallNotice={turn.stallNotice}
        testID={`mobile-checkout-notice-${id}`}
      />
      <SteeredMessages
        replyDetail={replyDetail}
        steered={turn.steeredMessages}
        testID={`mobile-checkout-steered-${id}`}
      />
      {activity.files === undefined ? null : (
        <TurnFilesView
          files={activity.files}
          onReview={shared.openReview}
          testID={`mobile-checkout-files-${id}`}
        />
      )}
      {turn.routines.map((routine) => (
        <RoutineReceiptCard
          key={routine.routineId}
          routine={routine}
          testID={`mobile-checkout-routine-${routine.routineId}`}
        />
      ))}
    </View>
  );
}, sameRow);

/** Handoffs, image notes and steered messages that stand between a Chat's messages. */
function FolderlessThreadAnnotations(props: {
  readonly shared: TranscriptShared;
  readonly annotations: ReadonlyArray<MobileFolderlessTranscriptAnnotation> | undefined;
  /** The message or attempt they stand beside. */
  readonly id: string;
  readonly after?: boolean;
}) {
  const { shared, id, after = false } = props;
  const place = after ? `after-${id}` : id;
  return props.annotations?.map((annotation, index) =>
    annotation.kind === "handoff" ? (
      <TranscriptHandoffDivider
        entry={annotation.entry}
        key={index}
        testID={`mobile-text-handoff-${after ? `${place}-${index}` : place}`}
      />
    ) : annotation.kind === "steered-message" ? (
      <SteeredMessages
        key={index}
        replyDetail={shared.replyDetail}
        steered={[annotation.entry]}
        testID={`mobile-text-steered-${id}-${index}`}
      />
    ) : (
      <Text
        key={index}
        style={shared.styles.metaText}
        testID={`mobile-text-${annotation.kind}-${place}-${index}`}
      >
        {annotation.text}
      </Text>
    ),
  );
}

function FolderlessSources(props: {
  readonly shared: TranscriptShared;
  readonly citations: ReadonlyArray<FolderlessCitation> | undefined;
}) {
  return props.citations?.map((citation) => (
    <Text key={String(citation.citationId)} style={props.shared.styles.metaText}>
      {MOBILE_COPY.citationLabel}: {citation.sourceTitle}
    </Text>
  ));
}

/** What a folderless attempt says for itself once whatever it wrote is over. */
function FolderlessAttemptEnd(props: {
  readonly shared: TranscriptShared;
  readonly attempt: FolderlessAttempt;
  readonly limitNote: string | undefined;
  readonly citations: ReadonlyArray<FolderlessCitation> | undefined;
}) {
  const { attempt } = props;
  const id = String(attempt.id);
  return (
    <>
      <TurnOutcomeLine
        outcome={folderlessAttemptOutcome(attempt)}
        testID={`mobile-text-outcome-${id}`}
      />
      {props.limitNote === undefined ? null : (
        <TurnNote testID={`mobile-text-limit-${id}`}>{props.limitNote}</TurnNote>
      )}
      <TurnNotices
        loopNotice={attempt.loopNotice}
        stallNotice={attempt.stallNotice}
        testID={`mobile-text-notice-${id}`}
      />
      <FolderlessSources citations={props.citations} shared={props.shared} />
    </>
  );
}

const folderlessWorkedFor = (attempt: FolderlessAttempt) =>
  tShared(turnWorkedFor(attempt.outcome, attempt.createdAt, attempt.updatedAt));

/** Whether a folderless attempt has thinking, calls or a plan to show, or is at work with none yet. */
function drawsActivity(attempt: FolderlessAttempt): boolean {
  return (
    attempt.outcome === "queued" ||
    attempt.outcome === "streaming" ||
    (attempt.toolSteps?.length ?? 0) > 0 ||
    (attempt.tasks?.length ?? 0) > 0 ||
    attempt.reasoningMs !== undefined ||
    folderlessWorkedFor(attempt) !== undefined
  );
}

/** Whether an attempt that wrote nothing still leaves something to read. */
const drawsEnd = (
  attempt: FolderlessAttempt,
  limitNote: string | undefined,
  citations: ReadonlyArray<FolderlessCitation> | undefined,
): boolean =>
  folderlessAttemptOutcome(attempt) !== undefined ||
  limitNote !== undefined ||
  attempt.loopNotice !== undefined ||
  attempt.stallNotice !== undefined ||
  citations !== undefined;

/**
 * What one folderless attempt did, in a row of its own between the question and the
 * answer. It stands there from the attempt's first moment, so the first words
 * of the answer arrive in the row below and the calls stay as they were.
 */
const FolderlessAttemptRow = memo(function FolderlessAttemptRow(props: {
  readonly shared: TranscriptShared;
  readonly attempt: FolderlessAttempt;
  readonly before: ReadonlyArray<MobileFolderlessTranscriptAnnotation> | undefined;
  readonly beforeId: string;
  readonly after: ReadonlyArray<MobileFolderlessTranscriptAnnotation> | undefined;
  /** The attempt wrote nothing, so how it ended is said here. */
  readonly ends: boolean;
  readonly limitNote: string | undefined;
  readonly citations: ReadonlyArray<FolderlessCitation> | undefined;
}) {
  const { shared, attempt } = props;
  const id = String(attempt.id);
  const threadId = String(attempt.threadId);
  const live = folderlessAttemptRuns(attempt);
  const activity = useMemo(() => folderlessAttemptActivity(attempt), [attempt]);
  return (
    <View style={shared.styles.message}>
      <FolderlessThreadAnnotations annotations={props.before} id={props.beforeId} shared={shared} />
      <TurnActivityView
        activity={activity}
        connectorApps={appsFor(shared, THREAD_ROUTE.text, threadId, id)}
        live={live}
        replyDetail={shared.replyDetail}
        testID={`mobile-text-activity-${id}`}
        toolRecords={toolRecordsFor(shared, THREAD_ROUTE.text, threadId, id)}
        waiting={attempt.outcome === "waiting"}
        workedFor={folderlessWorkedFor(attempt)}
      />
      <SentMessages sent={activity.sent} testID={`mobile-text-sent-${id}`} />
      <TurnPlanView
        live={live}
        plan={activity.plan}
        replyDetail={shared.replyDetail}
        testID={`mobile-text-plan-${id}`}
      />
      {props.ends ? (
        <FolderlessAttemptEnd
          attempt={attempt}
          citations={props.citations}
          limitNote={props.limitNote}
          shared={shared}
        />
      ) : null}
      <FolderlessThreadAnnotations after annotations={props.after} id={id} shared={shared} />
    </View>
  );
}, sameRow);

const FolderlessMessageRow = memo(function FolderlessMessageRow(props: {
  readonly shared: TranscriptShared;
  readonly content: FolderlessContentBody;
  /** The reply joined from its parts, where its own content holds only the first. */
  readonly joined: string | undefined;
  readonly showVisuals: boolean;
  readonly targets: MobileTurnTargets | undefined;
  readonly turnId: string | undefined;
  readonly at: string | undefined;
  readonly delivery: ThreadDeliveryMark | undefined;
  readonly sender: MessageSender | undefined;
  readonly question: boolean;
  readonly newestReply: boolean;
  readonly focused: boolean;
  readonly retryable: boolean;
  readonly fallbackNote: string | undefined;
  readonly sentWith: ReadonlyArray<FolderlessAttachment> | undefined;
  readonly before: ReadonlyArray<MobileFolderlessTranscriptAnnotation> | undefined;
  readonly after: ReadonlyArray<MobileFolderlessTranscriptAnnotation> | undefined;
  /** The attempt this is the last message of. */
  readonly ends: FolderlessAttempt | undefined;
  readonly limitNote: string | undefined;
  readonly citations: ReadonlyArray<FolderlessCitation> | undefined;
}) {
  const { shared, content, sentWith } = props;
  const { styles } = shared;
  const id = String(content.contentId);
  const user = content.role === "user";
  const actions = messageActions(
    shared,
    props.turnId,
    { role: content.role.toLowerCase() === "user" ? "user" : "assistant", contentId: id },
    props.targets,
  );
  const retry: ReadonlyArray<MessageActionItem> = props.retryable
    ? [
        {
          id: "retry",
          label: MOBILE_COPY.turnRetry,
          icon: "refresh-outline",
          onPress: shared.retry,
        },
      ]
    : [];
  return (
    <View
      {...focusMark(props.focused, "mobile-thread-focused-message")}
      style={[styles.message, props.question ? styles.nextTurn : null]}
    >
      <FolderlessThreadAnnotations annotations={props.before} id={id} shared={shared} />
      {props.showVisuals && !user && props.turnId ? (
        <ThreadCanvasSlot turnId={props.turnId} />
      ) : null}
      {props.delivery !== undefined ? (
        <DeliveredMessage
          delivery={props.delivery}
          testID={`mobile-text-delivery-${id}`}
          text={content.body}
        />
      ) : user ? (
        <OpeningMessage
          at={props.at}
          body={content.body}
          extraActions={[
            ...promptActions(shared, { mode: THREAD_ROUTE.text, prompt: content.body }),
            ...retry,
          ]}
          sender={props.sender}
          shared={shared}
          testID={`mobile-message-${id}`}
          turnActions={actions}
        />
      ) : (
        <MessageBubble
          actionRow={props.newestReply}
          agentLabels={shared.agentLabels}
          at={props.at}
          body={props.joined ?? content.body}
          streaming={props.ends !== undefined && folderlessAttemptRuns(props.ends)}
          extraActions={retry}
          providerDirectory={shared.providerDirectory}
          replyDetail={shared.replyDetail}
          role={content.role}
          testID={`mobile-message-${id}`}
          turnActions={actions}
          {...(content.role === "assistant" && shared.openCitedFile !== undefined
            ? { onOpenCitedFile: shared.openCitedFile }
            : {})}
          {...(props.joined === undefined && content.parts !== undefined
            ? { parts: content.parts }
            : {})}
        />
      )}
      {props.fallbackNote === undefined ? null : (
        <Text style={styles.metaText} testID={`mobile-text-fallback-route-${id}`}>
          {tShared(props.fallbackNote)}
        </Text>
      )}
      {sentWith === undefined || sentWith.length === 0 ? null : (
        <SentAttachments
          attachments={sentWith.map(folderlessAttachment)}
          source={shared.attachmentSource}
          user
        />
      )}
      {props.showVisuals && user && props.turnId ? (
        <ThreadCanvasSlot turnId={props.turnId} />
      ) : null}
      {props.ends === undefined ? null : (
        <FolderlessAttemptEnd
          attempt={props.ends}
          citations={props.citations}
          limitNote={props.limitNote}
          shared={shared}
        />
      )}
      <FolderlessThreadAnnotations after annotations={props.after} id={id} shared={shared} />
    </View>
  );
}, sameRow);

/** Where each folderless attempt stands among the messages the transcript shows. */
function placeAttempts(turns: ReadonlyArray<FolderlessTurnView>, shown: ReadonlySet<string>) {
  const starts = new Map<string, FolderlessAttempt>();
  const ends = new Map<string, FolderlessAttempt>();
  const unanswered = new Map<string, FolderlessAttempt[]>();
  for (const turn of turns) {
    const question = String(turn.userMessageRef.contentId);
    let last = shown.has(question) ? question : undefined;
    for (const attempt of turn.attempts) {
      const wrote = [
        ...attempt.responseRefs,
        ...(attempt.researchRef === undefined ? [] : [attempt.researchRef]),
      ]
        .map((ref) => String(ref.contentId))
        .filter((id) => shown.has(id));
      const [first] = wrote;
      if (first !== undefined) {
        last = wrote.at(-1) ?? first;
        starts.set(first, attempt);
        ends.set(last, attempt);
      } else if (last !== undefined) {
        unanswered.set(last, [...(unanswered.get(last) ?? []), attempt]);
      }
    }
  }
  return { starts, ends, unanswered };
}

type FolderlessTurnView = FolderlessThreadView["turns"][number];

/**
 * The view as its annotations are placed. They stand beside messages, so an
 * attempt that wrote none is given one under its own id: its handoff, its
 * image notes and what was sent while it ran then keep to that attempt's row.
 */
function withAttemptRows(
  view: FolderlessThreadView,
  unanswered: ReadonlyMap<string, ReadonlyArray<FolderlessAttempt>>,
): FolderlessThreadView {
  if (unanswered.size === 0) return view;
  const silent = new Set([...unanswered.values()].flat());
  return {
    ...view,
    turns: view.turns.map((turn) =>
      turn.attempts.some((attempt) => silent.has(attempt))
        ? {
            ...turn,
            attempts: turn.attempts.map((attempt) =>
              silent.has(attempt)
                ? {
                    ...attempt,
                    responseRefs: [{ ...turn.userMessageRef, contentId: rowId(attempt) }],
                  }
                : attempt,
            ),
          }
        : turn,
    ),
  };
}

// Only a place in the transcript: it is never read from or sent to the computer.
const rowId = (attempt: FolderlessAttempt) => String(attempt.id) as FolderlessContentId;

function useTranscriptStyles() {
  const { colors } = useTheme();
  const { threadDensity } = useAppearance().preferences;
  // The list already separates its rows. Each Chat message gets one row,
  // whereas a Work or Code row holds the whole turn.
  const extra = threadDensity === "compact" ? 0 : threadDensity === "spacious" ? 8 : 4;
  const gap = mobileSpacing.xs + extra;
  return useMemo(
    () =>
      StyleSheet.create({
        turn: { gap },
        // On top of the list's own gap, a new question stands well apart from
        // the answer above it, so where one turn ends is seen at a glance.
        nextTurn: { paddingTop: 12 + 2 * extra },
        message: { gap: gap / 2 },
        folderlessThreadHead: { gap },
        emptyFolderlessThread: {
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
          lineHeight: mobileTypography.body.lineHeight,
          textAlign: "center",
          maxWidth: 280,
        },
        promptMissing: { textAlign: "right" },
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
}

/**
 * The transcript as rows, one per turn or message, so a list can draw only
 * those in view.
 */
export function useThreadTranscriptRows(
  props: ThreadTranscriptProps,
): ReadonlyArray<TranscriptRow> {
  const styles = useTranscriptStyles();
  const { textState, folderTurns, checkoutConversation } = props;
  const modelOptions = props.modelOptions ?? EMPTY_MODEL_OPTIONS;
  const providerDirectory = props.providerDirectory ?? EMPTY_PROVIDER_DIRECTORY;
  const checkoutTurns = checkoutConversation?.turns;
  const history = props.toolsOff || textState.view?.thread.toolsOff ? textState.view : undefined;
  const view = history ? undefined : textState.view;
  // The screen builds these on every render. Read through refs, they stay the
  // same for the rows, so a settled reply is not drawn again for them.
  const retryRef = useRef(textState.retry);
  retryRef.current = textState.retry;
  const retry = useCallback(() => void retryRef.current(), []);
  const onOpenReviewRef = useRef(props.onOpenReview);
  onOpenReviewRef.current = props.onOpenReview;
  const openReview = useCallback(() => onOpenReviewRef.current?.(), []);
  const onLoadEarlierRef = useRef(props.earlier?.onLoad);
  onLoadEarlierRef.current = props.earlier?.onLoad;
  const hasEarlier = props.earlier !== undefined;
  const earlierState = props.earlier?.state ?? "idle";
  const onOpenCitedFileRef = useRef(props.onOpenCitedFile);
  onOpenCitedFileRef.current = props.onOpenCitedFile;
  const openCitedFile = useCallback((path: string) => onOpenCitedFileRef.current?.(path), []);
  const hasOpenReview = props.onOpenReview !== undefined;
  const hasOpenCitedFile = props.onOpenCitedFile !== undefined;
  const focusTurnId = props.focus?.turnId;
  const focusVisualId = props.focus?.visualId;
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
  const messages = useMemo(
    () => (view === undefined ? [] : folderlessTranscriptMessages(view)),
    [view],
  );
  // A Chat's message holds no time: the turn it opened does, and a reply was
  // finished when its attempt was. One still being written has none yet.
  const messageTimes = useMemo(() => {
    const times = new Map<string, string>();
    for (const turn of view?.turns ?? []) {
      times.set(String(turn.userMessageRef.contentId), turn.createdAt);
      for (const attempt of turn.attempts) {
        const first = attempt.responseRefs[0];
        if (first !== undefined && !isLiveFolderlessAttempt(attempt))
          times.set(String(first.contentId), attempt.updatedAt);
      }
    }
    return times;
  }, [view]);
  const attempts = useMemo(
    () =>
      placeAttempts(
        activeFolderlessTurns(view?.turns ?? []),
        new Set(messages.map((entry) => String(entry.content.contentId))),
      ),
    [messages, view],
  );
  const folderlessThreadAnnotations = useMemo<MobileFolderlessTranscriptAnnotations>(() => {
    if (view === undefined) {
      return { beforeContentId: new Map(), afterContentId: new Map(), trailing: [] };
    }
    const { unanswered } = attempts;
    const shownIds = new Set([
      ...messages.map((entry) => String(entry.content.contentId)),
      ...[...unanswered.values()].flat().map((attempt) => String(attempt.id)),
    ]);
    return mobileFolderlessTranscriptAnnotations(
      withAttemptRows(view, unanswered),
      modelOptions,
      providerDirectory,
      shownIds,
    );
  }, [attempts, messages, modelOptions, providerDirectory, view]);
  const workHandoffs = useMemo(() => {
    const map = new Map<string, MobileTranscriptHandoffEntry>();
    if (folderTurns === undefined) return map;
    for (let index = 0; index < folderTurns.length; index += 1) {
      const turn = folderTurns[index];
      if (turn === undefined) continue;
      const previous = index > 0 ? folderTurns[index - 1] : undefined;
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
  }, [modelOptions, providerDirectory, folderTurns]);
  const codeHandoffs = useMemo(() => {
    const map = new Map<string, MobileTranscriptHandoffEntry>();
    if (checkoutTurns === undefined) return map;
    let previous: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
    for (const turn of checkoutTurns) {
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
  }, [checkoutTurns, modelOptions, providerDirectory]);
  // One line per usage-limit stop, except the one the working pill names now.
  // Code keeps its latest turn's alone, as on the desktop.
  const { stopInPill } = props;
  const limitNotes = useMemo(() => {
    const notes = new Map<string, string>();
    const add = (
      id: string,
      limit: Parameters<typeof usageLimitLine>[0],
      ran: Parameters<typeof providerMeta>[2],
    ) => {
      const { providerName, fullLabel } = providerMeta(modelOptions, providerDirectory, ran);
      notes.set(
        id,
        usageLimitLine(limit, providerName === undefined ? undefined : fullLabel, new Date()),
      );
    };
    for (const turn of folderTurns ?? []) {
      const limit = turn.failure?.usageLimit;
      if (limit !== undefined && String(turn.turnId) !== stopInPill)
        add(String(turn.turnId), limit, turn.authority);
    }
    for (const attempt of view?.turns.flatMap((turn) => turn.attempts) ?? []) {
      if (attempt.usageLimit !== undefined && String(attempt.id) !== stopInPill)
        add(String(attempt.id), attempt.usageLimit, attempt);
    }
    const checkoutTurn =
      checkoutConversation?.hasLater === false ? checkoutTurns?.at(-1) : undefined;
    if (checkoutTurn?.usageLimit !== undefined && checkoutTurn.operationId !== stopInPill)
      add(checkoutTurn.operationId, checkoutTurn.usageLimit, {
        providerInstanceId: checkoutTurn.providerInstanceId ?? "",
        modelId: checkoutTurn.modelId ?? "",
      });
    return notes;
  }, [
    checkoutConversation?.hasLater,
    checkoutTurns,
    modelOptions,
    providerDirectory,
    stopInPill,
    view,
    folderTurns,
  ]);
  const attachmentsByMessage = useMemo(
    () =>
      view === undefined
        ? new Map<string, ReadonlyArray<FolderlessAttachment>>()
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
    (focusTurnId === undefined || textState.view === undefined
      ? undefined
      : textState.view.turns
          .find((turn) => String(turn.id) === focusTurnId)
          ?.userMessageRef.contentId.toString());
  const { awaitingLiveRead = false, replyDetail, turnActionsFor, onContinueOnDesktop } = props;
  const { threadLinks } = props;
  const { activeAttempt, retryableAttempt } = textState;
  const canRetry = !awaitingLiveRead && props.allowProductMutations && activeAttempt === undefined;
  const { agentLabels } = props;
  const shared = useMemo<TranscriptShared>(
    () => ({
      styles,
      replyDetail,
      providerDirectory,
      agentLabels,
      awaitingLiveRead,
      turnActionsFor,
      onContinueOnDesktop,
      openReview: hasOpenReview ? openReview : undefined,
      openCitedFile: hasOpenCitedFile ? openCitedFile : undefined,
      retry,
      onReplyOffset,
      attachmentSource,
      appTransport,
      appOrigin,
      appThreadId,
      toolRecordsTransport,
    }),
    [
      agentLabels,
      appOrigin,
      appThreadId,
      appTransport,
      attachmentSource,
      awaitingLiveRead,
      hasOpenCitedFile,
      hasOpenReview,
      onContinueOnDesktop,
      onReplyOffset,
      openCitedFile,
      openReview,
      providerDirectory,
      replyDetail,
      retry,
      styles,
      toolRecordsTransport,
      turnActionsFor,
    ],
  );
  return useMemo(() => {
    const rows: TranscriptRow[] = [];
    const row = (
      key: string,
      node: ReactElement,
      focused = false,
      mark?: TurnMark,
      findText?: TranscriptRow["findText"],
    ) =>
      rows.push({
        key,
        ...(findText === undefined ? {} : { findText }),
        focused,
        node: (
          <MessageActionsDisabledContext.Provider value={awaitingLiveRead}>
            {threadLinks === undefined ? (
              node
            ) : (
              <ThreadLinksContext.Provider value={threadLinks}>{node}</ThreadLinksContext.Provider>
            )}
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
      const textFor = (ref: FolderlessContentReference, role: "user" | "assistant") => {
        const content = byId.get(ref.contentId);
        return content?.role === role && content.digest === ref.digest ? content.body : undefined;
      };
      if (history.turns.length === 0)
        row("thread.text.empty", <Text style={styles.metaText}>{t("No messages yet")}</Text>);
      history.turns.forEach((turn, index) => {
        const prompt = turn.userMessageRef;
        const attempt = turn.attempts.at(-1);
        const reply = attempt?.outcome === "completed" ? attempt.responseRefs[0] : undefined;
        const answer = reply ? (textFor(reply, "assistant") ?? t("Reply unavailable.")) : undefined;
        const pending = attempt?.outcome === "queued" || attempt?.outcome === "streaming";
        const focusReply = reply !== undefined && reply.contentId === focusContentId;
        const focused = prompt.contentId === focusContentId || focusReply;
        row(
          `thread.text:${prompt.contentId}`,
          <View
            style={[styles.turn, index === 0 && !hasEarlier ? null : styles.nextTurn]}
            {...focusMark(focused, "mobile-thread-focused-message")}
          >
            <OpeningMessage
              at={turn.createdAt}
              body={textFor(prompt, "user") ?? t("Message content is unavailable.")}
              sender={turn.sender}
              shared={shared}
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
                  ? t("Waiting for a reply…")
                  : attempt?.outcome === "cancelled"
                    ? t("The reply was cancelled.")
                    : t("No reply was received.")}
              </Text>
            )}
          </View>,
          focused,
          { status: attempt?.outcome ?? "message" },
          [textFor(prompt, "user"), answer],
        );
      });
      return rows;
    }

    if (folderTurns !== undefined) {
      if (folderTurns.length === 0)
        row(
          "thread.folder.empty",
          <Text style={styles.metaText}>{MOBILE_COPY.transcriptEmpty}</Text>,
        );
      folderTurns.forEach((turn, index) => {
        const id = String(turn.turnId);
        row(
          `thread.folder:${id}`,
          <FolderTurnRow
            first={index === 0 && !hasEarlier}
            focused={id === focusTurnId}
            handoff={workHandoffs.get(id)}
            limitNote={limitNotes.get(id)}
            newest={index === folderTurns.length - 1}
            promptTargets={mobileFolderTurnTargets(folderTurns, index, "user")}
            replyTargets={
              turn.status === "completed"
                ? mobileFolderTurnTargets(folderTurns, index, "assistant")
                : undefined
            }
            shared={shared}
            strict={strictNote(turn.strictKept, folderTurns[index - 1]?.strictKept)}
            turn={turn}
          />,
          id === focusTurnId,
          {
            status: turn.status,
            files: turn.wroteFiles?.paths.length,
            truncated: turn.wroteFiles?.truncated,
          },
          [turn.prompt, turn.response],
        );
      });
    }
    if (checkoutTurns !== undefined) {
      if (checkoutTurns.length === 0)
        row(
          "thread.checkout.empty",
          <Text style={styles.metaText}>{MOBILE_COPY.transcriptEmpty}</Text>,
        );
      checkoutTurns.forEach((turn, index) => {
        const id = turn.operationId;
        row(
          `thread.checkout:${id}`,
          <CheckoutTurnRow
            first={index === 0 && !hasEarlier}
            focused={id === focusTurnId}
            handoff={codeHandoffs.get(id)}
            limitNote={limitNotes.get(id)}
            live={
              checkoutConversation !== undefined &&
              isCheckoutTurnUnderWay(checkoutConversation, turn)
            }
            newest={index === checkoutTurns.length - 1}
            promptTargets={mobileCheckoutTurnTargets(checkoutTurns, index, "user")}
            replyTargets={mobileCheckoutTurnTargets(checkoutTurns, index, "assistant")}
            shared={shared}
            strict={strictNote(turn.strictKept, checkoutTurns[index - 1]?.strictKept)}
            turn={turn}
          />,
          id === focusTurnId,
          { status: turn.status, files: turn.changedFiles?.total },
          [turn.prompt, turn.reply],
        );
      });
    }
    if (view !== undefined) {
      rowAboveTurns(
        "thread.text.head",
        <View style={styles.folderlessThreadHead}>
          {view.thread.handoffWarning !== undefined ? (
            <Text style={styles.warningText} testID="mobile-thread-handoff-warning">
              {MOBILE_COPY.handoffWarning}
            </Text>
          ) : null}
          {looseAttachments.length > 0 ? (
            <View testID="mobile-thread-meta">
              <SentAttachments
                attachments={looseAttachments.map(folderlessAttachment)}
                source={shared.attachmentSource}
                user={false}
              />
            </View>
          ) : null}
        </View>,
      );
      if (messages.length === 0)
        row(
          "thread.text.empty",
          <View style={styles.emptyFolderlessThread} testID="mobile-thread-empty">
            <Text style={styles.emptyTitle}>{MOBILE_COPY.threadStart}</Text>
            <Text style={styles.emptyBody}>{MOBILE_COPY.threadStartHelp}</Text>
          </View>,
        );
      const newestReply = messages.findLastIndex(({ content }) => {
        const role = content.role.toLowerCase();
        return role !== "user" && role !== "human";
      });
      // A folderless turn may have many message rows, but its outcome belongs to
      // the last reply alone, or to the prompt if it never got a reply.
      const outcomeByContentId = new Map<string, FolderlessAttempt["outcome"]>();
      const turnByContentId = new Map<string, FolderlessTurnView>();
      const knownAttempts = new Set<string>();
      const decisionByTurnId = new Map(
        (view.routeDecisions ?? []).map((entry) => [String(entry.turnId), entry.decision]),
      );
      const fallbackByContentId = new Map<string, string>();
      for (const turn of view.turns) {
        turnByContentId.set(String(turn.userMessageRef.contentId), turn);
        for (const attempt of turn.attempts) {
          knownAttempts.add(String(attempt.id));
          for (const ref of attempt.responseRefs) turnByContentId.set(String(ref.contentId), turn);
          if (attempt.researchRef) turnByContentId.set(String(attempt.researchRef.contentId), turn);
        }
        const latestAttempt = turn.attempts.at(-1);
        if (latestAttempt === undefined) continue;
        const last = latestAttempt.responseRefs.at(-1) ?? turn.userMessageRef;
        outcomeByContentId.set(String(last.contentId), latestAttempt.outcome);
        const decision = decisionByTurnId.get(String(turn.id));
        const firstResponse = latestAttempt.responseRefs[0];
        if (
          firstResponse !== undefined &&
          decision?.kind === "selected" &&
          decision.selectionKind === "fallback"
        ) {
          fallbackByContentId.set(
            String(firstResponse.contentId),
            t`Fallback route · ${String(decision.selectedCandidate.modelId)} — ${decision.reason}`,
          );
        }
      }
      const sources = new Map<string, FolderlessCitation[]>();
      const looseSources: FolderlessCitation[] = [];
      for (const citation of view.citations) {
        const attemptId = String(citation.attemptId);
        if (!knownAttempts.has(attemptId)) looseSources.push(citation);
        else sources.set(attemptId, [...(sources.get(attemptId) ?? []), citation]);
      }
      const mayRetry = (attempt: FolderlessAttempt | undefined) =>
        canRetry &&
        retryableAttempt !== undefined &&
        attempt !== undefined &&
        attempt.id === retryableAttempt.id;
      const lastMessage = new Map<string, string>();
      for (const { content } of messages) {
        const id = String(content.contentId);
        const owner = turnByContentId.get(id);
        if (owner !== undefined) lastMessage.set(String(owner.id), id);
      }
      messages.forEach(({ content, targets, reply }, index) => {
        const id = String(content.contentId);
        const turn = turnByContentId.get(id);
        const showVisuals = turn !== undefined && lastMessage.get(String(turn.id)) === id;
        const focused =
          focusVisualId !== undefined
            ? showVisuals && String(turn?.id) === focusTurnId
            : id === focusContentId ||
              (focusContentId !== undefined &&
                reply?.refs.some((ref) => ref.contentId === focusContentId) === true);
        const question = turn !== undefined && String(turn.userMessageRef.contentId) === id;
        const started = attempts.starts.get(id);
        const ended = attempts.ends.get(id);
        const unanswered = attempts.unanswered.get(id) ?? [];
        const before = folderlessThreadAnnotations.beforeContentId.get(id);
        const activityAbove = started !== undefined && drawsActivity(started);
        if (activityAbove)
          row(
            `thread.text.attempt:${String(started.id)}`,
            <FolderlessAttemptRow
              after={undefined}
              attempt={started}
              before={before}
              beforeId={id}
              citations={undefined}
              ends={false}
              limitNote={undefined}
              shared={shared}
            />,
          );
        row(
          `thread.text:${id}`,
          <FolderlessMessageRow
            after={folderlessThreadAnnotations.afterContentId.get(id)}
            at={messageTimes.get(id)}
            before={activityAbove ? undefined : before}
            citations={ended === undefined ? undefined : sources.get(String(ended.id))}
            content={content}
            delivery={question ? turn.delivery : undefined}
            sender={question ? turn.sender : undefined}
            ends={ended}
            fallbackNote={fallbackByContentId.get(id)}
            focused={focused}
            joined={reply?.body}
            showVisuals={showVisuals}
            limitNote={ended === undefined ? undefined : limitNotes.get(String(ended.id))}
            newestReply={index === newestReply}
            question={(index > 0 || hasEarlier) && content.role.toLowerCase() === "user"}
            retryable={mayRetry(started) || unanswered.some(mayRetry)}
            sentWith={attachmentsByMessage.get(id)}
            shared={shared}
            targets={targets}
            turnId={turn === undefined ? undefined : String(turn.id)}
          />,
          focused,
          {
            status:
              outcomeByContentId.get(String(reply?.refs.at(-1)?.contentId ?? id)) ?? "message",
          },
          [reply?.body ?? content.body],
        );
        for (const attempt of unanswered) {
          const attemptId = String(attempt.id);
          const citations = sources.get(attemptId);
          const limitNote = limitNotes.get(attemptId);
          const above = folderlessThreadAnnotations.beforeContentId.get(attemptId);
          const below = folderlessThreadAnnotations.afterContentId.get(attemptId);
          if (
            drawsActivity(attempt) ||
            drawsEnd(attempt, limitNote, citations) ||
            above !== undefined ||
            below !== undefined
          )
            row(
              `thread.text.attempt:${attemptId}`,
              <FolderlessAttemptRow
                after={below}
                attempt={attempt}
                before={above}
                beforeId={attemptId}
                citations={citations}
                ends
                limitNote={limitNote}
                shared={shared}
              />,
            );
        }
      });
      if (folderlessThreadAnnotations.trailing.length > 0 || looseSources.length > 0)
        row(
          "thread.text.trailing",
          <View style={styles.turn}>
            <FolderlessSources citations={looseSources} shared={shared} />
            <FolderlessThreadAnnotations
              annotations={folderlessThreadAnnotations.trailing}
              id="trailing"
              shared={shared}
            />
          </View>,
        );
    }
    return rows;
  }, [
    agentLabels,
    attachmentsByMessage,
    attempts,
    awaitingLiveRead,
    canRetry,
    folderlessThreadAnnotations,
    checkoutConversation,
    codeHandoffs,
    checkoutTurns,
    earlierState,
    focusContentId,
    focusTurnId,
    focusVisualId,
    hasEarlier,
    history,
    limitNotes,
    looseAttachments,
    messageTimes,
    messages,
    onReplyOffset,
    providerDirectory,
    retryableAttempt,
    shared,
    styles,
    view,
    workHandoffs,
    folderTurns,
    threadLinks,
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
