import { useMemo } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import type {
  PullRequestGuideAnchor,
  PullRequestGuideView,
} from "@octant/contracts/pull-request-guide";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { ListNote, ListSection } from "../ui/NativeChrome";
import { STATUS_GLYPH_ICONS, statusInk } from "../ui/statusPresentation";
import { t, tShared } from "../language/translate";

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
        // A decision waits on the person, so its glyph is amber; the word
        // beside it is not a chip, since no chip carries amber.
        decision: { flexDirection: "row", alignItems: "center", gap: 4 },
        decisionWord: {
          color: colors.textSecondary,
          fontSize: typography.meta.fontSize,
          fontWeight: "600",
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
        <ListNote
          last
          testID="mobile-pr-guide-error"
          text={tShared(props.error)}
          tone={colors.danger}
        />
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
              icon="warning-outline"
              testID="mobile-pr-guide-stale"
              text={MOBILE_COPY.pullRequestGuideStale}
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
                    <View style={styles.decision}>
                      <Icon
                        color={statusInk(ASK_PRESENTATION["user-input"].tone, colors)}
                        name={STATUS_GLYPH_ICONS[ASK_PRESENTATION["user-input"].glyph]}
                        size={14}
                      />
                      <Text
                        style={styles.decisionWord}
                        testID={`mobile-pr-guide-stop-decision-${index}`}
                      >
                        {MOBILE_COPY.pullRequestGuideNeedsDecision}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {stop.why.trim().length > 0 ? (
                  <Text style={styles.stopWhy}>{formatScreenshotSafeLabel(stop.why)}</Text>
                ) : null}
                {stop.anchors.length > 0 ? (
                  <View style={styles.anchors}>
                    {stop.anchors.map((anchor, anchorIndex) => (
                      <Pressable
                        accessibilityLabel={t`Open ${anchorLabel(anchor)}`}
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
