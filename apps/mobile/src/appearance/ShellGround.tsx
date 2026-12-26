import type { ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { ScreenCanvas } from "../../design-system";
import { showsColumns } from "../navigation/columns";
import { useAppearance } from "./AppearanceContext";

/**
 * The ground behind the whole app. On a wide window it paints the chosen
 * background once, from the very top, behind the sidebar, the stage and the
 * right rail. On a phone each place paints its own, under its own bar, so this
 * one stays a plain page.
 *
 * It is the same element at every width. Drawn only on a wide window, it gave
 * the app under it a new parent when a foldable opened, a phone turned or an
 * iPad window was resized, and the whole app started again on its first screen.
 */
export function ShellGround(props: { readonly children: ReactNode }) {
  const { preferences } = useAppearance();
  const { width } = useWindowDimensions();
  const wide = showsColumns(width);
  return (
    <ScreenCanvas
      customImageUri={preferences.customImageUri}
      effect={preferences.effect}
      picture={wide ? preferences.picture : "plain"}
      root={wide}
      testID="mobile-shell-ground"
      veil="none"
    >
      {props.children}
    </ScreenCanvas>
  );
}
