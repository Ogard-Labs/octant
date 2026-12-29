import { useMemo } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import { MIN_TAP_TARGET } from "../ui/touchTarget";
import { Text } from "../ui/Text";
import { MOBILE_COPY } from "../copy";
import { radii, space, typography, useTheme } from "../../design-system";
import { waitingBubble } from "../inbox/thread/waitingBubble";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { useWhileHere } from "../ui/useWhileHere";
import type { OutboxApi } from "./OutboxContext";
import { RepairWaitingFiles } from "./RepairWaitingFiles";
import type { WaitingFile, WaitingMessage } from "./outbox";
import type { OutboxProgress } from "./outboxStore";
import { WAITING_FILES_COPY } from "./waitingFilesCopy";
import { t } from "../language/translate";

/** One thread’s waiting messages, in queue order, here or in the full Outbox. */
export function WaitingMessages(props: {
  readonly messages: ReadonlyArray<WaitingMessage>;
  readonly unsaved: boolean;
  readonly onEdit?: ((message: WaitingMessage) => void) | undefined;
  readonly deleting?: ReadonlySet<string> | undefined;
  readonly onUndo?: (id: string) => void;
  readonly onDelete: (message: WaitingMessage) => void;
  readonly onRepair?: OutboxApi["repairFile"] | undefined;
  readonly onTryAgain: ((message: WaitingMessage) => void) | undefined;
  readonly preview?: boolean;
  readonly progress?: OutboxProgress | undefined;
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
        bubble: waitingBubble(colors),
        text: { ...typography.body, color: colors.textPrimary },
        line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.md },
        state: { flexDirection: "row", flexShrink: 1, alignItems: "center", gap: 5 },
        stateText: {
          flexShrink: 1,
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
        },
        target: {
          minWidth: MIN_TAP_TARGET,
          minHeight: MIN_TAP_TARGET,
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: space.sm,
        },
        action: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "600",
          paddingVertical: 12,
        },
      }),
    [colors],
  );
  return props.messages.map((message, index) => {
    const refused = message.refused !== undefined;
    const step = props.progress?.id === message.id ? props.progress.step : undefined;
    const state = refused
      ? t`Blocked · ${formatScreenshotSafeLabel(message.refused, 200)}`
      : step !== undefined
        ? step.kind === "start"
          ? WAITING_FILES_COPY.starting
          : WAITING_FILES_COPY.uploading(step.at, step.count)
        : message.attempted
          ? MOBILE_COPY.outboxMayBeSent
          : index > 0
            ? t("Waiting for an earlier message")
            : MOBILE_COPY.outboxWaiting;
    const action = (id: string, label: string, onPress: () => void) => (
      <Pressable
        accessibilityRole="button"
        style={[
          styles.target,
          props.preview && (id === "delete" || id === "undo") && { marginStart: "auto" },
        ]}
        testID={`mobile-outbox-${id}-${message.id}`}
        onPress={onPress}
      >
        <Text style={[styles.action, id === "delete" && { color: colors.danger }]}>{label}</Text>
      </Pressable>
    );
    if (props.deleting?.has(message.id)) {
      return (
        <View
          key={message.id}
          style={[styles.line, { paddingHorizontal: space.md }]}
          accessibilityLiveRegion="polite"
        >
          <Text style={styles.stateText}>
            {props.unsaved ? MOBILE_COPY.outboxUnsaved : t("Message deleted")}
          </Text>
          {action("undo", t("Undo"), () => props.onUndo?.(message.id))}
        </View>
      );
    }
    const remove = () => {
      if (!message.attempted) return onDelete(message);
      Alert.alert(MOBILE_COPY.outboxDeleteTitle, MOBILE_COPY.outboxDeleteSent, [
        { text: t("Cancel"), style: "cancel" },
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
          <View style={[styles.bubble, refused && { borderColor: colors.danger }]}>
            <Text style={styles.text}>{message.text}</Text>
          </View>
        )}
        {message.files === undefined || message.files.length === 0 ? null : props.onRepair &&
          refused &&
          !message.attempted &&
          index === 0 ? (
          <RepairWaitingFiles message={message} onRepair={props.onRepair} />
        ) : (
          <WaitingFiles files={message.files} end={props.preview !== true} />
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

/** The files a waiting message takes along, by name; the phone's copies stay sealed. */
function WaitingFiles(props: {
  readonly files: ReadonlyArray<WaitingFile>;
  readonly end: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${WAITING_FILES_COPY.files(props.files.length)}: ${props.files
        .map((file) => formatScreenshotSafeLabel(file.displayName))
        .join(", ")}`}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        gap: space.xs,
        justifyContent: props.end ? "flex-end" : "flex-start",
      }}
    >
      {props.files.map((file) => (
        <View
          key={file.id}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            maxWidth: 230,
            minHeight: 28,
            paddingHorizontal: 9,
            borderRadius: radii.pill,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.hairline,
            backgroundColor: colors.control,
          }}
        >
          <Icon
            color={colors.textSecondary}
            name={file.mediaType.startsWith("image/") ? "image-outline" : "document-outline"}
            size={14}
          />
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: colors.textSecondary,
              fontSize: typography.meta.fontSize,
            }}
          >
            {formatScreenshotSafeLabel(file.displayName)}
          </Text>
        </View>
      ))}
    </View>
  );
}
