import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import {
  fetchMobileProjectSummary,
  promoteMobileScratchProject,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { ToolButton } from "../ui/ToolButton";
import { BottomSheet } from "../ui/BottomSheet";
import { Text, TextInput } from "../ui/Text";
import { t, tShared } from "../language/translate";

export interface PromoteScratchProjectSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly initialName: string;
  readonly expectedVersion?: number | undefined;
  readonly onPromoted: () => void;
}

/**
 * Turns a thread with a private folder into a named Project in place,
 * keeping its folder and threads while removing the scratch mark and
 * optionally initializing Git. Only reachable for host-person sessions; the
 * server independently enforces `actsAsHostPerson` and validates the folder.
 */
export function PromoteScratchProjectSheet(props: PromoteScratchProjectSheetProps) {
  const { visible, onClose, transport, projectId, initialName, expectedVersion, onPromoted } =
    props;
  const { colors } = useTheme();
  const [name, setName] = useState(initialName);
  const [initializeGit, setInitializeGit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!visible) return;
    setName(initialName);
    setInitializeGit(false);
    setError(undefined);
    setBusy(false);
  }, [initialName, projectId, visible]);

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError(t("Choose a name for the Project."));
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const latest = await fetchMobileProjectSummary(transport, projectId).catch(() => undefined);
      const version = latest?.version ?? expectedVersion ?? 1;
      const result = await promoteMobileScratchProject(transport, {
        projectId,
        expectedVersion: version,
        name: trimmed,
        ...(initializeGit ? { initializeGit: true } : {}),
      });
      if (result.status === "promoted") {
        onPromoted();
        onClose();
      } else {
        setError(result.message);
      }
    } catch {
      setError(t("Could not turn this thread into a Project on this computer."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      onClose={onClose}
      size="fitted"
      testID="mobile-promote-scratch-sheet"
      title={MOBILE_COPY.promoteScratchTitle}
      visible={visible}
    >
      <View style={styles.body}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          {MOBILE_COPY.promoteScratchNameLabel}
        </Text>
        <TextInput
          editable={!busy}
          onChangeText={setName}
          placeholder={MOBILE_COPY.promoteScratchNamePlaceholder}
          placeholderTextColor={colors.textTertiary}
          style={[
            styles.input,
            {
              color: colors.textPrimary,
              backgroundColor: colors.instrumentWell,
              borderColor: colors.edge,
            },
          ]}
          testID="mobile-promote-scratch-name"
          value={name}
        />
        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>
            {MOBILE_COPY.promoteScratchInitGit}
          </Text>
          <ThemeSwitch
            accessibilityLabel={MOBILE_COPY.promoteScratchInitGit}
            disabled={busy}
            onValueChange={setInitializeGit}
            testID="mobile-promote-scratch-git"
            value={initializeGit}
          />
        </View>
        {error === undefined ? null : (
          <Text
            style={[styles.error, { color: colors.danger }]}
            testID="mobile-promote-scratch-error"
          >
            {tShared(error)}
          </Text>
        )}
        <View style={styles.actions}>
          <ToolButton
            disabled={busy || name.trim().length === 0}
            label={MOBILE_COPY.promoteScratchSubmit}
            onPress={() => void submit()}
            primary
            testID="mobile-promote-scratch-submit"
          />
          <ToolButton
            disabled={busy}
            label={t("Cancel")}
            onPress={onClose}
            testID="mobile-promote-scratch-cancel"
          />
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: space.md, paddingBottom: space.lg, gap: space.sm },
  label: { fontSize: typography.caption.fontSize, fontWeight: "500" },
  input: {
    minHeight: 44,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    fontSize: typography.body.fontSize,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  switchLabel: { flex: 1, fontSize: typography.body.fontSize },
  error: { fontSize: typography.caption.fontSize },
  actions: { flexDirection: "row", gap: space.xs, paddingTop: space.xs },
});
