import { useMemo } from "react";
import { Alert, Linking, ScrollView, StyleSheet, View } from "react-native";
import type { CodeProjectPullRequestDetailObserved } from "@octant/contracts";
import { CHECK_PRESENTATION } from "@octant/theme/status-presentation";
import { useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { mobileSpacing } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { STATUS_GLYPH_ICONS, statusInk } from "../ui/statusPresentation";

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
  success: "Passing",
  failure: "Failing",
  pending: "Pending",
  neutral: "Neutral",
  unknown: "Unknown",
};

export function openExternalCheckUrl(url: string, name: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
  Alert.alert("Open check details?", `Open "${name}" on ${parsed.host} in your browser?`, [
    { text: "Cancel", style: "cancel" },
    { text: "Open", onPress: () => void Linking.openURL(parsed.toString()) },
  ]);
}

export interface PullRequestChecksSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly checks: ReadonlyArray<CheckItem>;
  readonly truncated?: boolean;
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
      title={`Checks (${String(sorted.length)})`}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={styles.body}>
        <View>
          <ListSection>
            {sorted.length === 0 ? (
              <ListNote
                last
                text="No checks reported for this pull request."
                tone={colors.textSecondary}
              />
            ) : (
              sorted.map((check, index) => {
                const detailsUrl = check.detailsUrl;
                const presentation = CHECK_PRESENTATION[CHECK_STATE_KEY[check.state]];
                return (
                  <ListRow
                    accessory={detailsUrl === undefined ? "none" : "chevron"}
                    detail={detailsUrl === undefined ? undefined : "Tap to open details"}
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
                text="More checks exist on the forge; open the pull request in your browser to see every run."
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
  body: {
    paddingBottom: mobileSpacing.lg,
  },
});
