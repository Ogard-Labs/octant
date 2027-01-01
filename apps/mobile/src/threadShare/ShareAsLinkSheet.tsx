import { useEffect, useState } from "react";
import { AccessibilityInfo, ScrollView, StyleSheet, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { shareMobileThreadSnapshot } from "@octant/client-runtime/thread-export-client";
import { decodeThreadExportRequest } from "@octant/contracts";
import type { MovedThreadReference } from "@octant/contracts";
import { space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { BottomSheet } from "../ui/BottomSheet";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { THREAD_SHARE_COPY } from "./threadShareCopy";
import { tShared } from "../language/translate";

/**
 * Asks before the thread's computer makes a private Canvas copy of it, then
 * hands the Canvas over: the public link is made there, under that screen's
 * own review and approval. Nothing here publishes anything.
 */
export function ShareAsLinkSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly host: string;
  readonly thread: MovedThreadReference;
  readonly transport: MobileRemoteTransport;
  readonly onReady: (canvasId: string) => void;
}) {
  const { colors } = useTheme("sheet");
  const { host, thread, transport, visible } = props;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (visible) setNotice(undefined);
  }, [visible]);
  const make = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    let failure: string;
    try {
      const made = await shareMobileThreadSnapshot(transport, decodeThreadExportRequest(thread));
      if (typeof made === "object" && made.kind === "accepted") {
        hapticSuccess();
        AccessibilityInfo.announceForAccessibility(THREAD_SHARE_COPY.linkReady);
        props.onReady(String(made.card.canvasId));
        return;
      }
      failure =
        made === "update-host"
          ? THREAD_SHARE_COPY.linkUpdateHost(host)
          : made === "not-allowed"
            ? THREAD_SHARE_COPY.linkNotAllowed(host)
            : made.message;
    } catch {
      failure = THREAD_SHARE_COPY.linkFailed;
    } finally {
      setBusy(false);
    }
    hapticFailure();
    AccessibilityInfo.announceForAccessibility(tShared(failure));
    setNotice(failure);
  };
  const steps = THREAD_SHARE_COPY.linkSteps(MOBILE_COPY.canvasPublicLinkCreate);
  return (
    <BottomSheet
      dismissible={!busy}
      onClose={props.onClose}
      size="fitted"
      testID="mobile-share-as-link"
      title={THREAD_SHARE_COPY.linkTitle}
      visible={visible}
    >
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.text, { color: colors.textPrimary }]}>
          {THREAD_SHARE_COPY.linkLead(host)}
        </Text>
        {steps.map((step, index) => (
          <View key={step} style={styles.step}>
            <Text style={[styles.text, { color: colors.textSecondary }]}>{index + 1}.</Text>
            <Text style={[styles.text, styles.fill, { color: colors.textSecondary }]}>{step}</Text>
          </View>
        ))}
        {notice === undefined ? null : (
          <Text
            accessibilityRole="alert"
            style={[styles.text, { color: colors.textPrimary }]}
            testID="mobile-share-as-link-notice"
          >
            {tShared(notice)}
          </Text>
        )}
        <View style={styles.actions}>
          <ToolButton
            disabled={busy}
            label={THREAD_SHARE_COPY.cancel}
            onPress={props.onClose}
            testID="mobile-share-as-link-cancel"
          />
          <ToolButton
            busy={busy}
            label={busy ? THREAD_SHARE_COPY.linkWorking : THREAD_SHARE_COPY.linkConfirm}
            onPress={() => void make()}
            primary
            testID="mobile-share-as-link-confirm"
          />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.md, gap: space.sm },
  text: { ...typography.body },
  fill: { flex: 1 },
  step: { flexDirection: "row", gap: space.sm },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: space.sm,
    marginTop: space.sm,
  },
});
