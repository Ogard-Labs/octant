import { useMemo } from "react";
import { Pressable, StyleSheet } from "react-native";
import { Text } from "../ui/Text";
import { MOBILE_COPY } from "../copy";
import { typography, useTheme, withAlpha } from "../../design-system";
import { LiquidGlassSurface } from "../ui/LiquidGlassSurface";

/**
 * The search a list is narrowed by, in the list itself, as Pull requests
 * shows it. The search field is a round button on Liquid Glass and on the
 * web, and a list that keeps its search across a fold opens with that button
 * closed, so without this the list was narrowed with nothing saying by what.
 */
export function SearchPill(props: {
  readonly search: string;
  readonly onClear: () => void;
  readonly testID: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        pressable: { alignSelf: "flex-start" },
        pill: {
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 13,
        },
        label: { maxWidth: 160, color: colors.textPrimary, fontSize: typography.body.fontSize },
      }),
    [colors],
  );
  const search = props.search.trim();
  if (search.length === 0) return null;
  return (
    <Pressable
      accessibilityLabel={`${MOBILE_COPY.clearSearch} ${search}`}
      accessibilityRole="button"
      onPress={props.onClear}
      style={styles.pressable}
      testID={props.testID}
    >
      <LiquidGlassSurface
        contentStyle={styles.pill}
        interactive
        radius={17}
        tintColor={withAlpha(colors.accent, 0.14)}
      >
        <Text numberOfLines={1} style={styles.label}>
          {`“${search}” ×`}
        </Text>
      </LiquidGlassSurface>
    </Pressable>
  );
}
