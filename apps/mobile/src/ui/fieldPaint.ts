import { StyleSheet, type ViewStyle } from "react-native";
import { radii, type ThemeColors } from "../../design-system";

/**
 * The shape of everything a person types in, as on the desktop: a fill with no
 * line round it, whose edge comes with increased contrast. A search with its
 * icon inside wears it round both.
 */
export function fieldPaint(colors: ThemeColors): ViewStyle {
  return {
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.field,
  };
}
