import { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";
import {
  clearMobileThreadExternalContent,
  type MobileRemoteTransport,
  type ThreadExternalContentClearOutcome,
  type ThreadExternalContentState,
} from "@octant/client-runtime";
import type { ThreadRoute } from "@octant/contracts";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { spokenLocale, t, tShared } from "../language/translate";

export interface OutsideContentReviewSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: ThreadRoute | undefined;
  readonly threadId: string | undefined;
  readonly state: ThreadExternalContentState | undefined;
  readonly actsAsHostPerson: boolean;
  readonly watchingOnly: boolean;
  readonly onUpdated: (state: ThreadExternalContentState) => void;
}

const CLEAR_REFUSAL_MESSAGE: Readonly<
  Record<Extract<ThreadExternalContentClearOutcome, { readonly kind: "refused" }>["reason"], string>
> = {
  unauthorized: t("Only the computer's own person can clear the outside-content mark."),
  "thread-unavailable": t("The thread could not be reached on this computer."),
  "turn-active": t("Wait for the running turn to finish before clearing."),
  "turn-unconfirmed": t("The computer is still checking whether a turn is running. Try again."),
  stale: t(
    "New outside content was read since you opened this list. Review the updated sources first.",
  ),
};

/**
 * Shows every outside-content source the thread ingested since its last clear
 * and lets the computer's own person clear the mark against the exact version
 * reviewed (`POST /api/thread-external-content`).
 */
export function OutsideContentReviewSheet(props: OutsideContentReviewSheetProps) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();

  const styles = useMemo(
    () =>
      StyleSheet.create({
        body: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          gap: mobileSpacing.sm,
        },
        lead: {
          ...mobileTypography.detail,
          color: colors.textSecondary,
        },
        list: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: radii.md,
          backgroundColor: colors.surfaceSolid,
          overflow: "hidden",
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
        },
        rowDivided: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
        },
        rowText: { flex: 1, gap: 2 },
        sourceLabel: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        sourceMeta: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        clearButton: {
          minHeight: 44,
          borderRadius: radii.sm,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: mobileSpacing.md,
          backgroundColor: colors.proceedFill,
          marginTop: mobileSpacing.xs,
        },
        clearButtonDisabled: { opacity: 0.5 },
        clearLabel: {
          ...mobileTypography.detail,
          fontWeight: "600",
          color: colors.proceedLabel,
        },
        note: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
      }),
    [colors],
  );

  const state = props.state;
  const canClear =
    state !== undefined &&
    state.externalContentIngested &&
    props.actsAsHostPerson &&
    !props.watchingOnly &&
    props.transport !== undefined &&
    props.mode !== undefined &&
    props.threadId !== undefined;

  const performClear = async () => {
    if (
      !canClear ||
      state === undefined ||
      props.transport === undefined ||
      props.mode === undefined ||
      props.threadId === undefined ||
      busy
    ) {
      return;
    }
    setBusy(true);
    setNote(undefined);
    try {
      const outcome = await clearMobileThreadExternalContent({
        transport: props.transport,
        mode: props.mode,
        threadId: props.threadId,
        expectedVersion: state.version,
      });
      if (outcome.kind === "cleared" || outcome.kind === "already-clear") {
        props.onUpdated(outcome.state);
        props.onClose();
        return;
      }
      if (outcome.state !== undefined) {
        props.onUpdated(outcome.state);
      }
      setNote(CLEAR_REFUSAL_MESSAGE[outcome.reason]);
    } finally {
      setBusy(false);
    }
  };

  const confirmClear = () => {
    if (!canClear || busy) return;
    Alert.alert(
      t("Clear outside-content mark?"),
      t(
        "Only clear this if you have reviewed the thread and trust what it read. Tools and network requests will return to normal rules for this thread.",
      ),
      [
        { text: t("Cancel"), style: "cancel" },
        { text: t("Clear mark"), style: "destructive", onPress: () => void performClear() },
      ],
    );
  };

  return (
    <BottomSheet onClose={props.onClose} title={t("Outside content")} visible={props.visible}>
      <View style={styles.body} testID="mobile-outside-content-sheet">
        <Text style={styles.lead}>
          {state?.externalContentIngested === true
            ? t(
                "This thread read content from outside Octant. Sensitive actions and network tools stay on tighter approval rules while this mark is active.",
              )
            : t("This thread has no active outside-content mark.")}
        </Text>
        {state !== undefined && state.sources.length > 0 ? (
          <View style={styles.list}>
            {state.sources.map((source, index) => (
              <View
                key={`${source.sourceLabel}:${index}`}
                style={[styles.row, index > 0 ? styles.rowDivided : null]}
              >
                <Icon color={colors.textSecondary} name="enter-outline" size={16} />
                <View style={styles.rowText}>
                  <Text style={styles.sourceLabel}>{source.sourceLabel}</Text>
                  <Text style={styles.sourceMeta}>
                    {source.ingestionCount === 1
                      ? t("Read once")
                      : t`Read ${String(source.ingestionCount)} times`}
                    {source.lastIngestedAt === undefined
                      ? ""
                      : ` · ${new Date(source.lastIngestedAt).toLocaleString(spokenLocale())}`}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        ) : state?.externalContentIngested === true ? (
          <Text style={styles.note}>
            {t("No named source was recorded; the computer keeps the mark active until cleared.")}
          </Text>
        ) : null}
        {canClear ? (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={confirmClear}
            style={[styles.clearButton, busy ? styles.clearButtonDisabled : null]}
            testID="mobile-outside-content-clear"
          >
            <Text style={styles.clearLabel}>
              {busy ? t("Clearing…") : t("Clear outside-content mark")}
            </Text>
          </Pressable>
        ) : state?.externalContentIngested === true ? (
          <Text style={styles.note}>
            {t("Only the computer's own person can clear this mark.")}
          </Text>
        ) : null}
        {note === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={styles.note}
            testID="mobile-outside-content-note"
          >
            {tShared(note)}
          </Text>
        )}
      </View>
    </BottomSheet>
  );
}
