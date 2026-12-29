import { ToolButton } from "../ui/ToolButton";
import { useState } from "react";
import { hapticSuccess } from "../ui/haptics";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { t, tShared } from "../language/translate";

export interface ApprovalDecisionButtonsProps {
  readonly busy: boolean;
  /** Absent when this device can only decline. */
  readonly onAllow: (() => void) | undefined;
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
function felt(decide: () => void) {
  return () => {
    hapticSuccess();
    decide();
  };
}

export function ApprovalDecisionButtons(props: ApprovalDecisionButtonsProps) {
  const { colors } = useTheme();
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const allowDisabled = props.busy || props.allowDisabled === true;
  const trimmedReason = reason.trim();
  const reasonLabel = props.denyReasonLabel ?? t("Decline with a reason");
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
        <ToolButton
          label={props.denyLabel ?? MOBILE_COPY.approvalDeny}
          busy={props.busy}
          onPress={felt(props.onDeny)}
        />
        {props.onAllowSession === undefined ? null : (
          <ToolButton
            label={props.allowSessionLabel ?? MOBILE_COPY.approvalAllowSession}
            busy={props.busy}
            onPress={felt(props.onAllowSession)}
            tonal
          />
        )}
        {props.onAllow === undefined ? null : (
          <ToolButton
            label={props.allowLabel ?? MOBILE_COPY.approvalAllow}
            busy={props.busy}
            disabled={allowDisabled}
            onPress={felt(props.onAllow)}
            primary={!props.persistentGrant}
            tonal={props.persistentGrant === true}
          />
        )}
        {props.narrower === undefined ? null : (
          <ToolButton
            label={props.narrower.label}
            busy={props.busy}
            onPress={felt(props.narrower.onPress)}
            tonal
          />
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
                placeholder={t("Tell the agent what to do instead…")}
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
                value={tShared(reason)}
              />
              <View style={styles.reasonActions}>
                <ToolButton
                  accessibilityLabel={t("Cancel reason")}
                  label={t("Cancel")}
                  disabled={props.busy}
                  tonal
                  onPress={() => {
                    setReasonOpen(false);
                    setReason("");
                  }}
                  testID="mobile-approval-deny-reason-cancel"
                />
                <ToolButton
                  accessibilityLabel={reasonLabel}
                  label={props.denyReasonLabel ?? t("Send & decline")}
                  disabled={props.busy || trimmedReason.length === 0}
                  onPress={() => {
                    if (trimmedReason.length === 0) return;
                    hapticSuccess();
                    props.onDenyWithReason?.(trimmedReason);
                  }}
                  testID="mobile-approval-deny-reason-submit"
                />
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
  pair: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end" },
  stack: {
    gap: mobileSpacing.sm,
    marginTop: mobileSpacing.xs,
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
    flexWrap: "wrap",
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: mobileSpacing.xs,
  },
});
