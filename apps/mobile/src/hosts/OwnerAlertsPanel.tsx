import { OwnerPosturePanel } from "./OwnerPosturePanel";
import { OwnerApprovalPanel } from "./OwnerApprovalPanel";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import {
  ownerActionNotice,
  readOwnerAlerts,
  runOwnerAlertAction,
  type OwnerActionNotice,
  type OwnerAlertAction,
  type OwnerAlertReading,
  type OwnerAlertRow,
  type OwnerSpoke,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { mobilePinnedListenerTransport } from "../runtime/mobilePinnedListenerTransport";
import { fonts, useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import type { GuestHubStore } from "./hubGuestFlow";
import { OwnerDevicesPanel } from "./OwnerDevicesPanel";
import {
  ownerAlertComputersAmong,
  ownerComputersOf,
  ownerSpokesAmong,
  type OwnerComputer,
} from "./ownerFlow";
import type { PhoneUnlockKey } from "./ownerUnlockKey";
import { t, tShared } from "../language/translate";

export interface OwnerAlertsPanelProps {
  readonly guestHubStore: GuestHubStore;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly unlockKey: PhoneUnlockKey;
  /** Changes when Settings regains focus or hosts update, so owner standing re-evaluates. */
  readonly refreshKey?: string | number | undefined;
}

const ACTION_LABEL: Readonly<Record<OwnerAlertAction, string>> = {
  confirm: t("Confirm"),
  remove: t("Remove"),
  dismiss: t("Dismiss"),
};

const ACTION_DONE: Readonly<Record<OwnerAlertAction, string>> = {
  confirm: t("Confirmed. The member can now act on that computer."),
  remove: t("Removed from that computer. Check the hub too."),
  dismiss: t("Dismissed."),
};

/**
 * New-member alerts raised by the computers on the hub this phone is an owner
 * of. Each action asks for the unlock first; nothing changes without it.
 */
export function OwnerAlertsPanel(props: OwnerAlertsPanelProps) {
  const { colors } = useTheme();
  const [computers, setComputers] = useState<ReadonlyArray<OwnerComputer>>([]);
  const [selfMemberId, setSelfMemberId] = useState<string>();
  const [spokes, setSpokes] = useState<ReadonlyArray<OwnerSpoke>>([]);
  const [alertComputers, setAlertComputers] = useState<ReadonlyArray<OwnerSpoke>>([]);
  const [reading, setReading] = useState<OwnerAlertReading>();
  const [notice, setNotice] = useState<OwnerActionNotice>();
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const operation = ++generation.current;
    setBusy(true);
    try {
      const state = await props.guestHubStore.load();
      const reached =
        state === undefined
          ? []
          : await ownerComputersOf({
              state,
              deviceKeyStore: props.deviceKeyStore,
              transport: mobilePinnedListenerTransport,
              unlockKey: props.unlockKey,
            });
      const owned = ownerSpokesAmong(reached);
      const alerted = ownerAlertComputersAmong(reached);
      const nextReading = alerted.length === 0 ? undefined : await readOwnerAlerts(alerted);
      if (operation !== generation.current) return;
      setComputers(reached);
      setSelfMemberId(state?.record.selfMemberId);
      setSpokes(owned);
      setAlertComputers(alerted);
      setReading(nextReading);
    } catch {
      if (operation !== generation.current) return;
      setNotice({ tone: "problem", message: t("Couldn't read the alerts. Try again.") });
    } finally {
      if (operation === generation.current) setBusy(false);
    }
  }, [props.deviceKeyStore, props.guestHubStore, props.unlockKey]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load, props.refreshKey]);

  const act = async (row: OwnerAlertRow, action: OwnerAlertAction) => {
    const spoke = alertComputers.find((entry) => entry.memberId === row.spoke.memberId);
    if (spoke === undefined) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await runOwnerAlertAction(spoke, row, action);
      setNotice(ownerActionNotice(result, ACTION_DONE[action]));
    } catch {
      setNotice({ tone: "problem", message: t("Nothing changed. Try again.") });
    } finally {
      setBusy(false);
    }
    await load();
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
        body: { color: colors.textSecondary },
        mono: {
          color: colors.textSecondary,
          fontFamily: fonts.mono,
          fontSize: mobileTypography.micro.fontSize,
        },
        actions: { flexDirection: "row", gap: mobileSpacing.sm, flexWrap: "wrap" },
        button: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.accent,
          paddingVertical: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          alignItems: "center",
          borderRadius: mobileRadii.pill,
        },
        buttonLabel: { color: colors.accent, fontWeight: "500" },
        problem: { color: colors.danger },
      }),
    [colors],
  );

  if (computers.length === 0 && spokes.length === 0 && notice === undefined) return null;

  return (
    <View style={styles.panel} testID="mobile-owner-alerts">
      <OwnerDevicesPanel
        computers={computers}
        {...(selfMemberId === undefined ? {} : { selfMemberId })}
      />
      <OwnerPosturePanel spokes={spokes} />
      <OwnerApprovalPanel spokes={spokes} />
      {spokes.length > 0 ||
      (reading?.rows.length ?? 0) > 0 ||
      (reading?.unanswered.length ?? 0) > 0 ? (
        <>
          <Text style={styles.title}>{t("Owner alerts")}</Text>
          <Text style={styles.help}>
            {t(
              "A computer raises an alert when a newer roster adds a member. If you did not add it, tap Remove, then check the hub. Every action asks for your unlock first.",
            )}
          </Text>
          {busy ? <ActivityIndicator color={colors.accent} /> : null}
          {notice === undefined ? null : (
            <Text style={notice.tone === "problem" ? styles.problem : styles.body}>
              {tShared(notice.message)}
            </Text>
          )}
          {reading?.unanswered.length ? (
            <Text style={styles.help}>{t`No answer from ${reading.unanswered.join(", ")}.`}</Text>
          ) : null}
          {reading !== undefined && reading.rows.length === 0 && !busy ? (
            <Text style={styles.body} testID="mobile-owner-alerts-empty">
              {t("No new members to look at.")}
            </Text>
          ) : null}
          {reading?.rows.map((row) => (
            <View
              key={`${row.spoke.memberId}:${String(row.member.memberId)}`}
              style={styles.box}
              testID="mobile-owner-alert"
            >
              <Text style={styles.boxTitle}>{t`${row.member.name} joined ${row.spoke.name}`}</Text>
              <Text style={styles.mono} selectable>
                {row.member.identityKeyFingerprint}
              </Text>
              <View style={styles.actions}>
                {(["remove", "confirm", "dismiss"] as const)
                  .filter((action) => (action === "confirm" ? row.held : row.alert !== undefined))
                  .map((action) => (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      key={action}
                      onPress={() => void act(row, action)}
                      style={styles.button}
                      testID={`mobile-owner-alert-${action}`}
                    >
                      <Text style={styles.buttonLabel}>{ACTION_LABEL[action]}</Text>
                    </Pressable>
                  ))}
              </View>
            </View>
          ))}
        </>
      ) : notice === undefined ? null : (
        <Text style={notice.tone === "problem" ? styles.problem : styles.body}>
          {tShared(notice.message)}
        </Text>
      )}
    </View>
  );
}
