import { StyleSheet, View, type ViewProps } from "react-native";
import { useTheme } from "../../design-system";
import { CARD_FLOAT } from "../../design-system/materials";
import { OwnGround } from "../../design-system/theme";

/**
 * A card that asks and the bars beside it: the message box's tint, edge and
 * shadow, so a thread's foot is one material. Opaque, since the transcript
 * passes behind it. With increased contrast it has the strong line and lies
 * flat.
 */
export function FootCard({ children, style, ...props }: ViewProps) {
  const { colors, increasedContrast, scheme } = useTheme();
  return (
    <View
      {...props}
      style={[
        style,
        {
          backgroundColor: colors.decision,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.glassStroke,
        },
        increasedContrast ? null : { boxShadow: CARD_FLOAT[scheme] },
      ]}
    >
      <OwnGround>{children}</OwnGround>
    </View>
  );
}
