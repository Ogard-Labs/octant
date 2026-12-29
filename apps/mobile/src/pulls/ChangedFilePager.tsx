import { useMemo, type ReactNode } from "react";
import {
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { ToolbarButton } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { t } from "../language/translate";

export function ChangedFilePager(props: {
  readonly files: ReadonlyArray<{ readonly path: string }>;
  readonly path: string;
  readonly onOpen: (path: string) => void;
  readonly onBack: () => void;
  readonly backLabel: string;
  readonly backTestID: string;
  readonly editing?: boolean;
  readonly focus?: { readonly active: boolean; readonly toggle: () => void };
  readonly style: StyleProp<ViewStyle>;
  readonly children: ReactNode;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const { files, path, editing, onOpen } = props;
  const index = files.findIndex((file) => file.path === path);
  const previous = editing ? undefined : files[index - 1]?.path;
  const next = editing || index < 0 ? undefined : files[index + 1]?.path;
  const swipe = useMemo(
    () =>
      PanResponder.create({
        // Keep vertical scrolling, taps on lines and the system's back edge.
        onMoveShouldSetPanResponderCapture: (_, { dx, dy, moveX, numberActiveTouches }) =>
          numberActiveTouches === 1 &&
          moveX - dx > 24 &&
          Math.abs(dx) > 16 &&
          Math.abs(dx) > 2 * Math.abs(dy) &&
          (dx < 0 ? next : previous) !== undefined,
        onPanResponderRelease: (_, { dx, dy }) => {
          if (Math.abs(dx) < 48 || Math.abs(dx) <= 2 * Math.abs(dy)) return;
          const destination = dx < 0 ? next : previous;
          if (destination !== undefined) onOpen(destination);
        },
      }),
    [next, previous, onOpen],
  );
  return (
    <View {...swipe.panHandlers} style={props.style} testID={props.testID}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          disabled={editing === true}
          onPress={props.onBack}
          style={styles.back}
          testID={props.backTestID}
        >
          <Text style={[styles.label, { color: editing ? colors.textTertiary : colors.accent }]}>
            {props.backLabel}
          </Text>
        </Pressable>
        {props.focus ? (
          <ToolbarButton
            accessibilityLabel={props.focus.active ? t("Exit file focus") : t("Focus on file")}
            icon={props.focus.active ? "contract-outline" : "expand-outline"}
            onPress={props.focus.toggle}
            testID="mobile-pr-file-focus"
          />
        ) : null}
        {files.length > 1 && index >= 0 ? (
          <View style={styles.steps}>
            <ToolbarButton
              accessibilityLabel={t("Previous changed file")}
              disabled={previous === undefined}
              icon="chevron-back"
              onPress={() => {
                if (previous !== undefined) onOpen(previous);
              }}
              testID="mobile-pr-file-previous"
            />
            <Text
              accessibilityLabel={t`File ${index + 1} of ${files.length}, ${path}`}
              accessibilityLiveRegion="polite"
              style={[styles.position, { color: colors.textSecondary }]}
              testID="mobile-pr-file-position"
            >{t`${index + 1} of ${files.length}`}</Text>
            <ToolbarButton
              accessibilityLabel={t("Next changed file")}
              disabled={next === undefined}
              icon="chevron-forward"
              onPress={() => {
                if (next !== undefined) onOpen(next);
              }}
              testID="mobile-pr-file-next"
            />
          </View>
        ) : null}
      </View>
      {props.children}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingHorizontal: space.md,
  },
  back: { minHeight: 48, justifyContent: "center" },
  label: { fontSize: typography.detail.fontSize, fontWeight: "600" },
  steps: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48 },
  position: { fontSize: typography.detail.fontSize, fontVariant: ["tabular-nums"] },
});
