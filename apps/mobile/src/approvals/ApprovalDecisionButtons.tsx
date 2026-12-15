import { useState } from "react";
import { hapticSuccess } from "../ui/haptics";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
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
  /** Always name a longer grant, even when a one-time decision is unavailable. */
  readonly persistentGrant?: boolean;
  readonly allowLabel?: string | undefined;
  /** What declining keeps, such as "Keep planning"; "Deny" when absent. */
  readonly denyLabel?: string | undefined;
  /** Present when the ask accepts a written reason alongside declining (e.g. Request changes). */
  readonly onDenyWithReason?: ((reason: string) => void) | undefined;
  /** Label for the expandable reason button; "Decline with a reason" when absent. */
  readonly denyReasonLabel?: string | undefined;
  /** A narrower approval than Allow, shown last as the quiet choice. */
  readonly narrower?: { readonly label: string; readonly onPress: () => void } | undefined;
}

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
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const state = { disabled: props.busy, busy: props.busy };
  const allowDisabled = props.busy || props.allowDisabled === true;
  const trimmedReason = reason.trim();
  const reasonLabel = props.denyReasonLabel ?? "Decline with a reason";
  return (
    <>
      <View
        style={[
          styles.stack,
          !props.persistentGrant &&
          props.onAllowSession === undefined &&
          props.narrower === undefined
            ? styles.pair
            : null,
        ]}
        testID="mobile-approval-decisions"
      >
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
        <Pressable
          accessibilityLabel={props.allowLabel ?? MOBILE_COPY.approvalAllow}
          accessibilityRole="button"
          accessibilityState={{ ...state, disabled: allowDisabled }}
          disabled={allowDisabled}
          onPress={felt(props.onAllow)}
          style={[
            styles.button,
            { backgroundColor: props.persistentGrant ? colors.control : colors.proceedFill },
            allowDisabled ? styles.busy : null,
          ]}
        >
          <Text
            style={[
              mobileTypography.detail,
              props.persistentGrant ? styles.label : styles.primaryLabel,
              { color: props.persistentGrant ? colors.textPrimary : colors.proceedLabel },
            ]}
          >
            {props.allowLabel ?? MOBILE_COPY.approvalAllow}
          </Text>
        </Pressable>
        {props.narrower === undefined ? null : (
          <Pressable
            accessibilityLabel={props.narrower.label}
            accessibilityRole="button"
            accessibilityState={state}
            disabled={props.busy}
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
      {props.onDenyWithReason === undefined ? null : (
        <View style={styles.reasonWrap} testID="mobile-approval-reason">
          {reasonOpen ? (
            <>
              <TextInput
                accessibilityLabel={reasonLabel}
                editable={!props.busy}
                maxLength={500}
                multiline
                onChangeText={setReason}
                placeholder="Tell the agent what to do instead…"
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.reasonInput,
                  mobileTypography.detail,
                  {
                    color: colors.textPrimary,
                    borderColor: colors.hairlineStrong,
                    backgroundColor: colors.instrumentWell,
                  },
                ]}
                testID="mobile-approval-deny-reason-input"
                value={reason}
              />
              <View style={styles.reasonActions}>
                <Pressable
                  accessibilityLabel="Cancel reason"
                  accessibilityRole="button"
                  disabled={props.busy}
                  onPress={() => {
                    setReasonOpen(false);
                    setReason("");
                  }}
                  style={[styles.reasonAction, { backgroundColor: colors.control }]}
                  testID="mobile-approval-deny-reason-cancel"
                >
                  <Text
                    style={[
                      mobileTypography.caption,
                      styles.label,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={reasonLabel}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: props.busy || trimmedReason.length === 0 }}
                  disabled={props.busy || trimmedReason.length === 0}
                  onPress={() => {
                    if (trimmedReason.length === 0) return;
                    hapticSuccess();
                    props.onDenyWithReason?.(trimmedReason);
                  }}
                  style={[
                    styles.reasonAction,
                    { borderColor: colors.hairlineStrong, borderWidth: 1 },
                    props.busy || trimmedReason.length === 0 ? styles.busy : null,
                  ]}
                  testID="mobile-approval-deny-reason-submit"
                >
                  <Text
                    style={[
                      mobileTypography.caption,
                      styles.primaryLabel,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {props.denyReasonLabel ?? "Send & decline"}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : (
            <Pressable
              accessibilityLabel={reasonLabel}
              accessibilityRole="button"
              disabled={props.busy}
              onPress={() => setReasonOpen(true)}
              style={[styles.reasonToggle, props.busy ? styles.busy : null]}
              testID="mobile-approval-deny-reason-toggle"
            >
              <Text style={[mobileTypography.caption, { color: colors.textSecondary }]}>
                {reasonLabel}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // Let native text measurement wrap a pair to two rows at larger text sizes.
  pair: { flexDirection: "row", flexWrap: "wrap" },
  stack: {
    gap: mobileSpacing.sm,
    marginTop: mobileSpacing.xs,
  },
  button: {
    minWidth: 96,
    flexGrow: 1,
    maxWidth: "100%",
    paddingVertical: mobileSpacing.xs,
    minHeight: 44,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: mobileSpacing.md,
    borderRadius: radii.sm,
  },
  primaryLabel: {
    textAlign: "center",
    fontWeight: "600",
  },
  label: {
    textAlign: "center",
    fontWeight: "500",
  },
  busy: {
    opacity: 0.5,
  },
  reasonWrap: {
    gap: mobileSpacing.xs,
  },
  reasonToggle: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  reasonInput: {
    minHeight: 68,
    maxHeight: 140,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: mobileSpacing.sm,
    paddingVertical: mobileSpacing.xs,
    textAlignVertical: "top",
  },
  reasonActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: mobileSpacing.xs,
  },
  reasonAction: {
    minHeight: 44,
    paddingHorizontal: mobileSpacing.md,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
});
