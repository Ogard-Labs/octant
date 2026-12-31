import { StyleSheet, View } from "react-native";
import { typography } from "../../design-system";
import { Icon } from "./Icon";
import type { DrawnIconName } from "./symbols";
import { Text } from "./Text";

/** The leading state on a pull request or issue page: its mark and its word, with nothing round them. */
export function ForgeStatePill(props: {
  readonly ink: string;
  readonly icon: DrawnIconName;
  readonly label: string;
  readonly testID?: string;
}) {
  return (
    <View style={styles.state}>
      <Icon name={props.icon} color={props.ink} size={14} />
      <Text style={[styles.word, { color: props.ink }]} testID={props.testID}>
        {props.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  state: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    minHeight: 24,
    gap: 4,
  },
  word: { fontSize: typography.detail.fontSize, fontWeight: "600", flexShrink: 1 },
});
