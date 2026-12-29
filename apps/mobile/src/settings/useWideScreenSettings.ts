import { Dimensions, Platform, useWindowDimensions } from "react-native";
import { showsColumns } from "../navigation/columns";

/**
 * A foldable can open into columns. A tablet in a narrow window still has
 * its keyboard and wide-screen controls when it returns to full width.
 */
export function useWideScreenSettings(): boolean {
  const window = useWindowDimensions();
  const screen = Dimensions.get("screen");
  return (
    showsColumns(window.width) ||
    showsColumns(Math.min(screen.width, screen.height)) ||
    (Platform.OS === "ios" && Platform.isPad)
  );
}
