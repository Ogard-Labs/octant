import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./Text";
import { radii, space, typography, useTheme } from "../../design-system";

export interface SegmentedControlProps<Id extends string> {
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly label: string;
    readonly spoken?: string;
  }>;
  readonly selected: Id;
  readonly onSelect: (id: Id) => void;
  readonly testID?: string;
  readonly optionTestID?: (id: Id) => string;
}

/** One track, the chosen segment lit, where the system has no control of its own. */
export function SegmentedControl<Id extends string>(props: SegmentedControlProps<Id>) {
  const { colors, increasedContrast, scheme, surfaceStyle } = useTheme();
  const glass = surfaceStyle === "glass";
  const styles = useMemo(
    () =>
      StyleSheet.create({
        track: {
          flexDirection: "row",
          padding: 2,
          borderRadius: radii.sm,
          backgroundColor: glass ? colors.glassFillThin : colors.control,
        },
        segment: {
          flex: 1,
          minHeight: 30,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.sm,
          paddingVertical: 4,
          borderRadius: radii.sm - 2,
        },
        selected: {
          backgroundColor: glass
            ? colors.glassThumb
            : scheme === "dark"
              ? colors.controlPressed
              : colors.surfaceElevatedSolid,
          ...(increasedContrast
            ? { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.hairlineStrong }
            : null),
        },
        label: { fontSize: typography.detail.fontSize, color: colors.textSecondary },
        labelSelected: { color: colors.textStrong, fontWeight: "600" },
      }),
    [colors, glass, increasedContrast, scheme],
  );
  return (
    <View accessibilityRole="tablist" style={styles.track} testID={props.testID}>
      {props.options.map((option) => {
        const selected = option.id === props.selected;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel={option.spoken ?? option.label}
            accessibilityState={{ selected }}
            hitSlop={{ top: 7, bottom: 7 }}
            key={option.id}
            onPress={() => props.onSelect(option.id)}
            style={[styles.segment, selected ? styles.selected : null]}
            testID={props.optionTestID?.(option.id)}
          >
            <Text numberOfLines={1} style={[styles.label, selected ? styles.labelSelected : null]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
