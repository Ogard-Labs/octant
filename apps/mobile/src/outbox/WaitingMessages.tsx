import { useMemo } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { MOBILE_COPY } from "../copy";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { useWhileHere } from "../ui/useWhileHere";
import type { WaitingMessage } from "./outbox";

/** One thread’s waiting messages, in queue order, here or in the full Outbox. */
export function WaitingMessages(props: {
  readonly messages: ReadonlyArray<WaitingMessage>;
  readonly unsaved: boolean;
  readonly onEdit?: ((message: WaitingMessage) => void) | undefined;
  readonly onDelete: (message: WaitingMessage) => void;
  readonly onTryAgain: ((message: WaitingMessage) => void) | undefined;
  readonly preview?: boolean;
}) {
  const { colors } = useTheme();
  const whileHere = useWhileHere();
  const { onDelete, onEdit, onTryAgain } = props;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        message: { alignItems: "flex-end", gap: 4, paddingTop: space.sm },
        preview: {
          paddingHorizontal: space.md,
          paddingTop: space.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          gap: space.xs,
        },
        bubble: {
          maxWidth: "84%",
          borderRadius: radii.bubble,
          paddingHorizontal: 14,
          paddingVertical: 10,
          backgroundColor: colors.userBubble,
          opacity: 0.6,
        },
        text: { color: colors.textPrimary, fontSize: typography.body.fontSize, lineHeight: 22 },
        line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.md },
        state: { flexDirection: "row", flexShrink: 1, alignItems: "center", gap: 5 },
        stateText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
        },
        action: {
          color: colors.accent,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
          paddingVertical: 12,
        },
      }),
    [colors],
  );
  return props.messages.map((message, index) => {
    const refused = message.refused !== undefined;
    const state = refused
      ? `Blocked · ${formatScreenshotSafeLabel(message.refused)}`
      : message.attempted
        ? MOBILE_COPY.outboxMayBeSent
        : index > 0
          ? "Waiting for an earlier message"
          : MOBILE_COPY.outboxWaiting;
    const action = (id: string, label: string, onPress: () => void) => (
      <Pressable
        accessibilityRole="button"
        hitSlop={6}
        testID={`mobile-outbox-${id}-${message.id}`}
        onPress={onPress}
      >
        <Text style={[styles.action, id === "delete" && { color: colors.danger }]}>{label}</Text>
      </Pressable>
    );
    const remove = () => {
      if (!message.attempted) return onDelete(message);
      Alert.alert(MOBILE_COPY.outboxDeleteTitle, MOBILE_COPY.outboxDeleteSent, [
        { text: "Cancel", style: "cancel" },
        {
          text: MOBILE_COPY.outboxDelete,
          style: "destructive",
          onPress: whileHere(() => onDelete(message)),
        },
      ]);
    };
    const status = (
      <View style={styles.state}>
        <Icon
          color={refused ? colors.danger : colors.textSecondary}
          name={refused ? "alert-circle-outline" : "time-outline"}
          size={14}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.stateText, refused && { color: colors.danger }]}
        >
          {state}
        </Text>
      </View>
    );
    return (
      <View
        key={message.id}
        style={props.preview ? styles.preview : styles.message}
        testID={`mobile-outbox-${message.id}`}
      >
        {props.preview ? (
          <Text numberOfLines={3} style={styles.text}>
            {formatScreenshotSafeLabel(message.text, 240)}
          </Text>
        ) : (
          <View style={styles.bubble}>
            <Text style={styles.text}>{message.text}</Text>
          </View>
        )}
        {props.unsaved ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.stateText, { color: colors.danger }]}
          >
            {MOBILE_COPY.outboxUnsaved}
          </Text>
        ) : null}
        {props.preview ? status : null}
        <View style={styles.line}>
          {props.preview ? null : status}
          {refused && onTryAgain && index === 0
            ? action("retry", MOBILE_COPY.outboxTryAgain, () => onTryAgain(message))
            : null}
          {/* Words its computer may already have are not changed into others. */}
          {message.attempted || !onEdit
            ? null
            : action("edit", MOBILE_COPY.outboxEdit, () => onEdit(message))}
          {action("delete", MOBILE_COPY.outboxDelete, remove)}
        </View>
      </View>
    );
  });
}
