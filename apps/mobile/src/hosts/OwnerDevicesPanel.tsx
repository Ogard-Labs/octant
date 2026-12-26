import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import {
  ownerActionNotice,
  ownerUnlockRequirementDone,
  readOwnerDevices,
  setOwnerUnlockRequirement,
  type OwnerActionNotice,
  type OwnerDevice,
  type OwnerDevicesHost,
  type OwnerDevicesReading,
} from "@octant/client-runtime";
import { useTheme } from "../../design-system/theme";
import {
  radii as mobileRadii,
  space as mobileSpacing,
  typography as mobileTypography,
} from "../../design-system/tokens";
import { t, tShared } from "../language/translate";

export interface OwnerDevicesPanelProps {
  /** Every computer on the hub this phone is an owner device of, the hub's own computer included. */
  readonly computers: ReadonlyArray<OwnerDevicesHost>;
  /** This phone's member id on the hub, so its own row says so. */
  readonly selfMemberId?: string;
}

/**
 * Each computer's owner devices, with the one setting an owner device changes
 * about them: whether that computer asks a device to unlock for each action.
 * The computer takes the change only with a fresh unlock, so the switch shows
 * what the computer last said, never what was tapped.
 */
export function OwnerDevicesPanel(props: OwnerDevicesPanelProps) {
  const { colors } = useTheme();
  const [reading, setReading] = useState<OwnerDevicesReading>();
  const [notice, setNotice] = useState<OwnerActionNotice>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setReading(await readOwnerDevices(props.computers));
  }, [props.computers]);

  useEffect(() => {
    void load().catch(() =>
      setNotice({ tone: "problem", message: t("Couldn't read the owner devices. Try again.") }),
    );
  }, [load]);

  const change = async (computerId: string, owner: OwnerDevice, required: boolean) => {
    const computer = props.computers.find((entry) => entry.memberId === computerId);
    if (computer === undefined || busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await setOwnerUnlockRequirement(computer, owner, required);
      setNotice(
        ownerActionNotice(
          result,
          ownerUnlockRequirementDone({ owner: owner.name, computer: computer.name, required }),
        ),
      );
      await load();
    } catch {
      setNotice({ tone: "problem", message: t("Nothing changed. Try again.") });
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        panel: { gap: mobileSpacing.md },
        title: {
          color: colors.textStrong,
          fontSize: mobileTypography.title.fontSize,
          fontWeight: mobileTypography.title.fontWeight,
        },
        help: { color: colors.textSecondary, fontSize: mobileTypography.caption.fontSize },
        box: {
          gap: mobileSpacing.sm,
          padding: mobileSpacing.md,
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
        },
        boxTitle: { color: colors.textPrimary, fontWeight: "500" },
        row: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: mobileSpacing.md,
        },
        rowText: { flex: 1, gap: 2 },
        body: { color: colors.textPrimary },
        problem: { color: colors.danger },
      }),
    [colors],
  );

  if (props.computers.length === 0) return null;

  return (
    <View style={styles.panel} testID="mobile-owner-devices">
      <Text style={styles.title}>{t("Owner devices")}</Text>
      <Text style={styles.help}>
        {t(
          "An owner device acts as you on a computer that lists it. Turn on Require an unlock to make that computer ask the device for Face ID, Touch ID or a passcode before each action. Every change asks for your unlock first.",
        )}
      </Text>
      {busy ? <ActivityIndicator color={colors.accent} /> : null}
      {notice === undefined ? null : (
        <Text
          accessibilityLiveRegion="polite"
          style={notice.tone === "problem" ? styles.problem : styles.body}
        >
          {tShared(notice.message)}
        </Text>
      )}
      {reading?.unanswered.length ? (
        <Text style={styles.help}>{t`No answer from ${reading.unanswered.join(", ")}.`}</Text>
      ) : null}
      {reading?.refused.map((refusal) => (
        <Text key={refusal.name} style={styles.help}>
          {refusal.name}: {tShared(refusal.message)}
        </Text>
      ))}
      {reading?.computers.map((computer) => (
        <View key={computer.memberId} style={styles.box} testID="mobile-owner-devices-computer">
          <Text style={styles.boxTitle}>{computer.name}</Text>
          {computer.owners.length === 0 ? (
            <Text style={styles.help}>{t("No device is an owner of this computer yet.")}</Text>
          ) : null}
          {computer.owners.map((owner) => (
            <View key={owner.memberId} style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.body}>
                  {owner.memberId === props.selfMemberId
                    ? t`${owner.name} (this phone)`
                    : owner.name}
                </Text>
                <Text style={styles.help}>
                  {owner.requiresUnlock
                    ? t("Unlocks for each action here.")
                    : owner.windowActsAsPerson
                      ? t("Acts as you here, with no unlock. So does its desktop window.")
                      : t("Acts as you here, with no unlock.")}
                </Text>
              </View>
              <ThemeSwitch
                accessibilityLabel={t`Require an unlock on ${owner.name} for ${computer.name}`}
                disabled={busy}
                onValueChange={(required) => void change(computer.memberId, owner, required)}
                value={owner.requiresUnlock}
              />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
