import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { MOBILE_COPY } from "../copy";
import { LARGE_TEXT, radii, space, typography, useTheme } from "../../design-system";
import { ThreadRowSwipe, type SwipeAction } from "../inbox/ThreadRowSwipe";
import { compactAge } from "../inbox/threadRowState";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { PullRequestChecksDonut } from "./PullRequestChecksDonut";
import {
  pullRequestStateInk,
  STATUS_GLYPH_ICONS,
  statusChipInk,
  statusInk,
} from "../ui/statusPresentation";
import { useTextScale } from "../ui/textSizes";
import {
  pullRequestBadges,
  pullRequestChecks,
  pullRequestRepository,
  pullRequestNumber,
  pullRequestReview,
  pullRequestRowAttention,
  pullRequestStateChip,
  pullRequestStateMark,
  type MobilePullRequest,
} from "./pullRequestPresentation";
import { t } from "../language/translate";

/**
 * One pull request in the list using the desktop's row anatomy at phone scale:
 * a 16px state glyph, a two-line title with one quiet trailing attention chip
 * (or a passing check), a single meta line with author, age, host and tabular
 * number at the trailing edge, plus native swipe actions when live. At the
 * largest text sizes the title takes the width and its chips go under it, as
 * they do in a thread row.
 */
export function PullRequestRow(props: {
  readonly pullRequest: MobilePullRequest;
  readonly hostLabel: string | undefined;
  readonly hideRepository?: boolean;
  readonly last: boolean;
  readonly selected?: boolean | undefined;
  readonly inset?: boolean | undefined;
  readonly onOpen: (pullRequest: MobilePullRequest) => void;
  readonly onSwipeReview?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeChanges?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeThread?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeRefresh?: ((pullRequest: MobilePullRequest) => void) | undefined;
}) {
  const { row, stale, stack } = props.pullRequest;
  const selected = props.selected === true;
  const inset = props.inset === true;
  const { colors: themeColors } = useTheme();
  // A selected row draws its meta in the secondary ink, as a thread row does:
  // the meta ink read 4.32:1 on the light selection.
  const colors = useMemo(
    () => (selected ? { ...themeColors, textTertiary: themeColors.textSecondary } : themeColors),
    [selected, themeColors],
  );
  const state = pullRequestStateChip(row);
  const attention = pullRequestRowAttention(row);
  const checks = pullRequestChecks(row);
  const review = pullRequestReview(row);
  const badges = pullRequestBadges(row);
  const checksIcon = STATUS_GLYPH_ICONS[checks.glyph];
  const mark = pullRequestStateMark(row);
  const markIcon = STATUS_GLYPH_ICONS[mark.glyph];
  const readyCheck =
    row.state === "open" &&
    !row.draft &&
    attention === undefined &&
    row.checks === "passing" &&
    row.mergeability === "mergeable";
  const fontScale = useTextScale();
  const large = fontScale >= LARGE_TEXT;
  const markSize = Math.round(16 * Math.min(Math.max(fontScale, 1), 2));
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: 56,
          flexDirection: "row",
          paddingLeft: inset ? 10 : space.md,
          ...(inset
            ? {
                marginHorizontal: space.sm,
                borderRadius: radii.sm,
              }
            : null),
        },
        selected: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        glyph: { width: 20, marginTop: 10, marginRight: 10, alignItems: "center" },
        body: { flex: 1, paddingVertical: 8, paddingRight: inset ? 10 : space.md, gap: 3 },
        line: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
        title: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        trailing: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 1 },
        under: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
        chip: {
          paddingHorizontal: 7,
          paddingVertical: 1,
          borderRadius: radii.pill,
          overflow: "hidden",
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
          // A chip is the neutral fill; only its word takes a positive or
          // negative ink, and never amber (DESIGN.md, OctantStatusChip).
          backgroundColor: colors.control,
        },
        metaRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
        place: { flex: 1, color: colors.textTertiary, fontSize: typography.meta.fontSize },
        number: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
        },
        facts: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 10 },
        fact: { flexDirection: "row", alignItems: "center", gap: 3 },
        factText: { fontSize: typography.detail.fontSize, fontVariant: ["tabular-nums"] },
        // Queued, auto-merge and babysat are states, so not the accent.
        badge: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        stackText: {
          color: colors.textTertiary,
          fontSize: typography.detail.fontSize,
          fontVariant: ["tabular-nums"],
        },
        separator: {
          position: "absolute",
          left: inset ? 10 + 30 : space.md + 30,
          right: inset ? 10 : 0,
          bottom: 0,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
      }),
    [colors, inset],
  );
  const title = formatScreenshotSafeLabel(row.title);
  const repository = pullRequestRepository(row);
  const age = compactAge(row.updatedAt, new Date());
  const open = row.state === "open";
  const stackLabel = stack === undefined ? undefined : t`${stack.position} of ${stack.size}`;
  const stackSpoken =
    stack === undefined
      ? undefined
      : stack.parent === undefined
        ? t`Layer ${stack.position} of ${stack.size} of a stack`
        : t`Layer ${stack.position} of ${stack.size} of a stack, on ${pullRequestNumber({ forge: row.forge, number: stack.parent })}`;

  const leadingSwipe: SwipeAction[] = [];
  const trailingSwipe: SwipeAction[] = [];
  if (stale !== true) {
    if (props.onSwipeReview !== undefined) {
      leadingSwipe.push({
        id: "review",
        label: MOBILE_COPY.pullRequestSwipeReview,
        icon: "chatbubble-outline",
        fill: colors.send,
        ink: colors.sendLabel,
        onPress: () => props.onSwipeReview?.(props.pullRequest),
      });
    }
    if (props.onSwipeThread !== undefined) {
      leadingSwipe.push({
        id: "thread",
        label: MOBILE_COPY.pullRequestSwipeThread,
        icon: "code-slash-outline",
        fill: colors.success,
        onPress: () => props.onSwipeThread?.(props.pullRequest),
      });
    }
    if (props.onSwipeChanges !== undefined) {
      trailingSwipe.push({
        id: "changes",
        label: MOBILE_COPY.pullRequestSwipeChanges,
        icon: "document-text-outline",
        fill: colors.merged,
        onPress: () => props.onSwipeChanges?.(props.pullRequest),
      });
    }
    if (props.onSwipeRefresh !== undefined) {
      trailingSwipe.push({
        id: "refresh",
        label: MOBILE_COPY.pullRequestSwipeRefresh,
        icon: "refresh-outline",
        fill: colors.paletteTeal,
        onPress: () => props.onSwipeRefresh?.(props.pullRequest),
      });
    }
  }

  const forgeHost =
    props.pullRequest.forgeHost !== undefined &&
    props.pullRequest.forgeHost.toLowerCase() !== "github.com"
      ? props.pullRequest.forgeHost
      : undefined;
  const metaParts = [
    props.hideRepository === true ? undefined : repository,
    forgeHost,
    formatScreenshotSafeLabel(row.author),
    age.length > 0 ? age : undefined,
    props.hostLabel,
  ].filter((part): part is string => part !== undefined && part.length > 0);

  // How the pull request stands: beside the title, or under it in large text.
  const hasStanding = stale === true || attention !== undefined || readyCheck;
  const standing = (
    <>
      {stale === true ? (
        <Text
          style={[styles.chip, { color: colors.textSecondary }]}
          testID={`mobile-pr-stale-${row.number}`}
        >
          {MOBILE_COPY.pullRequestStaleBadge}
        </Text>
      ) : null}
      {attention !== undefined ? (
        <Text
          style={[
            styles.chip,
            {
              color:
                "state" in attention
                  ? pullRequestStateInk(attention.state, colors)
                  : statusChipInk(attention.tone, colors),
            },
          ]}
        >
          {attention.label}
        </Text>
      ) : readyCheck ? (
        <Icon color={colors.success} name="checkmark-circle-outline" size={markSize} />
      ) : null}
    </>
  );
  const rowContent = (
    <Pressable
      accessibilityLabel={[
        title,
        state.label,
        `${repository} ${row.forge === "gitlab" ? t("merge request ") : ""}${pullRequestNumber(row)}`,
        open ? checks.label : "",
        open ? review.label : "",
        ...badges,
        stackSpoken ?? "",
        stale === true ? MOBILE_COPY.pullRequestStaleBadge : "",
        props.hostLabel ?? "",
      ]
        .filter((part) => part.length > 0)
        .join(", ")}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => props.onOpen(props.pullRequest)}
      style={({ pressed }) => [
        styles.row,
        selected ? styles.selected : null,
        pressed ? styles.pressed : null,
      ]}
      testID={`mobile-${row.forge === "gitlab" ? "mr" : "pr"}-row-${row.number}`}
    >
      <View style={styles.glyph}>
        <Icon color={pullRequestStateInk(mark.state, colors)} name={markIcon} size={16} />
      </View>
      <View style={styles.body}>
        <View style={styles.line}>
          <Text numberOfLines={large ? 4 : 2} style={styles.title}>
            {title}
          </Text>
          {large ? null : <View style={styles.trailing}>{standing}</View>}
        </View>
        {large && hasStanding ? <View style={styles.under}>{standing}</View> : null}
        <View style={styles.metaRow}>
          <Text numberOfLines={1} style={styles.place}>
            {metaParts.join(" · ")}
          </Text>
          <Text style={styles.number}>{pullRequestNumber(row)}</Text>
        </View>
        {open &&
        (row.checkCounts !== undefined || badges.length > 0 || stackLabel !== undefined) ? (
          <View style={styles.facts}>
            {row.checkCounts !== undefined ? (
              <View style={styles.fact}>
                <PullRequestChecksDonut
                  failed={
                    row.checks === "failing" ? Math.max(1, row.failingChecks?.length ?? 1) : 0
                  }
                  passed={row.checkCounts.passed}
                  pending={
                    row.checks === "pending"
                      ? Math.max(1, row.checkCounts.total - row.checkCounts.passed)
                      : 0
                  }
                  total={row.checkCounts.total}
                />
                <Icon color={statusInk(checks.tone, colors)} name={checksIcon} size={13} />
                <Text style={[styles.factText, { color: statusInk(checks.tone, colors) }]}>
                  {checks.label}
                </Text>
              </View>
            ) : null}
            {stackLabel !== undefined ? <Text style={styles.stackText}>{stackLabel}</Text> : null}
            {badges.map((badge) => (
              <Text key={badge} style={styles.badge}>
                {badge}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
      {inset || props.last || selected ? null : (
        <View pointerEvents="none" style={styles.separator} />
      )}
    </Pressable>
  );

  return (
    <ThreadRowSwipe
      leading={leadingSwipe}
      surfaceColor={inset ? colors.sidebar : undefined}
      trailing={trailingSwipe}
    >
      {rowContent}
    </ThreadRowSwipe>
  );
}
