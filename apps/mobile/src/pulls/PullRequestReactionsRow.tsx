import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import type {
  CodePullRequestReactionContent,
  CodePullRequestReactionGroup,
} from "@octant/contracts";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { t } from "../language/translate";

export const PULL_REQUEST_REACTIONS: ReadonlyArray<{
  readonly content: CodePullRequestReactionContent;
  readonly emoji: string;
  readonly label: string;
}> = [
  { content: "THUMBS_UP", emoji: "👍", label: t("Thumbs up") },
  { content: "THUMBS_DOWN", emoji: "👎", label: t("Thumbs down") },
  { content: "LAUGH", emoji: "😄", label: t("Laugh") },
  { content: "HOORAY", emoji: "🎉", label: t("Hooray") },
  { content: "CONFUSED", emoji: "😕", label: t("Confused") },
  { content: "HEART", emoji: "❤️", label: t("Heart") },
  { content: "ROCKET", emoji: "🚀", label: t("Rocket") },
  { content: "EYES", emoji: "👀", label: t("Eyes") },
];

const REACTION_BY_CONTENT = new Map(
  PULL_REQUEST_REACTIONS.map((entry) => [entry.content, entry] as const),
);

/**
 * Reaction pills and an inline add/toggle picker for a pull request body,
 * review, or comment. Disabled cleanly when the host is stale or an action is
 * already running.
 */
export function PullRequestReactionsRow(props: {
  readonly subjectId?: string | undefined;
  readonly reactions?: ReadonlyArray<CodePullRequestReactionGroup> | undefined;
  readonly disabled: boolean;
  readonly onToggle: (
    subjectId: string,
    content: CodePullRequestReactionContent,
    remove: boolean,
  ) => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);
  const reactions = props.reactions ?? [];
  const canAct = !props.disabled && props.subjectId !== undefined;
  const reactedContents = useMemo(
    () =>
      new Set(reactions.filter((group) => group.viewerHasReacted).map((group) => group.content)),
    [reactions],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrap: { gap: space.xs, marginTop: 4 },
        row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
        pill: {
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.control,
        },
        pillMine: {
          borderColor: colors.accent,
          backgroundColor: withAlpha(colors.accent, 0.14),
        },
        pillText: {
          color: colors.textPrimary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
        },
        pillTextMine: { color: colors.accent, fontWeight: "600" },
        picker: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 6,
          padding: space.xs,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.surfaceElevatedSolid,
        },
      }),
    [colors],
  );

  if (reactions.length === 0 && !canAct) return null;

  return (
    <View style={styles.wrap} testID={props.testID}>
      <View style={styles.row}>
        {reactions.map((group) => {
          const meta = REACTION_BY_CONTENT.get(group.content);
          const emoji = meta?.emoji ?? group.content;
          const label = meta?.label ?? group.content;
          return (
            <Pressable
              accessibilityLabel={`${label}: ${group.count}${group.viewerHasReacted ? ", reacted" : ""}`}
              accessibilityRole="button"
              disabled={!canAct}
              key={group.content}
              onPress={() => {
                if (props.subjectId !== undefined) {
                  props.onToggle(props.subjectId, group.content, group.viewerHasReacted);
                }
              }}
              style={[styles.pill, group.viewerHasReacted ? styles.pillMine : null]}
              testID={`${props.testID}-${group.content}`}
            >
              <Text style={[styles.pillText, group.viewerHasReacted ? styles.pillTextMine : null]}>
                {`${emoji} ${group.count}`}
              </Text>
            </Pressable>
          );
        })}
        {canAct ? (
          <Pressable
            accessibilityLabel={MOBILE_COPY.pullRequestReactionsAdd}
            accessibilityRole="button"
            onPress={() => setPickerOpen((open) => !open)}
            style={styles.pill}
            testID={`${props.testID}-add`}
          >
            <Text style={styles.pillText}>+</Text>
          </Pressable>
        ) : null}
      </View>
      {pickerOpen && canAct && props.subjectId !== undefined ? (
        <View style={styles.picker} testID={`${props.testID}-picker`}>
          {PULL_REQUEST_REACTIONS.map((option) => {
            const mine = reactedContents.has(option.content);
            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="button"
                key={option.content}
                onPress={() => {
                  setPickerOpen(false);
                  if (props.subjectId !== undefined) {
                    props.onToggle(props.subjectId, option.content, mine);
                  }
                }}
                style={[styles.pill, mine ? styles.pillMine : null]}
                testID={`${props.testID}-pick-${option.content}`}
              >
                <Text style={styles.pillText}>{option.emoji}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
