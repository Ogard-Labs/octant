import { useMemo, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { CHECK_PRESENTATION } from "@octant/theme/status-presentation";
import { typography, useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { STATUS_GLYPH_ICONS, statusInk } from "../ui/statusPresentation";
import { t } from "../language/translate";

type CheckItem = CodeProjectPullRequestDetailObserved["checks"][number];

const CHECK_ORDER: Readonly<Record<CheckItem["state"], number>> = {
  failure: 0,
  pending: 1,
  unknown: 2,
  neutral: 3,
  success: 4,
};

const CHECK_STATE_KEY: Readonly<Record<CheckItem["state"], keyof typeof CHECK_PRESENTATION>> = {
  success: "passing",
  failure: "failing",
  pending: "pending",
  neutral: "unknown",
  unknown: "unknown",
};

const CHECK_WORD: Readonly<Record<CheckItem["state"], string>> = {
  success: t("Passing"),
  failure: t("Failing"),
  pending: t("Pending"),
  neutral: t("Neutral"),
  unknown: t("Unknown"),
};

export function openExternalCheckUrl(url: string, name: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return;
  Alert.alert(
    t("Open check details?"),
    t`Open "${formatScreenshotSafeLabel(name)}" on ${parsed.host} in your browser?`,
    [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Open"), onPress: () => void Linking.openURL(parsed.toString()) },
    ],
  );
}

export interface PullRequestChecksSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly checks: ReadonlyArray<CheckItem>;
  readonly truncated?: boolean;
  readonly failuresOnly?: boolean;
}

/** The checks section may be many screens below the title, or on another tab. */
export function FailedChecksButton(props: {
  readonly checks: ReadonlyArray<CheckItem>;
  readonly truncated?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { colors } = useTheme();
  const failures = props.checks.filter((check) => check.state === "failure");
  if (failures.length === 0) return null;
  const label = failures.length === 1 ? t("1 failed check") : t`${failures.length} failed checks`;
  return (
    <>
      <Pressable
        accessibilityLabel={t`Show ${label}`}
        accessibilityRole="button"
        onPress={() => setVisible(true)}
        style={styles.jump}
        testID="mobile-pr-failed-checks"
      >
        <Icon color={colors.danger} name="close-circle-outline" size={17} />
        <Text style={[styles.jumpLabel, { color: colors.danger }]}>{label}</Text>
        <Icon color={colors.textTertiary} name="chevron-forward" size={15} />
      </Pressable>
      <PullRequestChecksSheet
        checks={failures}
        failuresOnly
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
  const { colors } = useTheme();
  const sorted = useMemo(
    () => [...props.checks].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state]),
    [props.checks],
  );
  return (
    <BottomSheet
      onClose={props.onClose}
      testID="mobile-pr-checks-sheet"
      title={`${props.failuresOnly ? t("Failed checks") : t("Checks")} (${String(sorted.length)})`}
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
                const detailsUrl = check.detailsUrl;
                const presentation = CHECK_PRESENTATION[CHECK_STATE_KEY[check.state]];
                return (
                  <ListRow
                    accessory={detailsUrl === undefined ? "none" : "chevron"}
                    detail={
                      detailsUrl !== undefined
                        ? t("Open check details")
                        : props.failuresOnly
                          ? t("No details link reported")
                          : undefined
                    }
                    icon={STATUS_GLYPH_ICONS[presentation.glyph]}
                    key={`${check.name}:${String(index)}`}
                    label={formatScreenshotSafeLabel(check.name)}
                    last={index === sorted.length - 1 && props.truncated !== true}
                    onPress={
                      detailsUrl === undefined
                        ? undefined
                        : () => openExternalCheckUrl(detailsUrl, check.name)
                    }
                    testID={`mobile-pr-check-row-${String(index)}`}
                    value={CHECK_WORD[check.state]}
                    valueTone={statusInk(presentation.tone, colors)}
                  />
                );
              })
            )}
            {props.truncated === true ? (
              <ListNote
                last
                text={t(
                  "More checks exist on the forge; open the pull request in your browser to see every run.",
                )}
                tone={colors.textSecondary}
              />
            ) : null}
          </ListSection>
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
