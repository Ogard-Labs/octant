import { useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { radii, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { badgeText } from "./badgeText";
import type { PlaceTabsProps } from "./PlaceTabs.types";
import { phoneTabs, shippedMobilePlaces } from "./places";

/** How much of a place the bar covers where it floats, as the system's does. */
const DOCK = 80;

/**
 * The development mock's stand-in for the system bar: a layout check, not a
 * fidelity one. Over a landscape it floats, so the picture reaches the foot of
 * the screen. Otherwise a place ends above it, since a browser does not keep a
 * list clear of it.
 */
export function PlaceTabs(props: PlaceTabsProps) {
  const { colors, landscape } = useTheme();
  const insets = useSafeAreaInsets();
  const floats = landscape !== undefined && !props.tabsHidden;
  const around = useMemo(
    () => (floats ? { ...insets, bottom: insets.bottom + DOCK } : insets),
    [floats, insets],
  );
  const tabs = phoneTabs(props.phone);
  const waiting = badgeText(props.inboxCount);
  const styles = useMemo(
    () =>
      StyleSheet.create({
        shell: { flex: 1 },
        place: { flex: 1 },
        away: { display: "none" },
        dock: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: 16,
          backgroundColor: colors.canvas,
        },
        floats: {
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: "transparent",
        },
        bar: {
          flex: 1,
          height: 56,
          flexDirection: "row",
          paddingHorizontal: 6,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        selected: {
          position: "absolute",
          inset: 5,
          borderRadius: radii.pill,
          backgroundColor: colors.controlPressed,
        },
        create: {
          width: 56,
          height: 56,
          borderRadius: radii.pill,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.edge,
          backgroundColor: colors.control,
        },
        disabled: { opacity: 0.45 },
        tab: { flex: 1, alignItems: "center", justifyContent: "center" },
        badge: {
          position: "absolute",
          top: 8,
          left: "50%",
          marginLeft: 6,
          minWidth: 17,
          paddingHorizontal: 4,
          borderRadius: radii.pill,
          textAlign: "center",
          color: colors.switchThumbOn,
          backgroundColor: colors.primary,
          fontSize: typography.micro.fontSize,
          fontWeight: "700",
        },
      }),
    [colors],
  );
  return (
    <View style={styles.shell}>
      {shippedMobilePlaces().map((place) => (
        <View
          key={place.id}
          style={place.id === props.active ? styles.place : styles.away}
          testID={`mobile-place-${place.id}`}
        >
          <SafeAreaInsetsContext value={around}>{props.screens[place.id]}</SafeAreaInsetsContext>
        </View>
      ))}
      {props.tabsHidden ? null : (
        <View pointerEvents="box-none" style={[styles.dock, floats ? styles.floats : null]}>
          <View accessibilityRole="tablist" style={styles.bar} testID="mobile-tab-bar">
            {tabs.map((place) => {
              const active =
                place.id === "more"
                  ? !tabs.some((entry) => entry.id === props.active)
                  : place.id === props.active;
              return (
                <Pressable
                  accessibilityLabel={place.label}
                  accessibilityRole="tab"
                  aria-selected={active}
                  accessibilityState={{ selected: active }}
                  key={place.id}
                  onPress={() =>
                    place.id === "more" ? props.onMore?.() : props.onSelect(place.id)
                  }
                  style={styles.tab}
                  testID={`mobile-tab-${place.id}`}
                >
                  {active ? <View style={styles.selected} /> : null}
                  <Icon
                    color={active ? colors.accent : colors.textPrimary}
                    name={active ? place.selectedIcon : place.icon}
                    size={24}
                  />
                  {place.id === "inbox" && waiting !== undefined ? (
                    <Text style={styles.badge} testID="mobile-tab-inbox-count">
                      {waiting}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Pressable
            accessibilityLabel={MOBILE_COPY.newThread}
            accessibilityRole="button"
            accessibilityState={{ disabled: props.newDisabled }}
            disabled={props.newDisabled}
            onPress={props.onNew}
            style={[styles.create, props.newDisabled ? styles.disabled : null]}
            testID="mobile-new-thread"
          >
            <Icon color={colors.textPrimary} name="create-outline" size={23} />
          </Pressable>
        </View>
      )}
    </View>
  );
}
