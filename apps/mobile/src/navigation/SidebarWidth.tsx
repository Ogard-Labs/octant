import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { radii, useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { sidebarLayout, SIDEBAR_MIN } from "./columns";

export function useSidebarWidth(width: number, taken: number) {
  const { preferences, setNavigation } = useAppearance();
  const [drag, setDrag] = useState<number>();
  const layout = sidebarLayout(width, taken, drag ?? preferences.navigation?.sidebarWidth);
  return {
    ...layout,
    preview: setDrag,
    commit: (desired: number) => {
      setDrag(undefined);
      const next = sidebarLayout(width, taken, desired).width;
      if (next !== sidebarLayout(width, taken, preferences.navigation?.sidebarWidth).width) {
        setNavigation({ ...preferences.navigation, sidebarWidth: next });
      }
    },
  };
}

export type SidebarWidth = ReturnType<typeof useSidebarWidth>;

/**
 * A grip in the sidebar header keeps drag gestures clear of swipeable rows. It
 * is drawn as a bar to pull: the arrows it had mean a handoff elsewhere here.
 */
export function SidebarGrip({ sidebar }: { readonly sidebar: SidebarWidth }) {
  const { colors } = useTheme();
  const start = useRef(0);
  const [held, setHeld] = useState(false);
  if (sidebar.max <= SIDEBAR_MIN) return null;
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Sidebar width"
      accessibilityHint="Drag left or right to resize the sidebar"
      accessibilityValue={{ min: SIDEBAR_MIN, max: sidebar.max, now: sidebar.width }}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={sidebar.max}
      aria-valuenow={sidebar.width}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === "increment") sidebar.commit(sidebar.width + 16);
        if (nativeEvent.actionName === "decrement") sidebar.commit(sidebar.width - 16);
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => {
        start.current = event.nativeEvent.pageX - sidebar.width;
        setHeld(true);
      }}
      onResponderMove={(event) => sidebar.preview(event.nativeEvent.pageX - start.current)}
      onResponderRelease={(event) => {
        setHeld(false);
        sidebar.commit(event.nativeEvent.pageX - start.current);
      }}
      onResponderTerminate={() => {
        setHeld(false);
        sidebar.preview(undefined);
      }}
      style={styles.grip}
      testID="mobile-sidebar-resize"
    >
      <View
        style={[styles.bar, { backgroundColor: held ? colors.textSecondary : colors.textTertiary }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  grip: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  bar: { width: 4, height: 22, borderRadius: radii.pill },
});
