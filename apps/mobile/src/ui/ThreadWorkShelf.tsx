import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import type { ThreadFollowUp, ThreadWorkItem } from "@octant/contracts";
import { Icon } from "./Icon";
import { ToolButton } from "./ToolButton";
import { radii, space, typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { pressFeedback, transcriptTarget } from "./transcriptLayout";
import { MOBILE_COPY } from "../copy";

function isHistoryItem(item: ThreadWorkItem): boolean {
  return item.status === "completed" || item.status === "cancelled";
}

function ordered(items: ReadonlyArray<ThreadWorkItem>): ThreadWorkItem[] {
  return [...items].sort((a, b) => a.position - b.position);
}

/**
 * What a Chat still has to do, under its newest reply: the open work items,
 * folded to their counts, and a follow-up it asked for. The actions are left
 * out where the phone may not change the thread.
 */
export function ThreadWorkShelf(props: {
  readonly items: ReadonlyArray<ThreadWorkItem>;
  readonly followUp?: ThreadFollowUp | undefined;
  readonly onCompleteItem?: ((item: ThreadWorkItem) => void) | undefined;
  readonly onCancelItem?: ((item: ThreadWorkItem) => void) | undefined;
  readonly onCompleteFollowUp?: ((followUp: ThreadFollowUp) => void) | undefined;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { onCompleteItem, onCancelItem, onCompleteFollowUp } = props;
  const currentItems = ordered(props.items.filter((item) => !isHistoryItem(item)));
  const blockedCount = currentItems.filter((item) => item.status === "blocked").length;
  const openFollowUp = props.followUp?.state === "open" ? props.followUp : undefined;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        shelf: {
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          overflow: "hidden",
        },
        summary: {
          minHeight: transcriptTarget,
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          paddingHorizontal: 12,
        },
        summaryText: {
          flex: 1,
          color: colors.textSecondary,
          fontSize: typography.caption.fontSize,
          fontWeight: "600",
        },
        row: { paddingHorizontal: 12, paddingVertical: space.sm },
        nextRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
        title: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
          lineHeight: 20,
        },
        meta: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          lineHeight: 16,
        },
        actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
      }),
    [colors],
  );

  if (currentItems.length === 0 && openFollowUp === undefined) return null;

  const summary = [
    MOBILE_COPY.workListLabel,
    MOBILE_COPY.workRemaining(currentItems.length),
    ...(blockedCount === 0 ? [] : [MOBILE_COPY.workBlocked(blockedCount)]),
  ].join(" · ");
  return (
    <View style={styles.shelf} testID="mobile-thread-work-shelf">
      {openFollowUp === undefined ? null : (
        <View style={styles.row} testID="mobile-thread-follow-up">
          <Text style={styles.title}>
            {MOBILE_COPY.followUpRequired}: {formatScreenshotSafeLabel(openFollowUp.reason)}
          </Text>
          {onCompleteFollowUp === undefined ? null : (
            <ToolButton
              label={MOBILE_COPY.followUpComplete}
              onPress={() => onCompleteFollowUp(openFollowUp)}
              testID="mobile-thread-follow-up-complete"
            />
          )}
        </View>
      )}
      {currentItems.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          testID="mobile-thread-work-toggle"
          {...pressFeedback(colors.textPrimary, [
            styles.summary,
            openFollowUp === undefined ? null : styles.nextRow,
          ])}
        >
          <Text style={styles.summaryText}>{summary}</Text>
          {/* A chevron, like every other row that opens: a plus read as "add an item". */}
          <Icon
            color={colors.textTertiary}
            name={expanded ? "chevron-down" : "chevron-forward"}
            size={14}
          />
        </Pressable>
      )}
      {expanded
        ? currentItems.map((item) => {
            const title = formatScreenshotSafeLabel(item.title);
            const status = MOBILE_COPY.workStatus[item.status];
            return (
              <View key={String(item.id)} style={[styles.row, styles.nextRow]}>
                <Text style={styles.title}>{title}</Text>
                <Text style={styles.meta}>
                  {item.detail === undefined
                    ? status
                    : `${status} · ${formatScreenshotSafeLabel(item.detail)}`}
                </Text>
                {onCompleteItem === undefined && onCancelItem === undefined ? null : (
                  <View style={styles.actions}>
                    {onCompleteItem === undefined ? null : (
                      <ToolButton
                        accessibilityLabel={`${MOBILE_COPY.workComplete} ${title}`}
                        label={MOBILE_COPY.workComplete}
                        onPress={() => onCompleteItem(item)}
                        testID={`mobile-work-complete-${item.id}`}
                      />
                    )}
                    {onCancelItem === undefined ? null : (
                      <ToolButton
                        accessibilityLabel={`${MOBILE_COPY.workCancel} ${title}`}
                        label={MOBILE_COPY.workCancel}
                        onPress={() => onCancelItem(item)}
                        testID={`mobile-work-cancel-${item.id}`}
                      />
                    )}
                  </View>
                )}
              </View>
            );
          })
        : null}
    </View>
  );
}
