import {
  messageHostNote,
  messageSenderFirstWords,
  messageSenderIsAgent,
  messageSenderLabel,
  messageSenderMeta,
  messageSenderText,
  messageSenderThread,
  messageSenderTitle,
  SENDER_TEXT_NOT_KEPT,
  sentMessageState,
  sentMessageTitle,
  type MessageThread,
} from "@octant/client-runtime/message-sender-words";
import type {
  MessageSender,
  MessageSenderKind,
  ThreadSentMessageReceipt,
} from "@octant/contracts/message-sender";
import * as Clipboard from "expo-clipboard";
import { useContext, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { radii, space, typography, useTheme } from "../../../design-system";
import { MOBILE_COPY } from "../../copy";
import { Icon } from "../../ui/Icon";
import { MessageActions, type MessageActionItem } from "../../ui/MessageActions";
import { MessageBlocks } from "../../ui/MessageBlocks";
import { MessageActionsDisabledContext } from "../../ui/MessageActionsDisabledContext";
import { Text } from "../../ui/Text";
import type { MobileIconName } from "../../ui/symbols";
import { pressFeedback, transcriptTarget } from "../../ui/transcriptLayout";
import { messageTime } from "../../ui/turnTime";
import { useSenderThreads } from "./senderThreads";
import { TurnNote } from "./TurnNotes";
import { t, tShared } from "../../language/translate";

const KIND_ICONS: Readonly<Record<MessageSenderKind, MobileIconName>> = {
  thread: "chatbubbles-outline",
  coordinator: "people-outline",
  worker: "people-outline",
  navigator: "sparkles-outline",
  automation: "calendar-outline",
  computer: "desktop-outline",
  "outside-agent": "link-outline",
  wake: "alarm-outline",
};

const NO_ACTIONS: ReadonlyArray<MessageActionItem> = [];

/**
 * A message the person did not write, on one line in the pill shape: who sent
 * it, how it begins, and the mark for outside content where an agent wrote it.
 * Pressed, it opens in place to its text. One this thread received and one its
 * agent sent both stand at the leading edge, as every reply does.
 */
function Line(props: {
  readonly label: string;
  readonly icon: MobileIconName;
  readonly name: string;
  readonly words: string | undefined;
  readonly outside?: boolean;
  readonly state?: { readonly text: string; readonly refused: boolean };
  readonly testID: string;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: { width: "100%", alignItems: "flex-start" },
        target: { maxWidth: "100%", minHeight: transcriptTarget, justifyContent: "center" },
        pill: {
          maxWidth: "100%",
          minHeight: 36,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: 12,
          paddingVertical: 6,
          backgroundColor: colors.surfaceSolid,
          borderColor: colors.hairline,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
        },
        name: {
          flexShrink: 1,
          color: colors.textPrimary,
          fontSize: typography.caption.fontSize,
          fontWeight: "500",
        },
        // The first words give way before the name does.
        words: {
          flexShrink: 9999,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
        },
        state: { color: colors.textSecondary, fontSize: typography.caption.fontSize },
        refused: { color: colors.danger },
        body: {
          alignSelf: "stretch",
          gap: space.sm,
          paddingStart: space.md,
          borderStartColor: colors.hairlineStrong,
          borderStartWidth: 1,
        },
      }),
    [colors],
  );
  return (
    <View style={styles.row} testID={props.testID}>
      <Pressable
        accessibilityLabel={props.label}
        accessibilityRole="button"
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        testID={`${props.testID}-toggle`}
        {...pressFeedback(colors.textPrimary, styles.target)}
      >
        <View style={styles.pill}>
          <Icon color={colors.textSecondary} name={props.icon} size={16} />
          <Text numberOfLines={1} style={styles.name}>
            {props.name}
          </Text>
          {open || props.words === undefined ? null : (
            <Text numberOfLines={1} style={styles.words}>
              {tShared(props.words)}
            </Text>
          )}
          {props.state === undefined ? null : (
            <Text style={[styles.state, props.state.refused ? styles.refused : null]}>
              {props.state.text}
            </Text>
          )}
          {props.outside === true ? (
            <Icon color={colors.textSecondary} name="enter-outline" size={16} />
          ) : null}
          <Icon color={colors.textTertiary} name={open ? "chevron-up" : "chevron-down"} size={16} />
        </View>
      </Pressable>
      {open ? <View style={styles.body}>{props.children}</View> : null}
    </View>
  );
}

function AsWritten(props: { readonly children: string }) {
  const { colors } = useTheme();
  return (
    <Text selectable style={{ ...typography.body, color: colors.textPrimary }}>
      {props.children}
    </Text>
  );
}

