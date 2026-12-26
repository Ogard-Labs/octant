import { useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { resolveTerminalColorProjection } from "@octant/theme";
import { fonts, radii, space, typography, useTheme } from "../../design-system";
import { hapticSelect } from "../ui/haptics";
import { ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { TERMINAL_FONT_SIZE, useTextScale } from "../ui/textSizes";
import { useAppearance } from "./AppearanceContext";
import { CODE_TEXT_SIZES, INTERFACE_TEXT_SIZES } from "./AppearanceStore";
import { TEXT_SIZE_COPY } from "./textSizeCopy";

/**
 * Three sizes over the system's own: the interface, code and the terminal. Each
 * shows a line of its own kind at the size it has now.
 */
export function TextSizeSection() {
  const { colors, scheme } = useTheme();
  const { preferences, setGeneral } = useAppearance();
  const terminal = TERMINAL_FONT_SIZE * useTextScale("terminal");
  const { palette } = useMemo(
    () => resolveTerminalColorProjection({ mode: scheme, tokens: {} }),
    [scheme],
  );
  const code = {
    fontFamily: fonts.mono,
    fontSize: typography.detail.fontSize,
    lineHeight: typography.detail.lineHeight,
    color: colors.textPrimary,
  };
  return (
    <ListSection footer={TEXT_SIZE_COPY.help} title={TEXT_SIZE_COPY.title}>
      <SizeSetting
        label={TEXT_SIZE_COPY.interface}
        onChange={(interfaceTextSize) => setGeneral({ interfaceTextSize })}
        steps={INTERFACE_TEXT_SIZES}
        testID="mobile-text-size-interface"
        value={preferences.interfaceTextSize ?? 1}
      >
        <Text style={{ ...typography.body, color: colors.textPrimary }}>
          {TEXT_SIZE_COPY.interfaceSample}
        </Text>
      </SizeSetting>
      <SizeSetting
        ground={colors.surfaceSolid}
        label={TEXT_SIZE_COPY.code}
        onChange={(codeTextSize) => setGeneral({ codeTextSize })}
        steps={CODE_TEXT_SIZES}
        testID="mobile-text-size-code"
        value={preferences.codeTextSize ?? 1}
      >
        <Text style={code}>{TEXT_SIZE_COPY.codeSample}</Text>
      </SizeSetting>
      <SizeSetting
        ground={palette.background}
        label={TEXT_SIZE_COPY.terminal}
        last
        onChange={(terminalTextSize) => setGeneral({ terminalTextSize })}
        steps={CODE_TEXT_SIZES}
        testID="mobile-text-size-terminal"
        value={preferences.terminalTextSize ?? 1}
      >
        <Text
          allowFontScaling={false}
          style={{
            fontFamily: fonts.mono,
            fontSize: terminal,
            lineHeight: Math.ceil(terminal * 1.4),
            color: palette.foreground,
          }}
        >
          {TEXT_SIZE_COPY.terminalSample}
        </Text>
      </SizeSetting>
    </ListSection>
  );
}

function SizeSetting(props: {
  readonly label: string;
  readonly value: number;
  readonly steps: ReadonlyArray<number>;
  readonly onChange: (value: number) => void;
  /** The ground the sample's own kind of text stands on. */
  readonly ground?: string;
  readonly last?: boolean;
  readonly testID: string;
  readonly children: ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        setting: {
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: space.sm,
          borderBottomWidth: props.last === true ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: colors.hairline,
        },
        head: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
        label: { flexGrow: 1, color: colors.textPrimary, fontSize: typography.rowLabel.fontSize },
        controls: { flexDirection: "row", alignItems: "center", gap: space.xs },
        // The system stepper's capsule; the slop keeps each half a 44pt target.
        step: {
          width: 46,
          height: 32,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.control,
        },
        pressed: { backgroundColor: colors.controlPressed },
        disabled: { opacity: 0.35 },
        sign: { color: colors.textPrimary, fontSize: typography.title.fontSize, fontWeight: "400" },
        value: {
          minWidth: 52,
          textAlign: "center",
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          fontVariant: ["tabular-nums"],
        },
        reset: {
          minHeight: 44,
          minWidth: 44,
          marginRight: space.sm,
          alignItems: "center",
          justifyContent: "center",
        },
        resetLabel: { color: colors.accent, fontSize: typography.detail.fontSize },
        sample: {
          padding: props.ground === undefined ? 0 : space.sm,
          borderRadius: radii.md,
          borderWidth: props.ground === undefined ? 0 : StyleSheet.hairlineWidth,
          borderColor: colors.hairlineStrong,
          backgroundColor: props.ground,
          // A letter at the edge of bare text reaches a little past it.
          overflow: props.ground === undefined ? "visible" : "hidden",
        },
      }),
    [colors, props.ground, props.last],
  );
  const at = props.steps.indexOf(props.value);
  const choose = (value: number | undefined) => {
    if (value === undefined || value === props.value) return;
    hapticSelect();
    props.onChange(value);
  };
  const step = (by: -1 | 1) => {
    const next = props.steps[at + by];
    return (
      <Pressable
        accessibilityLabel={
          by < 0 ? TEXT_SIZE_COPY.smaller(props.label) : TEXT_SIZE_COPY.larger(props.label)
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: next === undefined }}
        disabled={next === undefined}
        hitSlop={6}
        onPress={() => choose(next)}
        style={({ pressed }) => [
          styles.step,
          next === undefined ? styles.disabled : pressed ? styles.pressed : null,
        ]}
        testID={`${props.testID}-${by < 0 ? "smaller" : "larger"}`}
      >
        <Text maxFontSizeMultiplier={1.4} style={styles.sign}>
          {by < 0 ? "−" : "+"}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.setting} testID={props.testID}>
      <View style={styles.head}>
        <Text style={styles.label}>{props.label}</Text>
        <View style={styles.controls}>
          {props.value === 1 ? null : (
            <Pressable
              accessibilityLabel={TEXT_SIZE_COPY.resetKind(props.label)}
              accessibilityRole="button"
              onPress={() => choose(1)}
              style={styles.reset}
              testID={`${props.testID}-reset`}
            >
              <Text maxFontSizeMultiplier={1.4} style={styles.resetLabel}>
                {TEXT_SIZE_COPY.reset}
              </Text>
            </Pressable>
          )}
          {step(-1)}
          <Text
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            accessibilityLabel={props.label}
            accessibilityRole="adjustable"
            accessibilityValue={{ text: TEXT_SIZE_COPY.value(props.value) }}
            maxFontSizeMultiplier={1.4}
            onAccessibilityAction={({ nativeEvent }) =>
              choose(props.steps[at + (nativeEvent.actionName === "increment" ? 1 : -1)])
            }
            style={styles.value}
            testID={`${props.testID}-value`}
          >
            {TEXT_SIZE_COPY.value(props.value)}
          </Text>
          {step(1)}
        </View>
      </View>
      <View style={styles.sample}>{props.children}</View>
    </View>
  );
}
