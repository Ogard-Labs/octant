import { useMemo } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { MOBILE_COPY } from "../copy";
import { radii, typography, useTheme } from "../../design-system";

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
        pill: {
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          paddingHorizontal: 13,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.accent,
          backgroundColor: colors.control,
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
      style={styles.pill}
      testID={props.testID}
    >
      <Text numberOfLines={1} style={styles.label}>
        {`“${search}” ×`}
      </Text>
    </Pressable>
  );
}
