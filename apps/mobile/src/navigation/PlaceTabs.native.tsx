import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View, type ImageSourcePropType } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  Tabs,
  type TabsHostNavStateRequest,
  type TabsScreenAppearanceAndroid,
  type TabsScreenAppearanceIOS,
} from "react-native-screens";
import { useTheme, withAlpha, type ThemeColors } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { badgeText } from "./badgeText";
import { hapticSelect } from "../ui/haptics";
import { hasLiquidGlass } from "../ui/systemVersion";
import { NewButton } from "./NewButton";
import type { PlaceTabsProps } from "./PlaceTabs.types";
import {
  hiddenPlaces,
  MORE_TAB,
  phoneTabs,
  shippedMobilePlaces,
  type MobilePlaceId,
} from "./places";
import { t } from "../language/translate";

const NEW_KEY = "new";
// iOS 26.1 sets a search tab apart at the bar's trailing end, and iOS 27 any one
// tab. New takes that place and only answers the press. Before that, New is a
// button of its own, as it is on Android.
const IOS = Platform.OS === "ios" ? Number.parseFloat(String(Platform.Version)) : 0;
const NEW_IS_A_TAB = IOS >= 26.1;

type AndroidIcons = Readonly<
  Partial<Record<MobilePlaceId | "more", readonly [ImageSourcePropType, ImageSourcePropType]>>
>;

/**
 * Material bars take an image, as does an iOS bar item with no system symbol;
 * the glyphs come from the icon font the app ships. The bar tints each one,
 * so `glyph` gives only its shape a colour.
 */
function useAndroidIcons(glyph: string): AndroidIcons {
  const [icons, setIcons] = useState<AndroidIcons>({});
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      [...shippedMobilePlaces(), MORE_TAB]
        .flatMap((place) =>
          Platform.OS === "android" || place.symbol === undefined ? [place] : [],
        )
        .map(async (place) => {
          const [plain, selected] = await Promise.all([
            Ionicons.getImageSource(place.icon, 24, glyph),
            Ionicons.getImageSource(place.selectedIcon, 24, glyph),
          ]);
          return plain === null || selected === null
            ? undefined
            : ([place.id, [plain, selected]] as const);
        }),
    )
      .then((entries) => {
        if (cancelled) return;
        setIcons(Object.fromEntries(entries.filter((entry) => entry !== undefined)));
      })
      // A glyph that cannot be drawn leaves its item to its label.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [glyph]);
  return icons;
}

/**
 * Material 3 bottom navigation bar appearance for Android in light and dark
 * mode: explicit normal/selected glyph tints, surface container background,
 * and tonal active indicator so icon glyphs remain legible in both schemes.
 */
export function androidTabBarAppearance(
  colors: ThemeColors,
  scheme: "light" | "dark",
): TabsScreenAppearanceAndroid {
  return {
    tabBarBackgroundColor: colors.surfaceElevatedSolid,
    tabBarItemLabelVisibilityMode: "unlabeled",
    tabBarItemActiveIndicatorColor: colors.selection,
    tabBarItemBadgeBackgroundColor: colors.primary,
    tabBarItemBadgeTextColor: colors.switchThumbOn,
    tabBarItemRippleColor: withAlpha(colors.textStrong, scheme === "dark" ? 0.16 : 0.12),
    normal: {
      tabBarItemIconColor: colors.textSecondary,
      tabBarItemTitleFontColor: colors.textSecondary,
    },
    selected: {
      tabBarItemIconColor: colors.accent,
      tabBarItemTitleFontColor: colors.accent,
    },
  };
}

/** The count on Inbox in the workbench's own badge colour, in each of the bar's layouts. */
function iosTabBarAppearance(colors: ThemeColors): TabsScreenAppearanceIOS {
  const badge = { tabBarItemBadgeBackgroundColor: colors.primaryUnderWhite };
  const item = { normal: badge, selected: badge };
  return { stacked: item, inline: item, compactInline: item };
}

