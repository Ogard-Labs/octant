import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../design-system";
import { useTextScale } from "../ui/textSizes";

/**
 * Tiles in rows that fill the width they are given: as many as fit, all the
 * same size, down to two as the text grows, so a name never breaks inside a word.
 */
export function TileGrid(props: {
  /** The narrowest a tile may be at the normal text size. */
  readonly least: number;
  readonly children: (width: number) => ReactNode;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}) {
  const fontScale = useTextScale();
  const [room, setRoom] = useState(0);
  const least = props.least * Math.max(1, fontScale);
  const columns = Math.max(2, Math.floor((room + GAP) / (least + GAP)));
  const width = room === 0 ? least : Math.floor((room - GAP * (columns - 1)) / columns);
  return (
    <View
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="radiogroup"
      onLayout={(event) => setRoom(Math.floor(event.nativeEvent.layout.width))}
      style={styles.grid}
      testID={props.testID}
    >
      {props.children(width)}
    </View>
  );
}

const GAP = space.sm;
const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: GAP },
});
