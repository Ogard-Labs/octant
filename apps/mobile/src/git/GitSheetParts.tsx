import type { ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { Icon } from "../ui/Icon";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Text } from "../ui/Text";
import { tShared } from "../language/translate";

/** The platform's smallest comfortable touch target. */
export const TOUCH_TARGET = Platform.OS === "android" ? 48 : 44;

export interface GitNotice {
  readonly tone: "done" | "quiet" | "failed";
  readonly text: string;
}

/** Says an outcome to a screen reader and the hand, beside the words on screen. */
export function announceGitOutcome(notice: GitNotice): void {
  AccessibilityInfo.announceForAccessibility(notice.text);
  if (notice.tone === "done") hapticSuccess();
  else if (notice.tone === "failed") hapticFailure();
}

/** What came of the last step, above the form it belongs to. */
export function GitNoticeCard(props: { readonly notice: GitNotice; readonly testID: string }) {
  const { colors } = useTheme();
  const { tone, text } = props.notice;
  const ink =
    tone === "done" ? colors.success : tone === "failed" ? colors.danger : colors.textSecondary;
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.notice,
        { backgroundColor: colors.surfaceElevatedSolid, borderColor: colors.hairlineStrong },
      ]}
      testID={props.testID}
    >
      <Icon
        color={ink}
        name={tone === "done" ? "checkmark-circle-outline" : "alert-circle-outline"}
        size={20}
      />
      <Text style={[styles.noticeText, { color: colors.textPrimary }]}>{text}</Text>
    </View>
  );
}

/** A full-width button at the foot of a sheet: one filled step, the others quiet. */
export function SheetButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly look?: "proceed" | "quiet";
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const proceed = props.look !== "quiet";
  const off = props.disabled === true || props.busy === true;
  const ink = proceed ? colors.proceedLabel : colors.textPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: props.busy === true }}
      disabled={off}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        proceed
          ? { backgroundColor: colors.proceedFill }
          : { borderColor: colors.hairlineStrong, borderWidth: StyleSheet.hairlineWidth },
        props.disabled === true && props.busy !== true ? { opacity: 0.5 } : null,
        pressed ? { opacity: 0.7 } : null,
      ]}
      testID={props.testID}
    >
      {props.busy === true ? <ActivityIndicator color={ink} size="small" /> : null}
      <Text style={[styles.buttonLabel, { color: ink }]}>{props.label}</Text>
    </Pressable>
  );
}

/** The steps of a sheet, kept in sight under its scrolling content. */
export function SheetFooter(props: {
  readonly note?: string | undefined;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.footer, { borderTopColor: colors.hairline }]}>
      <View style={styles.footerInner}>
        {props.note === undefined ? null : (
          <Text style={[styles.footerNote, { color: colors.textSecondary }]}>
            {tShared(props.note)}
          </Text>
        )}
        {props.children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    marginBottom: space.md,
    marginHorizontal: space.md,
    padding: space.md,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  noticeText: { flex: 1, fontSize: typography.detail.fontSize, lineHeight: 20 },
  button: {
    minHeight: TOUCH_TARGET + 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radii.md,
  },
  buttonLabel: { fontSize: typography.rowLabel.fontSize, fontWeight: "600", textAlign: "center" },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.lg,
  },
  footerInner: { width: "100%", maxWidth: 720, alignSelf: "center", gap: space.sm },
  footerNote: { fontSize: typography.meta.fontSize, lineHeight: 17, textAlign: "center" },
});
