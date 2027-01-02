import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../../design-system";
import { BAR_TEXT_SCALE } from "../../navigation/stageBar";
import { Text } from "../../ui/Text";
import type { MobileRowPullRequests } from "@octant/client-runtime";
import { markedText, type TextMark } from "../../ui/markedText";
import { pullRequestStateInk } from "../../ui/statusPresentation";
import { IconButton } from "../../ui/IconButton";
import type { MarkedRow } from "./readingPositions";
import { t } from "../../language/translate";

export const CATCH_UP_HEIGHT = Platform.OS === "android" ? 48 : 44;

/** A shortcut points to the first turn counted, never to a guessed tool result. */
export function ThreadCatchUp(props: {
  readonly changes: ReadonlyArray<MarkedRow>;
  readonly question: boolean;
  readonly failingPull: MobileRowPullRequests | undefined;
  /** Floating over the stage's list, which keeps one height clear for it. */
  readonly onStage?: boolean;
  readonly onJump: (key: string) => void;
  readonly onQuestion: () => void;
  readonly onChecks: () => void;
  readonly onDismiss: () => void;
}) {
  const { colors } = useTheme();
  const { changes, onJump } = props;
  const textScale = props.onStage ? BAR_TEXT_SCALE : undefined;
  const first = changes[0];
  const completed = changes.filter((row) => row.mark?.status === "completed");
  const failed = changes.filter((row) => row.mark?.status === "failed");
  const files = changes.filter((row) => (row.mark?.files ?? 0) > 0);
  const count = files[0]?.mark?.files;
  const filesLabel =
    files.length > 1
      ? t`${files.length} turns with file changes`
      : files[0]?.mark?.truncated
        ? t`${count ?? 0}+ files changed`
        : count === 1
          ? t`${count} file changed`
          : t`${count ?? 0} files changed`;
  const action = (
    id: string,
    title: string,
    onPress: () => void,
    color = colors.accent,
    marks?: ReadonlyArray<TextMark>,
  ) => (
    <Pressable
      accessibilityLabel={title}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        pressed && { backgroundColor: colors.controlPressed },
      ]}
      testID={`mobile-thread-${id}`}
    >
      <Text maxFontSizeMultiplier={textScale} style={[styles.label, { color }]}>
        {markedText(title, marks)}
      </Text>
    </Pressable>
  );
  const jump = (id: string, label: string, row: MarkedRow | undefined) =>
    row === undefined ? null : action(id, label, () => onJump(row.key));
  return (
    <View
      style={[styles.bar, { backgroundColor: colors.control, borderColor: colors.edge }]}
      testID="mobile-thread-catch-up"
    >
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.links}
      >
        <Text
          maxFontSizeMultiplier={textScale}
          style={[styles.heading, { color: colors.textSecondary }]}
        >
          {first ? t("Since last visit") : t("Needs attention")}
        </Text>
        {jump("first-unread", t("First unread"), first)}
        {props.question
          ? action("catch-up-question", t("Question waiting"), props.onQuestion)
          : null}
        {props.failingPull !== undefined
          ? action(
              "catch-up-checks",
              t`Checks failing · #${props.failingPull.number}`,
              props.onChecks,
              colors.forgeClosed,
              [
                {
                  text: `#${props.failingPull.number}`,
                  color: pullRequestStateInk(props.failingPull.state, colors),
                },
              ],
            )
          : null}
        {jump("catch-up-failed", t`${failed.length} failed`, failed[0])}
        {jump("catch-up-completed", t`${completed.length} completed`, completed[0])}
        {jump("catch-up-files", filesLabel, files[0])}
      </ScrollView>
      <IconButton
        name="close"
        accessibilityLabel={t("Dismiss catch-up")}
        variant="ghost"
        size={CATCH_UP_HEIGHT}
        iconSize={16}
        onPress={props.onDismiss}
        testID="mobile-thread-catch-up-dismiss"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  links: { alignItems: "center", paddingLeft: space.md },
  heading: { fontSize: typography.meta.fontSize, paddingRight: space.xs },
  action: {
    minHeight: CATCH_UP_HEIGHT,
    justifyContent: "center",
    paddingHorizontal: space.sm,
  },
  label: { fontSize: typography.detail.fontSize, fontWeight: "500" },
});
