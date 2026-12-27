import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ASCII_MIN_CELL } from "@octant/domain/ascii-print";
import {
  EFFECT_MAX,
  EFFECT_MIN,
  radii,
  space,
  typography,
  useTheme,
  type GroundEffect,
} from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { withinSentence } from "../language/translate";
import { Text } from "../ui/Text";
import { EFFECT_OPTIONS, effectOfKind } from "./lookOptions";

/** How the background is printed: the effects, and the dials of the one in use. */
export function EffectControls(props: {
  readonly effect: GroundEffect;
  readonly onChange: (effect: GroundEffect) => void;
  /** Starts the test ID of every part, as in `<prefix>-effect-dither`. */
  readonly testIDPrefix: string;
}) {
  const { effect, onChange, testIDPrefix } = props;
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, padding: 12 },
        chip: {
          minHeight: 44,
          justifyContent: "center",
          paddingHorizontal: space.md,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
        },
        label: { fontSize: typography.detail.fontSize, fontWeight: "500" },
        pressed: { opacity: 0.72 },
      }),
    [],
  );
  return (
    <>
      <View
        accessibilityRole="radiogroup"
        style={styles.chips}
        testID={`${testIDPrefix}-effect-row`}
      >
        {EFFECT_OPTIONS.map((option) => {
          const selected = effect.kind === option.id;
          return (
            <Pressable
              accessibilityLabel={option.label}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              key={option.id}
              onPress={() => onChange(effectOfKind(effect, option.id))}
              style={({ pressed }) => [
                styles.chip,
                {
                  borderColor: selected ? colors.accent : colors.hairline,
                  backgroundColor: selected ? colors.accent : colors.control,
                },
                pressed ? styles.pressed : null,
              ]}
              testID={`${testIDPrefix}-effect-${option.id}`}
            >
              <Text
                style={[
                  styles.label,
                  { color: selected ? colors.accentForeground : colors.textPrimary },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {effect.kind === "none" ? null : (
        <Dial
          label={MOBILE_COPY.backgroundPixelSize}
          min={effect.kind === "ascii" ? ASCII_MIN_CELL : EFFECT_MIN}
          onChange={(cell) => onChange({ ...effect, cell })}
          testID={`${testIDPrefix}-dial-cell`}
          value={effect.cell}
        />
      )}
      {effect.kind === "dither" ? (
        <Dial
          label={MOBILE_COPY.backgroundColours}
          min={EFFECT_MIN}
          onChange={(levels) => onChange({ ...effect, levels })}
          testID={`${testIDPrefix}-dial-levels`}
          value={effect.levels}
        />
      ) : null}
    </>
  );
}

/** A whole-number dial on the desktop's 2..16 range, with 44pt steppers. */
function Dial(props: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly onChange: (value: number) => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          minHeight: 46,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.hairline,
        },
        label: { flexShrink: 1, color: colors.textPrimary, fontSize: typography.rowLabel.fontSize },
        controls: { flexDirection: "row", alignItems: "center", gap: space.sm },
        // The system stepper: a 32pt-tall control-fill capsule; the slop
        // keeps each half a 44pt target.
        button: {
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
          minWidth: 32,
          textAlign: "center",
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
        },
      }),
    [colors],
  );
  const step = (by: -1 | 1) => {
    const less = by < 0;
    const disabled = less ? props.value <= props.min : props.value >= EFFECT_MAX;
    return (
      <Pressable
        accessibilityLabel={`${less ? MOBILE_COPY.backgroundDialLess : MOBILE_COPY.backgroundDialMore} ${withinSentence(props.label)}`}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={6}
        onPress={() => props.onChange(props.value + by)}
        style={({ pressed }) => [
          styles.button,
          disabled ? styles.disabled : pressed ? styles.pressed : null,
        ]}
        testID={`${props.testID}-${less ? "less" : "more"}`}
      >
        <Text maxFontSizeMultiplier={1.4} style={styles.sign}>
          {less ? "−" : "+"}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.row} testID={props.testID}>
      <Text style={styles.label}>{props.label}</Text>
      <View style={styles.controls}>
        {step(-1)}
        <Text
          accessibilityLabel={props.label}
          accessibilityRole="adjustable"
          accessibilityValue={{ min: props.min, max: EFFECT_MAX, now: props.value }}
          style={styles.value}
          testID={`${props.testID}-value`}
        >
          {props.value}
        </Text>
        {step(1)}
      </View>
    </View>
  );
}
