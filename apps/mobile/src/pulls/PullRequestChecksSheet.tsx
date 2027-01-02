import { useMemo, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { PULL_REQUEST_CHECK } from "./pullRequestPresentation";
import { typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { forgeLink, reviewRunsUrl } from "../ui/forgeLink";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { STATUS_GLYPH_ICONS, forgeStatusInk, forgeWordInk } from "../ui/statusPresentation";
import { t } from "../language/translate";

type CheckItem = CodeProjectPullRequestDetailObserved["checks"][number];

export function openExternalCheckUrl(url: string, name: string) {
  const parsed = forgeLink(url);
  if (!parsed) return;
  Alert.alert(
    t("Open check details?"),
    t`Open "${formatScreenshotSafeLabel(name)}" on ${parsed.host} in your browser?`,
    [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Open"),
        onPress: () =>
          void Linking.openURL(parsed.toString()).catch(() =>
            Alert.alert(t("Couldn’t open the link.")),
          ),
      },
    ],
  );
}

export interface PullRequestChecksSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly checks: ReadonlyArray<CheckItem>;
  readonly truncated?: boolean;
  readonly failuresOnly?: boolean;
  readonly reviewUrl?: string | undefined;
  readonly total?: number | undefined;
  readonly onShowAll?: (() => void) | undefined;
}

/** The checks section may be many screens below the title, or on another tab. */
export function FailedChecksButton(props: {
  readonly checks: ReadonlyArray<CheckItem>;
  readonly truncated?: boolean;
  readonly reviewUrl?: string | undefined;
  readonly total?: number | undefined;
}) {
  const [visible, setVisible] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const { colors } = useTheme();
  const failures = props.checks.filter((check) => check.state === "failure");
  if (failures.length === 0) return null;
  const label =
    props.total !== undefined && props.total >= failures.length
      ? t`${failures.length} failed of ${props.total}`
      : failures.length === 1
        ? t("1 failed check")
        : t`${failures.length} failed checks`;
  return (
    <>
      <Pressable
        accessibilityLabel={t`Show ${label}`}
        accessibilityRole="button"
        onPress={() => {
          setShowAll(false);
          setVisible(true);
        }}
        style={styles.jump}
        testID="mobile-pr-failed-checks"
      >
        <Icon color={colors.forgeClosed} name="close-circle-outline" size={17} />
        <Text style={[styles.jumpLabel, { color: colors.forgeClosed }]}>{label}</Text>
        <Icon color={colors.textTertiary} name="chevron-forward" size={15} />
      </Pressable>
      <PullRequestChecksSheet
        checks={showAll ? props.checks : failures}
        failuresOnly={!showAll}
        reviewUrl={props.reviewUrl}
        total={props.total}
        onShowAll={
          !showAll && props.checks.length > failures.length ? () => setShowAll(true) : undefined
        }
        onClose={() => setVisible(false)}
        truncated={props.truncated === true}
        visible={visible}
      />
    </>
  );
}

/**
 * Full CI checks list for a pull request, sorted failing-first, with tap-to-open
 * confirmation for every check carrying a `detailsUrl`.
 */
export function PullRequestChecksSheet(props: PullRequestChecksSheetProps) {
  const { colors } = useTheme("sheet");
  const sorted = useMemo(
    () =>
      [...props.checks].sort(
        (a, b) => PULL_REQUEST_CHECK[a.state].order - PULL_REQUEST_CHECK[b.state].order,
      ),
    [props.checks],
  );
  const title = props.failuresOnly ? t("Failed checks") : t("Checks");
  const runsUrl = reviewRunsUrl(props.reviewUrl);
  const fallback = runsUrl
    ? t("No details link. Find this job in all runs.")
    : t("No details link. Search the forge for this job name.");
  return (
    <BottomSheet
      onClose={props.onClose}
      testID="mobile-pr-checks-sheet"
      title={
        props.failuresOnly && props.total !== undefined && props.total >= sorted.length
          ? t`${sorted.length} failed of ${props.total}`
          : props.truncated
            ? title
            : `${title} (${String(sorted.length)})`
      }
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <View>
          <ListSection>
            {sorted.length === 0 ? (
              <ListNote
                last
                text={t("No checks reported for this pull request.")}
                tone={colors.textSecondary}
              />
            ) : (
              sorted.map((check, index) => {
                const detailsUrl = check.detailsUrl
                  ? forgeLink(check.detailsUrl)?.toString()
                  : undefined;
                const presentation = PULL_REQUEST_CHECK[check.state];
                return (
                  <ListRow
                    accessory={detailsUrl === undefined ? "none" : "chevron"}
                    detail={
                      detailsUrl !== undefined
                        ? t("Open check details")
                        : check.state === "failure"
                          ? fallback
                          : undefined
                    }
                    icon={STATUS_GLYPH_ICONS[presentation.glyph]}
                    iconColor={forgeStatusInk(presentation.tone, colors)}
                    key={`${check.name}:${String(index)}`}
                    label={formatScreenshotSafeLabel(check.name)}
                    last={index === sorted.length - 1 && props.truncated !== true}
                    onPress={
                      detailsUrl === undefined
                        ? undefined
                        : () => openExternalCheckUrl(detailsUrl, check.name)
                    }
                    testID={`mobile-pr-check-row-${String(index)}`}
                    value={presentation.label}
                    valueTone={forgeWordInk(presentation.tone, colors)}
                  />
                );
              })
            )}
            {props.truncated === true ? (
              <ListNote
                last
                text={t("More checks exist on the forge.")}
                tone={colors.textSecondary}
              />
            ) : null}
          </ListSection>
          {props.onShowAll || runsUrl ? (
            <ListSection>
              {props.onShowAll ? (
                <ListRow
                  icon="list-outline"
                  label={t("Show all reported checks")}
                  onPress={props.onShowAll}
                  last={!runsUrl}
                  testID="mobile-pr-checks-show-all"
                />
              ) : null}
              {runsUrl ? (
                <ListRow
                  icon="open-outline"
                  label={t("Open all runs on the forge")}
                  onPress={() => openExternalCheckUrl(runsUrl, t("All runs"))}
                  last
                  testID="mobile-pr-checks-open-runs"
                />
              ) : null}
            </ListSection>
          ) : null}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  jump: {
    flexDirection: "row",
    alignItems: "center",
    gap: mobileSpacing.xs,
    minHeight: 44,
    alignSelf: "flex-start",
  },
  jumpLabel: { flexShrink: 1, fontSize: typography.detail.fontSize, fontWeight: "600" },
  body: {
    paddingBottom: mobileSpacing.lg,
  },
});
