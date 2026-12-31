import { ToolButton } from "../ui/ToolButton";
import { useState } from "react";
import { hapticSuccess } from "../ui/haptics";
import { StyleSheet, View } from "react-native";
import { TextInput } from "../ui/Text";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { t, tShared } from "../language/translate";
import { AskAnswers } from "../surfaces/AskCard";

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
  /**
   * Present when the ask takes a written reason with a denial. Deny then opens
   * the field in place of the answers, and an empty field is a plain denial.
   */
  readonly onDenyWithReason?: ((reason: string) => void) | undefined;
  /**
   * An answer of its own for the written reason, such as "Request changes",
   * where declining without one means something else ("Keep planning").
   */
  readonly denyReasonLabel?: string | undefined;
  /** A narrower approval than Allow, after it. */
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
  const ownReasonLabel = props.denyReasonLabel;
  const denyAsksReason = props.onDenyWithReason !== undefined && ownReasonLabel === undefined;
  const reasonField = (label: string, submitLabel: string, placeholder: string) => (
    <>
      <TextInput
        accessibilityLabel={label}
        editable={!props.busy}
        maxLength={500}
        multiline
        onChangeText={setReason}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        style={[
          styles.reasonInput,
          mobileTypography.detail,
          {
            color: colors.textPrimary,
            backgroundColor: colors.instrumentWell,
          },
        ]}
        testID="mobile-approval-deny-reason-input"
        value={tShared(reason)}
      />
      <View style={styles.reasonActions}>
        <ToolButton
          quiet
          accessibilityLabel={t("Cancel reason")}
          label={t("Cancel")}
          disabled={props.busy}
          onPress={() => {
            setReasonOpen(false);
            setReason("");
          }}
          testID="mobile-approval-deny-reason-cancel"
        />
        <ToolButton
          label={submitLabel}
          disabled={props.busy || (!denyAsksReason && trimmedReason.length === 0)}
          onPress={felt(() => {
            if (trimmedReason.length > 0) props.onDenyWithReason?.(trimmedReason);
            else if (denyAsksReason) props.onDeny();
          })}
          testID="mobile-approval-deny-reason-submit"
        />
      </View>
    </>
  );
  if (denyAsksReason && reasonOpen) {
    return (
      <View style={styles.reasonWrap} testID="mobile-approval-reason">
        {reasonField(
          t("Reason for the agent (optional)"),
          MOBILE_COPY.approvalDeny,
          t("Reason for the agent (optional)"),
        )}
      </View>
    );
  }
  return (
    <>
      <AskAnswers
        testID="mobile-approval-decisions"
        wayOut={
          <ToolButton
            label={denyAsksReason ? t("Deny…") : (props.denyLabel ?? MOBILE_COPY.approvalDeny)}
            busy={props.busy}
            onPress={denyAsksReason ? () => setReasonOpen(true) : felt(props.onDeny)}
            quiet
          />
        }
      >
        {props.onDenyWithReason === undefined ||
        ownReasonLabel === undefined ||
        reasonOpen ? null : (
          <ToolButton
            busy={props.busy}
            label={ownReasonLabel}
            onPress={() => setReasonOpen(true)}
            testID="mobile-approval-deny-reason-toggle"
          />
        )}
        {props.onAllowSession === undefined ? null : (
          <ToolButton
            label={props.allowSessionLabel ?? MOBILE_COPY.approvalAllowSession}
            busy={props.busy}
            onPress={felt(props.onAllowSession)}
          />
        )}
        {props.onAllow === undefined ? null : (
          <ToolButton
            // A longer grant is never the answer the eye is led to.
            ask={!props.persistentGrant}
            label={props.allowLabel ?? MOBILE_COPY.approvalAllow}
            busy={props.busy}
            disabled={allowDisabled}
            onPress={felt(props.onAllow)}
          />
        )}
        {props.narrower === undefined ? null : (
          <ToolButton
            label={props.narrower.label}
            busy={props.busy}
            onPress={felt(props.narrower.onPress)}
          />
        )}
      </AskAnswers>
      {reasonOpen && ownReasonLabel !== undefined && props.onDenyWithReason !== undefined ? (
        <View style={styles.reasonWrap} testID="mobile-approval-reason">
          {reasonField(ownReasonLabel, ownReasonLabel, t("Tell the agent what to do instead…"))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  reasonWrap: {
    gap: mobileSpacing.xs,
  },
  reasonInput: {
    minHeight: 68,
    maxHeight: 140,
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
