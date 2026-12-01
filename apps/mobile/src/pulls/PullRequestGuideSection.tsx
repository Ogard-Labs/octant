import { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import type {
  PullRequestGuideAnchor,
  PullRequestGuideView,
} from "@octant/contracts/pull-request-guide";
import { fonts, radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ListNote, ListSection } from "../ui/NativeChrome";

function anchorLabel(anchor: PullRequestGuideAnchor): string {
  return anchor.startLine === anchor.endLine
    ? `${String(anchor.path)}:${anchor.startLine}`
    : `${String(anchor.path)}:${anchor.startLine}–${anchor.endLine}`;
}

/**
 * Read-only Guided review tab for PullRequestDetailScreen. Reads the host's
 * stored review guide via `/api/code/pull-request-guides/query` and never
 * triggers billed Write/Rewrite model runs or Viewed-file mutations from a
 * paired phone.
 */
export function PullRequestGuideSection(props: {
  readonly loading: boolean;
  readonly error?: string | undefined;
  readonly view?: PullRequestGuideView | undefined;
  readonly onOpenFile: (path: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        stop: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        stopLast: { borderBottomWidth: 0 },
        stopHeader: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
        },
        stopIndex: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        },
        stopTitle: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
          flexShrink: 1,
        },
        decisionBadge: {
          paddingHorizontal: 8,
          paddingVertical: 2,
          borderRadius: radii.pill,
          backgroundColor: withAlpha(colors.warning, 0.16),
          color: colors.warning,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
          overflow: "hidden",
        },
        stopWhy: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 20,
        },
        anchors: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 },
        anchorChip: {
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
        },
        anchorText: {
          color: colors.accent,
          fontFamily: fonts.mono,
          fontSize: typography.meta.fontSize,
        },
      }),
    [colors],
  );

  const guide = props.view?.guide;
  const stops = guide?.stops ?? [];

  return (
    <ListSection testID="mobile-pr-guide" title={MOBILE_COPY.pullRequestTabGuide}>
      {props.loading && props.view === undefined ? (
        <View style={{ paddingVertical: space.md }}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : props.error !== undefined && props.view === undefined ? (
        <ListNote last testID="mobile-pr-guide-error" text={props.error} tone={colors.warning} />
      ) : props.view === undefined ? (
        <ListNote
          last
          testID="mobile-pr-guide-empty"
          text={MOBILE_COPY.pullRequestGuideEmpty}
          tone={colors.textSecondary}
        />
      ) : (
        <>
          {props.view.stale ? (
            <ListNote
              last={guide === undefined && !props.view.running}
              testID="mobile-pr-guide-stale"
              text={MOBILE_COPY.pullRequestGuideStale}
              tone={colors.warning}
            />
          ) : null}
          {props.view.running ? (
            <ListNote
              last={guide === undefined}
              testID="mobile-pr-guide-running"
              text={MOBILE_COPY.pullRequestGuideRunning}
              tone={colors.textSecondary}
            />
          ) : null}
          {guide === undefined ? (
            !props.view.running ? (
              <ListNote
                last
                testID="mobile-pr-guide-empty"
                text={MOBILE_COPY.pullRequestGuideEmpty}
                tone={colors.textSecondary}
              />
            ) : null
          ) : stops.length === 0 ? (
            <ListNote
              last
              testID="mobile-pr-guide-empty"
              text={MOBILE_COPY.pullRequestGuideEmpty}
              tone={colors.textSecondary}
            />
          ) : (
            stops.map((stop, index) => (
              <View
                key={stop.id}
                style={[styles.stop, index === stops.length - 1 ? styles.stopLast : null]}
                testID={`mobile-pr-guide-stop-${index}`}
              >
                <View style={styles.stopHeader}>
                  <Text style={styles.stopIndex}>{`${index + 1}.`}</Text>
                  <Text style={styles.stopTitle}>{formatScreenshotSafeLabel(stop.title)}</Text>
                  {stop.needsDecision ? (
                    <Text
                      style={styles.decisionBadge}
                      testID={`mobile-pr-guide-stop-decision-${index}`}
                    >
                      {MOBILE_COPY.pullRequestGuideNeedsDecision}
                    </Text>
                  ) : null}
                </View>
                {stop.why.trim().length > 0 ? (
                  <Text style={styles.stopWhy}>{formatScreenshotSafeLabel(stop.why)}</Text>
                ) : null}
                {stop.anchors.length > 0 ? (
                  <View style={styles.anchors}>
                    {stop.anchors.map((anchor, anchorIndex) => (
                      <Pressable
                        accessibilityLabel={`Open ${anchorLabel(anchor)}`}
                        accessibilityRole="button"
                        key={`${String(anchor.path)}:${anchor.startLine}:${anchorIndex}`}
                        onPress={() => props.onOpenFile(String(anchor.path))}
                        style={styles.anchorChip}
                        testID={`mobile-pr-guide-anchor-${index}-${anchorIndex}`}
                      >
                        <Text style={styles.anchorText}>{anchorLabel(anchor)}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            ))
          )}
        </>
      )}
    </ListSection>
  );
}
