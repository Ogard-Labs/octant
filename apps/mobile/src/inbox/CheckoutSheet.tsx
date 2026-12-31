import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { Text, TextInput } from "../ui/Text";
import type { MobileCheckoutFields, MobileCheckoutProposal } from "@octant/client-runtime";
import { BottomSheet } from "../ui/BottomSheet";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { validateCheckoutFields } from "./checkoutValidation";
import { t, tShared } from "../language/translate";

export interface CheckoutSheetProps {
  readonly proposal: MobileCheckoutProposal | undefined;
  readonly onClose: () => void;
  readonly onConfirm: (fields: MobileCheckoutFields) => void;
}

export function CheckoutSheet(props: CheckoutSheetProps) {
  const { colors } = useTheme();
  const [branchIntent, setBranchIntent] = useState(() => props.proposal?.branchIntent ?? "");
  const [remoteName, setRemoteName] = useState(() => props.proposal?.remoteName ?? "");
  const [baseRepository, setBaseRepository] = useState(
    () => props.proposal?.proposedBaseRepository ?? "",
  );
  const [baseBranch, setBaseBranch] = useState(() => props.proposal?.proposedBaseBranch ?? "");

  useEffect(() => {
    if (props.proposal === undefined) return;
    setBranchIntent(props.proposal.branchIntent);
    setRemoteName(props.proposal.remoteName);
    setBaseRepository(props.proposal.proposedBaseRepository);
    setBaseBranch(props.proposal.proposedBaseBranch);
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
          borderColor: colors.edge,
          backgroundColor: colors.instrumentWell,
          borderRadius: radii.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
        },
        validationError: { color: colors.danger, ...mobileTypography.caption, lineHeight: 18 },
        confirm: {
          alignItems: "center",
          backgroundColor: colors.send,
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
  const fields: MobileCheckoutFields = {
    branchIntent: branchIntent.trim(),
    remoteName: remoteName.trim(),
    proposedBaseRepository: baseRepository.trim(),
    proposedBaseBranch: baseBranch.trim(),
  };
  const validationError = validateCheckoutFields(fields);
  const canConfirm = validationError === undefined;

  return (
    <BottomSheet
      onClose={props.onClose}
      size="full"
      title={t("Check branch")}
      visible={props.proposal !== undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          {props.proposal.workspace === "managed-worktree"
            ? t`This thread will start in a managed worktree Octant creates from ${props.proposal.boundRoot}. Check the repository, branch and remote before starting.`
            : t`This thread will bind the current checkout at ${props.proposal.boundRoot}. Check the repository, branch and remote before starting.`}
        </Text>
        <Text style={styles.label}>{t("Branch")}</Text>
        <TextInput
          autoCapitalize="none"
          editable={props.proposal.workspace === "managed-worktree"}
          onChangeText={setBranchIntent}
          style={styles.input}
          testID="mobile-checkout-branch"
          value={branchIntent}
        />
        <Text style={styles.label}>{t("Remote")}</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={setRemoteName}
          style={styles.input}
          testID="mobile-checkout-remote"
          value={remoteName}
        />
        <Text style={styles.label}>{t("Base repository")}</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={setBaseRepository}
          placeholder="owner/repository"
          style={styles.input}
          testID="mobile-checkout-base-repository"
          value={baseRepository}
        />
        <Text style={styles.label}>{t("Base branch")}</Text>
        <TextInput
          autoCapitalize="none"
          onChangeText={setBaseBranch}
          style={styles.input}
          testID="mobile-checkout-base-branch"
          value={baseBranch}
        />
        {validationError !== undefined ? (
          <Text style={styles.validationError} testID="mobile-checkout-error">
            {tShared(validationError)}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={!canConfirm}
          onPress={() => {
            if (canConfirm) props.onConfirm(fields);
          }}
          style={[styles.confirm, !canConfirm ? styles.confirmDisabled : null]}
          testID="mobile-checkout-confirm"
        >
          <Text style={styles.confirmText}>{t("Start thread")}</Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}
