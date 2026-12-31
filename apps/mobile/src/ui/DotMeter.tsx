import { useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../design-system";
import { withAlpha } from "../../design-system/tone";

// Larger than the desktop's, since every dot is a view of its own here.
const DOT = 3;
const PITCH = 5;
const ROWS = [0, PITCH] as const;

export interface DotMeterPart {
  readonly share: number;
  readonly color: string;
}

/** The ink of each column: the parts in their order, then the faint room left over. */
export function dotMeterColumns(
  columns: number,
  parts: ReadonlyArray<DotMeterPart>,
  rest: string,
): ReadonlyArray<string> {
  const share = Math.min(
    1,
    parts.reduce((sum, part) => sum + Math.max(0, part.share), 0),
  );
  // The smallest share still has a dot, and one short of the whole still lacks one.
  const filled =
    share === 0
      ? 0
      : share > 0.999
        ? columns
        : Math.min(columns - 1, Math.max(1, Math.round(share * columns)));
  const inks: string[] = [];
  let reached = 0;
  for (const part of parts) {
    if (part.share <= 0) continue;
    reached += part.share;
    const end = Math.max(inks.length + 1, Math.round((reached / share) * filled));
    while (inks.length < Math.min(end, filled)) inks.push(part.color);
  }
  while (inks.length < columns) inks.push(rest);
  return inks;
}

/** A share of something in dots. Decoration: the figure beside it says the share. */
export function DotMeter(props: {
  readonly parts: ReadonlyArray<DotMeterPart>;
  /** Left out, the meter takes the width it is given. */
  readonly width?: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const [measured, setMeasured] = useState(0);
  const width = props.width ?? measured;
  const columns = Math.max(0, Math.floor((width + PITCH - DOT) / PITCH));
  const inks = dotMeterColumns(columns, props.parts, withAlpha(colors.textTertiary, 0.34));
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={
        props.width === undefined
          ? (event) => setMeasured(Math.floor(event.nativeEvent.layout.width))
          : undefined
      }
      style={[styles.meter, props.width === undefined ? null : { width: props.width }, props.style]}
    >
      {ROWS.flatMap((top) =>
        inks.map((backgroundColor, column) => (
          <View
            key={`${top}-${column}`}
            style={[styles.dot, { top, left: column * PITCH, backgroundColor }]}
          />
        )),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  meter: { height: PITCH + DOT },
  dot: { position: "absolute", width: DOT, height: DOT },
});
