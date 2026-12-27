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
 * One pull request in the list: a 16px state glyph, a title with the row's
 * whole width, a meta line with author, age, host and tabular number at the
 * trailing edge, and one line that says how it stands, plus native swipe
 * actions when live. Chips beside the title took up to half of it in the
 * 300-point sidebar ("Fix the dark theme's c…") and said again what the line
 * under it says, so the standing is words in that line, each said once.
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
  // Grouped by status, the heading over the row says this already.
  const ready =
    props.hideRepository === true &&
    row.state === "open" &&
    !row.draft &&
    attention === undefined &&
    row.checks === "passing" &&
    row.mergeability === "mergeable";
  const fontScale = useTextScale();
  const large = fontScale >= LARGE_TEXT;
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
        title: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        metaRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
        place: { flex: 1, color: colors.textTertiary, fontSize: typography.meta.fontSize },
        stale: { color: colors.textSecondary, fontWeight: "500" },
        number: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
        },
        facts: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 10 },
        fact: { flexDirection: "row", alignItems: "center", gap: 3 },
        factText: { fontSize: typography.detail.fontSize, fontVariant: ["tabular-nums"] },
        // How it stands, queued, auto-merge and babysat are states, so not the accent.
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

  // Its checks say themselves how many failed or still run.
  const counted = open && row.checkCounts !== undefined;
  const standing =
    attention === undefined
      ? ready
        ? { label: MOBILE_COPY.pullRequestsReady, ink: colors.success }
        : undefined
      : counted && "tone" in attention && attention.ofChecks === true
        ? undefined
        : {
            label: attention.label,
            ink:
              "state" in attention
                ? pullRequestStateInk(attention.state, colors)
                : statusChipInk(attention.tone, colors),
          };
  // What stops it comes first; what it only waits on follows its checks.
  const stops = attention !== undefined && "tone" in attention && attention.tone === "negative";
  const standingWords =
    standing === undefined ? null : (
      <Text style={[styles.badge, { color: standing.ink }]}>{standing.label}</Text>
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
        <Text numberOfLines={large ? 4 : 2} style={styles.title}>
          {title}
        </Text>
        <View style={styles.metaRow}>
          <Text numberOfLines={1} style={styles.place}>
            {stale === true ? (
              <Text style={styles.stale} testID={`mobile-pr-stale-${row.number}`}>
                {MOBILE_COPY.pullRequestStaleBadge}
                {" · "}
              </Text>
            ) : null}
            {metaParts.join(" · ")}
          </Text>
          <Text style={styles.number}>{pullRequestNumber(row)}</Text>
        </View>
        {standing !== undefined ||
        (open && (counted || badges.length > 0 || stackLabel !== undefined)) ? (
          <View style={styles.facts}>
            {stops ? standingWords : null}
            {counted && row.checkCounts !== undefined ? (
              <View style={styles.fact}>
                {/* The mark and the words say what the meter draws, and in the
                    sidebar its room is what breaks this line in two. */}
                {inset ? null : (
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
                )}
                <Icon color={statusInk(checks.tone, colors)} name={checksIcon} size={13} />
                <Text style={[styles.factText, { color: statusInk(checks.tone, colors) }]}>
                  {checks.label}
                </Text>
              </View>
            ) : null}
            {stops ? null : standingWords}
            {!open || stackLabel === undefined ? null : (
              <Text style={styles.stackText}>{stackLabel}</Text>
            )}
            {!open
              ? null
              : badges.map((badge) => (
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
