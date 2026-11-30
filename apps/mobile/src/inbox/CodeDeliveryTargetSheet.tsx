import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import {
  decodeCodeDeliveryTarget,
  type CodeDeliveryOutcomeKind,
  type CodeDeliveryTarget,
} from "@octant/contracts";
import type { MobileCodeDeliveryTargetProposal } from "@octant/client-runtime";
import { BottomSheet } from "../ui/BottomSheet";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { validateCodeDeliveryTargetFields } from "./codeDeliveryTargetValidation";

const OUTCOME_OPTIONS: ReadonlyArray<CodeDeliveryOutcomeKind> = [
  "investigation-result",
  "local-implementation",
  "opened-pr",
  "merged-pr",
];

function outcomeLabel(kind: CodeDeliveryOutcomeKind): string {
  if (kind === "investigation-result") return "Investigation result";
  if (kind === "local-implementation") return "Local implementation";
  if (kind === "opened-pr") return "Opened pull request";
  return "Merged pull request";
}

export interface CodeDeliveryTargetSheetProps {
  readonly proposal: MobileCodeDeliveryTargetProposal | undefined;
  readonly onClose: () => void;
  readonly onConfirm: (target: CodeDeliveryTarget) => void;
}

export function CodeDeliveryTargetSheet(props: CodeDeliveryTargetSheetProps) {
  const { colors } = useTheme();
  const [branchIntent, setBranchIntent] = useState(() => props.proposal?.branchIntent ?? "");
  const [remoteName, setRemoteName] = useState(() => props.proposal?.remoteName ?? "");
  const [baseRepository, setBaseRepository] = useState(
    () => props.proposal?.proposedBaseRepository ?? "",
  );
  const [baseBranch, setBaseBranch] = useState(() => props.proposal?.proposedBaseBranch ?? "");
  const [outcomeKind, setOutcomeKind] = useState<CodeDeliveryOutcomeKind>(
    () => props.proposal?.suggestedOutcomeKind ?? "local-implementation",
  );
  const [validationError, setValidationError] = useState<string | undefined>();

  useEffect(() => {
    if (props.proposal === undefined) return;
    setBranchIntent(props.proposal.branchIntent);
    setRemoteName(props.proposal.remoteName);
    setBaseRepository(props.proposal.proposedBaseRepository);
    setBaseBranch(props.proposal.proposedBaseBranch);
    setOutcomeKind(props.proposal.suggestedOutcomeKind);
    setValidationError(undefined);
  }, [props.proposal]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { paddingHorizontal: mobileSpacing.md, gap: mobileSpacing.sm },
        intro: { color: colors.textSecondary, ...mobileTypography.body, lineHeight: 21 },
        label: {
          color: colors.textSecondary,
          ...mobileTypography.caption,
          fontWeight: "500",
        },
        input: {
          color: colors.textPrimary,
          ...mobileTypography.body,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: radii.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
        },
        outcomeList: { gap: mobileSpacing.xs },
        outcome: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: radii.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
        },
        outcomeSelected: {
          borderColor: colors.accent,
          backgroundColor: colors.surface,
        },
        outcomeText: { color: colors.textPrimary, ...mobileTypography.body },
        outcomeTextSelected: { color: colors.accent, fontWeight: "500" },
        validationError: { color: colors.danger, ...mobileTypography.caption, lineHeight: 18 },
        confirm: {
          alignItems: "center",
          backgroundColor: colors.accent,
          borderRadius: radii.sm,
          marginTop: mobileSpacing.sm,
          paddingVertical: mobileSpacing.md,
        },
        confirmDisabled: { opacity: 0.45 },
        confirmText: { color: colors.sendLabel, ...mobileTypography.body, fontWeight: "500" },
      }),
    [colors],
  );

  if (props.proposal === undefined) return null;
  const canConfirm = [branchIntent, remoteName, baseRepository, baseBranch].every(
    (value) => value.trim().length > 0,
  );
  const missingFieldReason =
    branchIntent.trim().length === 0
      ? "Delivery branch is required."
      : remoteName.trim().length === 0
        ? "Remote is required."
        : baseRepository.trim().length === 0
          ? "Base repository is required."
          : baseBranch.trim().length === 0
            ? "Base branch is required."
            : undefined;

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      title="Confirm Code delivery"
      visible={props.proposal !== undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          {props.proposal.workspace === "managed-worktree"
            ? `This thread will start in a managed worktree Octant creates from ${props.proposal.boundRoot}.`
            : `This thread will bind the current checkout at ${props.proposal.boundRoot}.`}{" "}
          Confirm the repository, branch, remote, and outcome Octant will work toward. Nothing is
          created until you confirm this target.
        </Text>
        <Text style={styles.label}>Delivery branch</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={(value) => {
            setBranchIntent(value);
            setValidationError(undefined);
          }}
          style={styles.input}
          testID="mobile-code-delivery-branch"
          value={branchIntent}
        />
        <Text style={styles.label}>Remote</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={(value) => {
            setRemoteName(value);
            setValidationError(undefined);
          }}
          style={styles.input}
          testID="mobile-code-delivery-remote"
          value={remoteName}
        />
        <Text style={styles.label}>Base repository</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={(value) => {
            setBaseRepository(value);
            setValidationError(undefined);
          }}
          placeholder="owner/repository"
          style={styles.input}
          testID="mobile-code-delivery-base-repository"
          value={baseRepository}
        />
        <Text style={styles.label}>Base branch</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={(value) => {
            setBaseBranch(value);
            setValidationError(undefined);
          }}
          style={styles.input}
          testID="mobile-code-delivery-base-branch"
          value={baseBranch}
        />
        <Text style={styles.label}>Outcome</Text>
        <View style={styles.outcomeList}>
          {OUTCOME_OPTIONS.map((option) => {
            const selected = outcomeKind === option;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected }}
                key={option}
                onPress={() => setOutcomeKind(option)}
                style={[styles.outcome, selected ? styles.outcomeSelected : null]}
                testID={`mobile-code-delivery-outcome-${option}`}
              >
                <Text style={[styles.outcomeText, selected ? styles.outcomeTextSelected : null]}>
                  {outcomeLabel(option)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {validationError !== undefined || missingFieldReason !== undefined ? (
          <Text style={styles.validationError} testID="mobile-code-delivery-error">
            {validationError ?? missingFieldReason}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={!canConfirm}
          onPress={() => {
            if (!canConfirm) return;
            const fields = {
              branchIntent: branchIntent.trim(),
              remoteName: remoteName.trim(),
              proposedBaseRepository: baseRepository.trim(),
              proposedBaseBranch: baseBranch.trim(),
            };
            const fieldError = validateCodeDeliveryTargetFields(fields);
            if (fieldError !== undefined) {
              setValidationError(fieldError);
              return;
            }
            try {
              props.onConfirm(
                decodeCodeDeliveryTarget({
                  ...fields,
                  outcomeKind,
                  confirmedAt: new Date().toISOString(),
                }),
              );
            } catch {
              setValidationError("Enter a valid delivery target before confirming.");
            }
          }}
          style={[styles.confirm, !canConfirm ? styles.confirmDisabled : null]}
          testID="mobile-code-delivery-confirm"
        >
          <Text style={styles.confirmText}>Confirm delivery target</Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}
