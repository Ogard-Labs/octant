import { StyleSheet, View } from "react-native";
import { radii, typography, withAlpha } from "../../design-system";
import { Icon } from "./Icon";
import type { MobileIconName } from "./symbols";
import { Text } from "./Text";

/** The leading state on a pull request or issue page. List marks stay unfilled. */
export function ForgeStatePill(props: {
  readonly ink: string;
  readonly icon: MobileIconName;
  readonly label: string;
  readonly testID?: string;
}) {
  return (
    <View style={[styles.pill, { backgroundColor: withAlpha(props.ink, 0.14) }]}>
      <Icon name={props.icon} color={props.ink} size={14} />
      <Text style={[styles.word, { color: props.ink }]} testID={props.testID}>
        {props.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    maxWidth: "100%",
    minHeight: 24,
    paddingHorizontal: 9,
    paddingVertical: 2,
    gap: 4,
    borderRadius: radii.pill,
  },
  word: { fontSize: typography.meta.fontSize, fontWeight: "600", flexShrink: 1 },
});