/** Copy and Open thread, then what the turn itself offers. */
function LineActions(props: {
  readonly copy: string | undefined;
  readonly thread: MessageThread;
  readonly turnActions?: ReadonlyArray<MessageActionItem>;
}) {
  const { copy, thread } = props;
  const disabled = useContext(MessageActionsDisabledContext);
  const { place, open, reading } = useSenderThreads();
  const opens =
    thread.threadId !== undefined &&
    thread.threadId !== reading &&
    place(thread).thread !== undefined;
  if (disabled) return null;
  return (
    <MessageActions
      actions={[
        ...(copy === undefined
          ? []
          : [
              {
                id: "copy",
                label: t("Copy"),
                icon: "copy-outline" as const,
                onPress: async () => {
                  await Clipboard.setStringAsync(copy);
                },
              },
            ]),
        ...(opens && open !== undefined
          ? [
              {
                id: "open-thread",
                label: MOBILE_COPY.senderOpenThread,
                icon: "open-outline" as const,
                onPress: () => open(thread),
              },
            ]
          : []),
        ...(props.turnActions ?? NO_ACTIONS),
      ]}
    />
  );
}

/**
 * A message this thread received from another thread, an agent or Octant
 * itself. An agent's words are Markdown, as in any reply; a routine's are what
 * the person typed and stay as they typed them.
 */
export function SenderMessage(props: {
  readonly sender: MessageSender;
  /** The stored prompt, read where the record gives no words of its own. */
  readonly prompt: string | undefined;
  readonly at?: string | undefined;
  /** The runtime took it into the turn while it ran. */
  readonly steered?: boolean;
  /** Fork from here and Rewind to here, for a message that opened a turn. */
  readonly turnActions?: ReadonlyArray<MessageActionItem>;
  readonly testID: string;
}) {
  const { sender } = props;
  const { place } = useSenderThreads();
  const title = messageSenderTitle(sender, place(messageSenderThread(sender)), t);
  const text = messageSenderText(sender, props.prompt);
  const words = messageSenderFirstWords(sender, text);
  const note = tShared(messageHostNote(sender, props.prompt));
  const time = props.at === undefined ? undefined : messageTime(props.at, new Date());
  const meta = messageSenderMeta(sender, time, t);
  const label = messageSenderLabel(sender, title, words, t);
  return (
    <Line
      icon={KIND_ICONS[sender.kind]}
      label={props.steered === true ? `${label} ${MOBILE_COPY.steeredMessage}.` : label}
      name={title}
      outside={messageSenderIsAgent(sender)}
      testID={props.testID}
      words={words}
    >
      {text === undefined || text.trim() === "" ? (
        <TurnNote>
          {sender.textNotKept === true ? tShared(SENDER_TEXT_NOT_KEPT) : MOBILE_COPY.promptMissing}
        </TurnNote>
      ) : messageSenderIsAgent(sender) ? (
        <MessageBlocks text={text} tone="assistant" />
      ) : (
        <AsWritten>{text}</AsWritten>
      )}
      {note === undefined ? null : <TurnNote>{note}</TurnNote>}
      <TurnNote>
        {props.steered === true ? `${meta} · ${MOBILE_COPY.steeredMessage}` : meta}
      </TurnNote>
      <LineActions
        copy={text}
        thread={messageSenderThread(sender)}
        {...(props.turnActions === undefined ? {} : { turnActions: props.turnActions })}
      />
    </Line>
  );
}

/** More than three messages in a row from one sender, under how many there are. */
export function SenderRun(props: {
  readonly sender: MessageSender;
  readonly count: number;
  readonly testID: string;
  readonly children: ReactNode;
}) {
  const { sender } = props;
  const { place } = useSenderThreads();
  const outside = messageSenderIsAgent(sender);
  const name = MOBILE_COPY.senderRun(
    props.count,
    messageSenderTitle(sender, place(messageSenderThread(sender)), t),
  );
  return (
    <Line
      icon={KIND_ICONS[sender.kind]}
      label={outside ? t`${name}, written by an agent. Outside content.` : name}
      name={name}
      outside={outside}
      testID={props.testID}
      words={undefined}
    >
      {props.children}
    </Line>
  );
}

/** What one of the turn's tool calls sent to another thread. */
export function SentMessage(props: {
  readonly receipt: ThreadSentMessageReceipt;
  readonly testID: string;
}) {
  const { receipt } = props;
  const { place } = useSenderThreads();
  const thread: MessageThread = {
    kind: "thread",
    threadId: receipt.computer === undefined ? receipt.threadId : undefined,
  };
  const title = sentMessageTitle(receipt, place(thread), t);
  const state = sentMessageState(receipt, t);
  const { reason, firstWords } = receipt;
  return (
    <Line
      icon="chatbubbles-outline"
      label={[`${title}.`, `${state}.`, reason, firstWords].filter(Boolean).join(" ")}
      name={title}
      state={{ text: state, refused: receipt.state === "refused" }}
      testID={props.testID}
      words={reason ?? firstWords}
    >
      {reason === undefined ? null : <AsWritten>{reason}</AsWritten>}
      {firstWords === undefined ? (
        <TurnNote>{MOBILE_COPY.sentTextNotKept}</TurnNote>
      ) : (
        <AsWritten>{firstWords}</AsWritten>
      )}
      <TurnNote>{`${state} · ${MOBILE_COPY.sentByAgent}`}</TurnNote>
      <LineActions copy={firstWords} thread={thread} />
    </Line>
  );
}
