import { noteTypedComposerText, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  messageSenderFrom,
  messageSenderOf,
  messageSenderText,
  messageSenderTitle,
} from "@octant/client-runtime/message-sender-words";
import type { MobileProviderDirectoryEntry } from "@octant/client-runtime";
import { useMemo, useRef, useState } from "react";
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
import { queuedMessageRows } from "./queuedMessageRows";
import type { SenderThreads } from "./senderThreads";
import { waitingBubble } from "./waitingBubble";

function editScope(messageId: string): string {
  return `queue-edit:${messageId}`;
}

/**
 * What waits on the computer behind the running turn, above the composer: each
 * message as the person's own dashed bubble, with what it waits on and its
 * actions on one line below. A message still waiting can be edited, sent now or
 * removed, when this phone may change the queue; one on its way cannot.
 */
export function QueuedMessages(props: {
  readonly queue: ThreadMessageQueueSnapshot;
  readonly providerDirectory?: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly agentLabels?: ReadonlyMap<string, string> | undefined;
  /** Names the thread a waiting message came from. */
  readonly senderPlace: SenderThreads["place"];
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
        state: { ...typography.meta, color: colors.textSecondary, paddingHorizontal: space.sm },
        action: {
          minHeight: transcriptTarget,
          justifyContent: "center",
          paddingHorizontal: space.sm,
        },
        actionLabel: { ...typography.detail, color: colors.accent, fontWeight: "500" },
        hold: {
          ...typography.meta,
          color: colors.textSecondary,
          paddingHorizontal: space.md + space.sm,
          paddingBottom: space.xs,
          textAlign: "right",
        },
      }),
    [colors, queueHeight],
  );
  if (props.collapsed || items.length === 0) return null;
  const rows = queuedMessageRows(items, props.actions !== undefined);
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
      {paused || holdReason !== undefined ? (
        <Text style={styles.hold}>{MOBILE_COPY.queueHeld}</Text>
      ) : null}
      <ScrollView
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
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
                      messageSenderTitle(sender, props.senderPlace(sender)),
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
                      : item.waitsForNextTurn === true || steered === -1 || index < steered
                        ? MOBILE_COPY.queueWaitsForNextTurn
                        : MOBILE_COPY.queueWaiting}
                </Text>
                {actions === undefined || row === undefined || row.actions.length === 0 ? null : (
                  <>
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
                  </>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}
