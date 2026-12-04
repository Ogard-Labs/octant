import type { MobileInboxRow } from "@octant/client-runtime";
import { useMemo, useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text, TextInput } from "../ui/Text";
import { radii, space, typography, useTheme, withAlpha } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { threadModeIcon, threadModeLabel } from "../inbox/threadRowPresentation";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { KeyboardPage } from "../ui/KeyboardRoom";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";
import { PointerHover } from "../ui/PointerHover";
import { goToHits, type GoToAction, type GoToHit } from "./goToHits";

export type { GoToAction } from "./goToHits";

/**
 * Go to anything (Command-K on a hardware keyboard): one field over the
 * workbench's actions and places and every listed thread, every typed word
 * required. Return opens the first answer.
 */
export function GoToAnything(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly actions: ReadonlyArray<GoToAction>;
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { rows, hostLabel } = useMobileThreads();
  const [query, setQuery] = useState("");
  const hits = useMemo(
    () => goToHits({ query, actions: props.actions, rows }),
    [props.actions, query, rows],
  );
  const close = () => {
    setQuery("");
    props.onClose();
  };
  // What was chosen runs once this window has gone: iOS drops a sheet asked
  // for while another window is still leaving.
  const pending = useRef<(() => void) | undefined>(undefined);
  const runPending = () => {
    const next = pending.current;
    pending.current = undefined;
    next?.();
  };
  const choose = (hit: GoToHit) => {
    pending.current =
      hit.kind === "action" ? hit.action.onPress : () => props.onOpenThread(hit.row);
    close();
    if (Platform.OS !== "ios") runPending();
  };
  const styles = useMemo(
    () =>
      StyleSheet.create({
        backdrop: {
          flex: 1,
          alignItems: "center",
          paddingTop: Math.max(insets.top + space.md, Math.min(96, Math.round(height * 0.12))),
          paddingBottom: Math.max(insets.bottom + space.md, space.md),
          paddingLeft: Math.max(space.lg, insets.left + space.md),
          paddingRight: Math.max(space.lg, insets.right + space.md),
        },
        dismiss: {
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: withAlpha(colors.shadow, 0.22),
        },
        card: { width: "100%", maxWidth: 560, maxHeight: "100%" },
        field: {
          height: 56,
          paddingHorizontal: 18,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        input: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.title.fontSize,
          padding: 0,
        },
        list: {
          maxHeight: Math.min(420, Math.max(160, height - insets.top - insets.bottom - 180)),
        },
        heading: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          paddingHorizontal: 18,
          paddingTop: space.sm,
          paddingBottom: 4,
        },
        hit: {
          minHeight: 46,
          marginHorizontal: 6,
          paddingHorizontal: 12,
          borderRadius: radii.sm,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        first: { backgroundColor: colors.selection },
        pressed: { backgroundColor: colors.controlHover },
        hitText: { flex: 1, minWidth: 0 },
        hitLabel: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        hitDetail: { color: colors.textTertiary, fontSize: typography.detail.fontSize },
        // The first hit stands on the selection fill, where the meta ink read 4.32:1.
        firstDetail: { color: colors.textSecondary },
        none: { color: colors.textSecondary, padding: 18, fontSize: typography.body.fontSize },
        foot: { height: 6 },
      }),
    [colors, height, insets.bottom, insets.left, insets.right, insets.top],
  );
  const firstThread = hits.findIndex((hit) => hit.kind === "thread");
  return (
    <Modal
      animationType="fade"
      onDismiss={runPending}
      onRequestClose={close}
      transparent
      visible={props.visible}
    >
      <KeyboardPage leaves={insets.bottom} style={styles.backdrop}>
        <Pressable
          accessibilityLabel={MOBILE_COPY.goToAnythingClose}
          onPress={close}
          style={styles.dismiss}
          testID="mobile-go-to-dismiss"
        />
        <LiquidGlassSurface radius={radii.lg} style={styles.card} testID="mobile-go-to">
          <View style={styles.field}>
            <Icon color={colors.textSecondary} name="search" size={20} />
            <TextInput
              accessibilityLabel={MOBILE_COPY.goToAnything}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              onChangeText={setQuery}
              onSubmitEditing={() => {
                const first = hits[0];
                if (first !== undefined) choose(first);
              }}
              placeholder={MOBILE_COPY.goToAnythingPlaceholder}
              placeholderTextColor={colors.textTertiary}
              returnKeyType="go"
              style={styles.input}
              testID="mobile-go-to-input"
              value={query}
            />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={styles.list}>
            {hits.length === 0 ? (
              <Text style={styles.none}>{MOBILE_COPY.goToAnythingNone}</Text>
            ) : null}
            {hits.map((hit, index) => {
              const label =
                hit.kind === "action" ? hit.action.label : formatScreenshotSafeLabel(hit.row.title);
              const detail =
                hit.kind === "action"
                  ? undefined
                  : `${hostLabel(hit.row.hostId)} · ${threadModeLabel(hit.row.mode)}`;
              const key =
                hit.kind === "action"
                  ? `action-${hit.action.id}`
                  : `thread-${hit.row.hostId}:${hit.row.mode}:${hit.row.threadId}`;
              return (
                <View key={key}>
                  {index === 0 && hit.kind === "action" ? (
                    <Text style={styles.heading}>{MOBILE_COPY.goToAnythingActions}</Text>
                  ) : null}
                  {index === firstThread ? (
                    <Text style={styles.heading}>{MOBILE_COPY.goToAnythingThreads}</Text>
                  ) : null}
                  <PointerHover effect="hover" radius={radii.sm}>
                    <Pressable
                      accessibilityLabel={detail === undefined ? label : `${label}, ${detail}`}
                      accessibilityRole="button"
                      onPress={() => choose(hit)}
                      style={({ pressed }) => [
                        styles.hit,
                        // Return opens it.
                        index === 0 ? styles.first : null,
                        pressed ? styles.pressed : null,
                      ]}
                      testID={`mobile-go-to-${key}`}
                    >
                      <Icon
                        color={colors.textSecondary}
                        name={
                          hit.kind === "action" ? hit.action.icon : threadModeIcon(hit.row.mode)
                        }
                        size={18}
                      />
                      <View style={styles.hitText}>
                        <Text numberOfLines={1} style={styles.hitLabel}>
                          {label}
                        </Text>
                        {detail === undefined ? null : (
                          <Text
                            numberOfLines={1}
                            style={[styles.hitDetail, index === 0 ? styles.firstDetail : null]}
                          >
                            {detail}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  </PointerHover>
                </View>
              );
            })}
            <View style={styles.foot} />
          </ScrollView>
        </LiquidGlassSurface>
      </KeyboardPage>
    </Modal>
  );
}
