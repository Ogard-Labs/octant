import { hapticSuccess } from "../ui/haptics";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";

export interface ApprovalDecisionButtonsProps {
  readonly busy: boolean;
  readonly onAllow: () => void;
  readonly allowDisabled?: boolean;
  readonly onDeny: () => void;
  /** Absent when the host would ignore a session-wide or remembered choice. */
  readonly onAllowSession?: (() => void) | undefined;
  /** Label for the broader approval button; "Allow this session" when absent. */
  readonly allowSessionLabel?: string | undefined;
  /** What Allow covers when it is more than this one request; "Allow" when absent. */
  readonly allowLabel?: string | undefined;
  /** What declining keeps, such as "Keep planning"; "Deny" when absent. */
  readonly denyLabel?: string | undefined;
  /** A narrower approval than Allow, shown last as the quiet choice. */
  readonly narrower?: { readonly label: string; readonly onPress: () => void } | undefined;
}

/**
 * The answers to an approval, following `DESIGN.md#cards-above-the-composer`:
 * stacked so a thumb cannot hit the wrong one; the primary proceed button uses
 * `proceedFill` (`text-strong`, never the brand accent), the way-out is
 * outlined with `hairlineStrong`, and secondary middle choices take the quiet
 * `control` fill. All button labels stay sentence case.
 */
/** A decision is felt as it is given. */
function felt(decide: (() => void) | undefined): (() => void) | undefined {
  return decide === undefined
    ? undefined
    : () => {
        hapticSuccess();
        decide();
      };
}

export function ApprovalDecisionButtons(props: ApprovalDecisionButtonsProps) {
  const { colors } = useTheme();
  const state = { disabled: props.busy, busy: props.busy };
  const allowDisabled = props.busy || props.allowDisabled === true;
  return (
    <View style={styles.stack} testID="mobile-approval-decisions">
      <Pressable
        accessibilityLabel={props.allowLabel ?? MOBILE_COPY.approvalAllow}
        accessibilityRole="button"
        accessibilityState={{ ...state, disabled: allowDisabled }}
        disabled={allowDisabled}
        onPress={felt(props.onAllow)}
        style={[
          styles.button,
          { backgroundColor: colors.proceedFill },
          allowDisabled ? styles.busy : null,
        ]}
      >
        <Text
          style={[mobileTypography.detail, styles.primaryLabel, { color: colors.proceedLabel }]}
        >
          {props.allowLabel ?? MOBILE_COPY.approvalAllow}
        </Text>
      </Pressable>
      <Pressable
        accessibilityLabel={props.denyLabel ?? MOBILE_COPY.approvalDeny}
        accessibilityRole="button"
        accessibilityState={state}
        disabled={props.busy}
        onPress={felt(props.onDeny)}
        style={[
          styles.button,
          { borderColor: colors.hairlineStrong, borderWidth: 1 },
          props.busy ? styles.busy : null,
        ]}
      >
        <Text style={[mobileTypography.detail, styles.label, { color: colors.textPrimary }]}>
          {props.denyLabel ?? MOBILE_COPY.approvalDeny}
        </Text>
      </Pressable>
      {props.onAllowSession === undefined ? null : (
        <Pressable
          accessibilityLabel={props.allowSessionLabel ?? MOBILE_COPY.approvalAllowSession}
          accessibilityRole="button"
          accessibilityState={state}
          disabled={props.busy}
          hitSlop={8}
          onPress={felt(props.onAllowSession)}
          style={[
            styles.button,
            { backgroundColor: colors.control },
            props.busy ? styles.busy : null,
          ]}
        >
          <Text style={[mobileTypography.detail, styles.label, { color: colors.textPrimary }]}>
            {props.allowSessionLabel ?? MOBILE_COPY.approvalAllowSession}
          </Text>
        </Pressable>
      )}
      {props.narrower === undefined ? null : (
        <Pressable
          accessibilityLabel={props.narrower.label}
          accessibilityRole="button"
          accessibilityState={state}
          disabled={props.busy}
          hitSlop={8}
          onPress={felt(props.narrower.onPress)}
          style={[
            styles.button,
            { backgroundColor: colors.control },
            props.busy ? styles.busy : null,
          ]}
        >
          <Text style={[mobileTypography.detail, styles.label, { color: colors.textPrimary }]}>
            {props.narrower.label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: mobileSpacing.xs,
    marginTop: mobileSpacing.xs,
  },
  button: {
    minHeight: 44,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.md,
    borderRadius: radii.sm,
  },
  primaryLabel: {
    fontWeight: "600",
  },
  label: {
    fontWeight: "500",
  },
  busy: {
    opacity: 0.5,
  },
});
