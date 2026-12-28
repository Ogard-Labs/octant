import { AskStackContext } from "../surfaces/AskSlot";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { space, typography, useTheme } from "../../design-system";
import { BAR_TEXT_SCALE } from "../navigation/stageBar";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { Text } from "../ui/Text";
import { t } from "../language/translate";

const NEXT_THREAD_HEIGHT = 44;
/** The same way on among a phone bar's own actions. */
export const NEXT_THREAD_ACTION = "mobile-thread-next-open";

/**
 * Whether the thread's ask was just answered: its computer reported a wait a
 * moment ago and now reports none. Read from the row, so it stands apart from
 * the cards above the composer, which this never touches.
 */
export function useJustAnswered(row: MobileInboxRow | undefined): boolean {
  const key = row === undefined ? "" : `${row.hostId}:${row.mode}:${row.threadId}`;
  const waited = useRef<{ readonly key: string; readonly waiting: boolean }>({
    key,
    waiting: false,
  });
  const [answered, setAnswered] = useState(false);
  const waiting = row?.waitingAsk !== undefined;
  useEffect(() => {
    if (waited.current.key !== key) {
      waited.current = { key, waiting };
      setAnswered(false);
      return;
    }
    if (waited.current.waiting && !waiting) setAnswered(true);
    waited.current = { key, waiting };
  }, [key, waiting]);
  return answered;
}

/**
 * The next thread that needs the person, as one word at the end of the stage's
 * title row. It took a line of its own over every thread, whether or not the
 * person had just answered; only then does it name where it leads.
 */
export function NextThreadButton(props: {
  readonly next: MobileInboxRow;
  readonly answered: boolean;
  readonly onOpen: () => void;
}) {
  const { colors } = useTheme();
  const title = formatScreenshotSafeLabel(props.next.title);
  return (
    <LiquidGlassSurface interactive radius={BUTTON_HEIGHT / 2}>
      <Pressable
        accessibilityLabel={
          props.answered ? t`Answered. Next: ${title}` : t`Open next request · ${title}`
        }
        accessibilityRole="button"
        onPress={props.onOpen}
        style={({ pressed }) => [styles.button, pressed ? styles.pressed : null]}
        testID="mobile-thread-next"
      >
        <Text
          maxFontSizeMultiplier={BAR_TEXT_SCALE}
          numberOfLines={1}
          style={[styles.word, { color: colors.textPrimary }]}
        >
          {props.answered ? t`Next: ${title}` : t("Next request")}
        </Text>
        <Icon color={colors.accent} name="arrow-forward" size={15} />
      </Pressable>
    </LiquidGlassSurface>
  );
}

// As tall as the round button at the row's other end, and as a finger needs.
const BUTTON_HEIGHT = Platform.OS === "android" ? 48 : 44;

const styles = StyleSheet.create({
  button: {
    minHeight: BUTTON_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
  },
  pressed: { opacity: 0.6 },
  word: { maxWidth: 220, fontSize: typography.detail.fontSize, fontWeight: "500" },
});

/**
 * The same way on under a phone's bar, for the moment after an answer. At any
 * other time it is in the bar's own buttons, or its menu where they have no
 * room beside the title.
 */
export function NextThreadBar(props: {
  readonly next: MobileInboxRow;
  readonly onOpen: () => void;
}) {
  const { colors } = useTheme();
  const barStyles = useMemo(
    () =>
      StyleSheet.create({
        bar: {
          minHeight: NEXT_THREAD_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: space.md,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        pressed: { backgroundColor: colors.controlHover },
        text: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
      }),
    [colors],
  );
  const title = formatScreenshotSafeLabel(props.next.title);
  const label = t`Answered. Next: ${title}`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={props.onOpen}
      style={({ pressed }) => [barStyles.bar, pressed ? barStyles.pressed : null]}
      testID="mobile-thread-next"
    >
      <Text numberOfLines={1} style={barStyles.text}>
        {label}
      </Text>
      <Icon color={colors.accent} name="arrow-forward" size={16} />
    </Pressable>
  );
}

export interface DecisionReviewControl {
  readonly label: string;
  readonly action: string;
  readonly waiting?: boolean;
  readonly requestId?: string | undefined;
  readonly reviewId?: string | undefined;
  readonly onPress: () => void;
}

/** A review can arrive before its request, or on a phone that cannot answer it. */
export function DecisionReviewHint(props: {
  readonly demo: boolean;
  readonly readOnly: boolean;
  readonly offline: boolean;
  readonly changesRequested: boolean;
  readonly openPull?: (() => void) | undefined;
}) {
  const stack = useContext(AskStackContext);
  const { colors } = useTheme();
  if (stack?.shown !== undefined) return null;
  const hint = props.demo
    ? t("This sample decision is read-only. Open a paired thread to answer a request.")
    : props.offline
      ? t("Reconnect to the computer to review this request.")
      : props.readOnly
        ? t("This connection is read-only. Respond on the computer.")
        : props.changesRequested
          ? t("Changes requested. Review the pull request.")
          : t("No request is visible yet. Check this thread on the computer if it stays empty.");
  return (
    <Text
      testID="mobile-decision-hint"
      accessibilityLiveRegion="polite"
      accessibilityRole={props.openPull ? "button" : undefined}
      onPress={props.openPull}
      style={{
        color: props.openPull ? colors.accent : colors.textSecondary,
        fontSize: typography.detail.fontSize,
        paddingHorizontal: space.md,
        paddingVertical: space.md,
      }}
    >
      {hint}
    </Text>
  );
}

export function DecisionReviewBar({ label, action, onPress }: DecisionReviewControl) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID="mobile-decision-next"
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${action}`}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: NEXT_THREAD_HEIGHT,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: space.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        pressed ? { backgroundColor: colors.controlHover } : null,
      ]}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={{ fontSize: typography.detail.fontSize, color: colors.textSecondary }}
      >
        {label}
      </Text>
      <Text style={{ fontSize: typography.body.fontSize, fontWeight: "600", color: colors.accent }}>
        {action}
      </Text>
    </Pressable>
  );
}