/** The system's own tab bar: icons only, each with a spoken label. */
export function PlaceTabs(props: PlaceTabsProps) {
  const { colors, scheme } = useTheme();
  // An iPad's floating bar speaks a tab's title and never its item's label: a
  // place with no title was read as a blank, its symbol's name ("tray") left
  // on the image inside (iPad mini, iOS 27.2). There each place is named in
  // the bar, as the system's own iPad apps are; a phone's bar keeps icons.
  const pad = Platform.OS === "ios" && Platform.isPad;
  const androidIcons = useAndroidIcons(colors.ink);
  const androidAppearance = androidTabBarAppearance(colors, scheme);
  const iosAppearance = useMemo(() => iosTabBarAppearance(colors), [colors]);
  const tabs = phoneTabs(props.phone);
  const selected = tabs.some((tab) => tab.id === props.active) ? props.active : "more";
  const waiting = badgeText(props.inboxCount);
  const newInBar = NEW_IS_A_TAB && tabs.length < 5;
  // The native bar holds the selection; a request names the state it was
  // derived from, so a late one cannot undo a tap.
  const provenance = useRef(0);
  const [request, setRequest] = useState<TabsHostNavStateRequest>({
    selectedScreenKey: selected,
    baseProvenance: 0,
  });
  useEffect(() => {
    setRequest({ selectedScreenKey: selected, baseProvenance: provenance.current });
  }, [selected]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Tabs.Host
        colorScheme={scheme}
        ios={{
          tabBarTintColor: colors.accent,
          // A minimized bar follows the user back to the next list, even when
          // that list is too short to scroll up and bring the other tabs back.
          ...(hasLiquidGlass()
            ? {
                tabBarMinimizeBehavior:
                  props.atRoot && !props.rootScrolled
                    ? ("never" as const)
                    : ("onScrollDown" as const),
              }
            : {}),
        }}
        navStateRequest={
          request.selectedScreenKey === selected
            ? request
            : { selectedScreenKey: selected, baseProvenance: provenance.current }
        }
        tabBarHidden={props.tabsHidden}
        onTabSelected={(event) => {
          const { actionOrigin, hasTriggeredSpecialEffect, isRepeated, selectedScreenKey } =
            event.nativeEvent;
          provenance.current = event.nativeEvent.provenance;
          // The bar also reports what it was told to select. Taken as a tap,
          // that returned the place to its root and closed the thread a link
          // had just opened there.
          if (actionOrigin === "programmatic-js") return;
          if (selectedScreenKey === "more") {
            if (actionOrigin === "user") props.onMore?.();
            return;
          }
          const place = tabs.find((tab) => tab.id === selectedScreenKey)?.id;
          if (place === undefined || place === "more") return;
          if (actionOrigin !== "user" && place === props.active) return;
          // The bar has already returned the place to its root.
          if (isRepeated && hasTriggeredSpecialEffect) return;
          if (actionOrigin === "user") hapticSelect();
          props.onSelect(place);
        }}
        onTabSelectionPrevented={(event) => {
          if (event.nativeEvent.preventedScreenKey === "more") {
            hapticSelect();
            props.onMore?.();
          } else if (event.nativeEvent.preventedScreenKey === NEW_KEY) {
            hapticSelect();
            props.onNew();
          }
        }}
      >
        {tabs.map((place) => {
          const icons = androidIcons[place.id];
          return (
            <Tabs.Screen
              android={{
                ...(icons === undefined
                  ? {}
                  : {
                      icon: { type: "imageSource", imageSource: icons[0], tinting: "tinted" },
                      selectedIcon: {
                        type: "imageSource",
                        imageSource: icons[1],
                        tinting: "tinted",
                      },
                    }),
                standardAppearance: androidAppearance,
              }}
              ios={{
                standardAppearance: iosAppearance,
                ...(place.symbol !== undefined
                  ? {
                      icon: { type: "sfSymbol", name: place.symbol },
                      selectedIcon: {
                        type: "sfSymbol",
                        name: place.selectedSymbol ?? place.symbol,
                      },
                    }
                  : icons === undefined
                    ? {}
                    : {
                        icon: { type: "templateSource", templateSource: icons[0] },
                        selectedIcon: { type: "templateSource", templateSource: icons[1] },
                      }),
              }}
              key={place.id}
              screenKey={place.id}
              {...(place.id === "more"
                ? {
                    preventNativeSelection: true,
                    specialEffects: {
                      repeatedTabSelection: { popToRoot: false, scrollToTop: false },
                    },
                  }
                : {})}
              {...(pad ? { title: place.label } : {})}
              {...(place.id === "inbox" && waiting !== undefined ? { badgeValue: waiting } : {})}
              tabBarItemAccessibilityLabel={place.label}
              tabBarItemTestID={`mobile-tab-${place.id}`}
            >
              {/* Its own provider, so a screen's bottom inset includes the bar over it. */}
              <SafeAreaProvider>
                {place.id === "more"
                  ? hiddenPlaces(props.phone).map(({ id }) => (
                      <View
                        key={id}
                        style={id === props.active ? StyleSheet.absoluteFill : { display: "none" }}
                      >
                        {props.screens[id]}
                      </View>
                    ))
                  : props.screens[place.id]}
              </SafeAreaProvider>
            </Tabs.Screen>
          );
        })}
        {newInBar && !props.newHidden && !props.newDisabled ? (
          <Tabs.Screen
            ios={{
              icon: { type: "sfSymbol", name: "square.and.pencil" },
              role: "search",
            }}
            key={NEW_KEY}
            preventNativeSelection
            screenKey={NEW_KEY}
            tabBarItemAccessibilityLabel={t("New thread")}
            tabBarItemTestID="mobile-new-thread"
            title={pad ? MOBILE_COPY.newTab : ""}
          />
        ) : null}
      </Tabs.Host>
      {newInBar || props.newHidden || props.tabsHidden ? null : (
        <NewButton disabled={props.newDisabled} onPress={props.onNew} />
      )}
    </View>
  );
}
