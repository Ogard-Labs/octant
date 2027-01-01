import { noteTypedComposerText, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  messageSenderFrom,
  messageSenderOf,
  messageSenderText,
  messageSenderThread,
  messageSenderTitle,
} from "@octant/client-runtime/message-sender-words";
import type { MobileProviderDirectoryEntry } from "@octant/client-runtime";
import { useMemo, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { Text, TextInput } from "../../ui/Text";
import type { ThreadMessageQueueSnapshot } from "@octant/contracts";
import { MOBILE_COPY } from "../../copy";
import { space, typography, useTheme } from "../../../design-system";
import { useKeyboardHeight } from "../../ui/KeyboardRoom";
import { IconButton } from "../../ui/IconButton";
import { transcriptTarget } from "../../ui/transcriptLayout";
import { agentMentionDraft } from "../../ui/agentMentionDraft";
import type { DraftSelection } from "../../ui/composerInserts";
import { ActionMenu } from "../../ui/ActionMenu";
import { queueControl, queuedMessageRows } from "./queuedMessageRows";
import type { SenderThreads } from "./senderThreads";
import { STEERING_COPY } from "./steeringCopy";
import { waitingBubble } from "./waitingBubble";
import { t } from "../../language/translate";

function editScope(messageId: string): string {
  return `queue-edit:${messageId}`;
}

/**
 * What waits on the computer behind the running turn, above the composer: each
 * message as the person's own fainter bubble, with what it waits on and its
 * actions on one line below. A message still waiting can be edited, sent now,
 * moved or removed, when this phone may change the queue; one on its way cannot.
 * Whoever acts as the computer's person also pauses and resumes the queue.
 */
export function QueuedMessages(props: {
  readonly queue: ThreadMessageQueueSnapshot;
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  /** Names the thread a waiting message came from. */
  readonly senderPlace: SenderThreads["place"];
  /** Just sent, and the computer has not said yet whether the turn takes it. */
  readonly settling?: string | undefined;
  /** A change is on its way, so no second one starts. */
  readonly changing: boolean;
  /** The composer shows a shortcut to the queue while it holds the keyboard. */
  readonly collapsed?: boolean;
  /** Undefined where this phone may only read the queue. */
  readonly actions:
    | {
        readonly onEdit: (
          messageId: string,
          prompt: string,
          typedByPerson: boolean,
        ) => Promise<boolean>;
        readonly onSendNow: (messageId: string) => void;
        readonly onRemove: (messageId: string) => void;
        /** Undefined on a phone the computer lets change only messages, not their order. */
        readonly manage:
          | {
              readonly onMove: (messageId: string, step: -1 | 1) => void;
              readonly onPause: () => void;
              readonly onResume: () => void;
            }
          | undefined;
      }
    | undefined;
}) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  // Beside the keyboard, still room for one whole message and its actions.
  const quarter = Math.round(height / 4);
  const queueHeight =
    keyboard > 0 ? Math.max(96, Math.min(quarter, Math.floor((height - keyboard) / 3))) : quarter;
  const [editing, setEditing] = useState<{ readonly messageId: string; readonly text: string }>();
  const selection = useRef<DraftSelection>(undefined);
  const { items, holdReason, paused } = props.queue;
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const seen = useRef<ReadonlySet<string>>(new Set(items.map((item) => String(item.messageId))));
  // The list is about two messages tall, so one just sent would stand below its
  // edge with what the computer did with it. A move or a removal scrolls nothing.
  const showNewLast = () => {
    const last = items.at(-1);
    const added = last !== undefined && !seen.current.has(String(last.messageId));
    seen.current = new Set(items.map((item) => String(item.messageId)));
    if (added && editing === undefined) list.current?.scrollToEnd({ animated: false });
  };
  const styles = useMemo(
    () =>
      StyleSheet.create({
        rows: { maxHeight: queueHeight, flexGrow: 0 },
        messages: { paddingHorizontal: space.md },
        bubble: waitingBubble(colors),
        text: { ...typography.body, color: colors.textPrimary },
        input: {
          ...typography.body,
          alignSelf: "stretch",
          maxHeight: Math.max(typography.body.lineHeight, queueHeight - transcriptTarget - 16),
          color: colors.textPrimary,
          padding: 0,
        },
        line: {
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "flex-end",
          columnGap: space.xs,
          minHeight: transcriptTarget,
        },
        // They stay together: with a longer state they move under it as one.
        actions: {
          flexDirection: "row",
          flexShrink: 1,
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "flex-end",
          columnGap: space.xs,
        },
        state: { ...typography.meta, color: colors.textSecondary, paddingHorizontal: space.sm },
        action: {
          minHeight: transcriptTarget,
          justifyContent: "center",
          paddingHorizontal: space.sm,
        },
        actionLabel: { ...typography.detail, color: colors.accent, fontWeight: "500" },
        head: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          columnGap: space.xs,
          paddingLeft: space.md + space.sm,
          paddingRight: space.md,
        },
        headText: {
          ...typography.meta,
          color: colors.textSecondary,
          flexShrink: 1,
          textAlign: "right",
          paddingVertical: space.xs,
        },
      }),
    [colors, queueHeight],
  );
  const held = paused || holdReason !== undefined;
  if (props.collapsed || (items.length === 0 && !held)) return null;
  const rows = queuedMessageRows(props.queue, props.actions !== undefined);
  const manage = props.actions?.manage;
  const control = manage === undefined ? undefined : queueControl(props.queue);
  // What stands behind a message going into the running turn may follow it
  // there, unless it was sent to wait for the next one.
  const steered = items.findIndex((item) => item.steering === true);
  const textAction = (label: string, onPress: () => void, disabled: boolean, testID: string) => (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed || disabled ? { opacity: 0.5 } : null]}
      testID={testID}
    >
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
  return (
    <View testID="mobile-thread-queue">
      {held || control !== undefined ? (
        <View style={styles.head}>
          <Text
            accessibilityLiveRegion="polite"
            style={styles.headText}
            testID="mobile-thread-queue-state"
          >
            {!held
              ? STEERING_COPY.waiting(items.length)
              : manage === undefined
                ? MOBILE_COPY.queueHeld
                : STEERING_COPY.held[holdReason ?? "paused"]}
          </Text>
          {manage === undefined || control === undefined
            ? null
            : textAction(
                control === "pause" ? STEERING_COPY.pause : STEERING_COPY.resume,
                control === "pause" ? manage.onPause : manage.onResume,
                props.changing,
                `mobile-thread-queue-${control}`,
              )}
        </View>
      ) : null}
      <ScrollView
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        onContentSizeChange={showNewLast}
        ref={list}
        style={styles.rows}
      >
        {items.map((item, index) => {
          const row = rows[index];
          const messageId = String(item.messageId);
          const { actions } = props;
          if (editing?.messageId === messageId && actions !== undefined) {
            const draft = agentMentionDraft(
              editing.text,
              props.agentLabels,
              props.providerDirectory,
            );
            return (
              <View key={messageId}>
                <View style={[styles.bubble, { width: "84%" }]}>
                  <TextInput
                    accessibilityLabel={MOBILE_COPY.queueEditLabel}
                    autoFocus
                    multiline
                    onSelectionChange={({ nativeEvent }) => {
                      selection.current = draft.fromShown(nativeEvent.selection);
                    }}
                    onChangeText={(shown) => {
                      const { value: text } = draft.input(shown, selection.current);
                      // The person's own typing in the edit field, as the composer notes it.
                      noteTypedComposerText(editScope(messageId), text);
                      setEditing({ messageId, text });
                    }}
                    style={styles.input}
                    testID="mobile-thread-queue-input"
                    value={draft.shown}
                  />
                </View>
                <View style={styles.line}>
                  {textAction(
                    MOBILE_COPY.queueCancelEdit,
                    () => setEditing(undefined),
                    false,
                    "mobile-thread-queue-cancel",
                  )}
                  {textAction(
                    MOBILE_COPY.queueSave,
                    () =>
                      void actions
                        .onEdit(
                          messageId,
                          editing.text,
                          typedClaimFor(editScope(messageId), editing.text).typedByPerson === true,
                        )
                        .then((saved) => {
                          if (saved) setEditing(undefined);
                        }),
                    props.changing || editing.text.trim().length === 0,
                    "mobile-thread-queue-save",
                  )}
                </View>
              </View>
            );
          }
          const prompt = item.payload?.prompt;
          const sender = messageSenderOf(item.sender, prompt);
          return (
            <View key={messageId}>
              <View style={styles.bubble}>
                {sender === undefined ? null : (
                  <Text style={styles.state}>
                    {messageSenderFrom(
                      sender,
                      messageSenderTitle(sender, props.senderPlace(messageSenderThread(sender)), t),
                      t,
                    )}
                  </Text>
                )}
                {sender?.textNotKept === true ? null : (
                  <Text numberOfLines={3} style={styles.text}>
                    {sender === undefined
                      ? agentMentionDraft(
                          prompt ?? MOBILE_COPY.queueUnreadable,
                          props.agentLabels,
                          props.providerDirectory,
                        ).shown
                      : (messageSenderText(sender, prompt) ?? MOBILE_COPY.queueUnreadable)}
                  </Text>
                )}
              </View>
              <View style={styles.line}>
                <Text style={styles.state}>
                  {item.status !== "queued"
                    ? MOBILE_COPY.queueSending
                    : item.steering === true
                      ? MOBILE_COPY.queueSteering
                      : item.waitsForNextTurn !== true &&
                          (props.settling === messageId || (steered !== -1 && index > steered))
                        ? MOBILE_COPY.queueWaiting
                        : MOBILE_COPY.queueWaitsForNextTurn}
                </Text>
                {actions === undefined || row === undefined || row.actions.length === 0 ? null : (
                  <View style={styles.actions}>
                    {row.actions.includes("send-now")
                      ? textAction(
                          MOBILE_COPY.queueSendNow,
                          () => actions.onSendNow(messageId),
                          props.changing,
                          `mobile-thread-queue-send-now-${messageId}`,
                        )
                      : null}
                    {row.actions.includes("edit")
                      ? textAction(
                          MOBILE_COPY.queueEdit,
                          () => {
                            selection.current = undefined;
                            setEditing({ messageId, text: row.text });
                          },
                          props.changing,
                          `mobile-thread-queue-edit-${messageId}`,
                        )
                      : null}
                    {manage !== undefined && (row.moves.up || row.moves.down) ? (
                      <ActionMenu
                        color={colors.textSecondary}
                        icon="ellipsis-horizontal"
                        iconSize={18}
                        items={[
                          {
                            id: "up",
                            label: STEERING_COPY.moveUp,
                            icon: "arrow-up",
                            disabled: props.changing || !row.moves.up,
                            onPress: () => manage.onMove(messageId, -1),
                          },
                          {
                            id: "down",
                            label: STEERING_COPY.moveDown,
                            icon: "arrow-down",
                            disabled: props.changing || !row.moves.down,
                            onPress: () => manage.onMove(messageId, 1),
                          },
                        ]}
                        label={STEERING_COPY.moreFor}
                        testID={`mobile-thread-queue-more-${messageId}`}
                      />
                    ) : null}
                    {row.actions.includes("remove") ? (
                      <IconButton
                        accessibilityLabel={MOBILE_COPY.queueRemove}
                        disabled={props.changing}
                        iconSize={16}
                        name="close"
                        onPress={() => actions.onRemove(messageId)}
                        size={transcriptTarget}
                        testID={`mobile-thread-queue-remove-${messageId}`}
                        variant="ghost"
                      />
                    ) : null}
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
