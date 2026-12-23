import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { Icon } from "../../ui/Icon";
import { IconButton } from "../../ui/IconButton";
import { ToolButton } from "../../ui/ToolButton";
import type { MobileIconName } from "../../ui/symbols";
import { MOBILE_COPY } from "../../copy";
import { radii, space, typography, useTheme } from "../../../design-system";

export interface NoticeAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface ThreadNotice {
  /** What the notice is about, never one mark for all of them. */
  readonly icon: MobileIconName;
  readonly label: string;
  readonly detail?: string | undefined;
  /** Danger is a refusal or a failure; everything else is neutral. */
  readonly tone?: "neutral" | "danger" | undefined;
  readonly action?: NoticeAction | undefined;
  readonly secondaryAction?: NoticeAction | undefined;
  readonly onDismiss?: (() => void) | undefined;
}

/**
 * The one strip a notice above the composer is drawn as, its icon, words and
 * actions on an opaque card, since the transcript passes behind the foot while
 * the keyboard is up. It carries a stopped turn's way back, a lost connection,
 * a refused action, tools that changed, and the way out of an earlier page.
 */
export function ResumeBar(
  props: ThreadNotice & {
    readonly busy?: boolean;
    /** Says the label to a screen reader when it appears or changes. */
    readonly announce?: boolean;
    readonly testID?: string;
    readonly detailTestID?: string;
  },
) {
  const { colors } = useTheme();
  const styles = StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      columnGap: space.sm,
      marginHorizontal: space.md,
      marginBottom: space.sm,
      paddingLeft: 12,
      paddingRight: space.sm,
      borderRadius: radii.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.surfaceElevatedSolid,
    },
    text: { flex: 1, minWidth: 140, gap: 1, paddingVertical: 10 },
    label: { ...typography.detail, color: colors.textPrimary, fontWeight: "500" },
    detail: { ...typography.meta, color: colors.textSecondary },
    actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm },
  });
  const said = props.announce === true ? props.label : undefined;
  useEffect(() => {
    if (said !== undefined) AccessibilityInfo.announceForAccessibility(said);
  }, [said]);
  const testID = props.testID ?? "mobile-thread-resume";
  const busy = props.busy === true;
  return (
    <View
      accessibilityRole={props.tone === "danger" ? "alert" : undefined}
      style={styles.bar}
      testID={props.testID ?? "mobile-thread-resume-bar"}
    >
      <Icon
        color={props.tone === "danger" ? colors.danger : colors.textSecondary}
        name={props.icon}
        size={16}
      />
      <View style={styles.text}>
        <Text style={styles.label}>{props.label}</Text>
        {props.detail === undefined ? null : (
          <Text style={styles.detail} testID={props.detailTestID}>
            {props.detail}
          </Text>
        )}
      </View>
      {props.action === undefined && props.secondaryAction === undefined ? null : (
        <View style={styles.actions}>
          {props.secondaryAction === undefined ? null : (
            <ToolButton
              disabled={busy}
              label={props.secondaryAction.label}
              onPress={props.secondaryAction.onPress}
              testID={`${testID}-secondary-action`}
            />
          )}
          {props.action === undefined ? null : (
            <ToolButton
              disabled={busy}
              label={props.action.label}
              onPress={props.action.onPress}
              testID={`${testID}-action`}
              tonal
            />
          )}
        </View>
      )}
      {props.onDismiss === undefined ? null : (
        <IconButton
          accessibilityLabel={MOBILE_COPY.noticeDismiss}
          iconSize={16}
          name="close"
          onPress={props.onDismiss}
          size={32}
          testID={`${testID}-dismiss`}
          variant="ghost"
        />
      )}
    </View>
  );
}
