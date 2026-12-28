import {
  createNavigatorFactory,
  getFocusedRouteNameFromRoute,
  TabActions,
  TabRouter,
  useNavigationBuilder,
  type DefaultNavigatorOptions,
  type NavigationAction,
  type ParamListBase,
  type Router,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
} from "@react-navigation/native";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useAppearance } from "../appearance/AppearanceContext";
import { useInboxCount } from "../inbox/useInboxCount";
import { hasLiquidGlass } from "../ui/systemVersion";
import { MoreMenuSheet } from "../ui/MoreMenuSheet";
import { SetPlaceReading } from "./hidePlaceTabs";
import { PlaceTabs } from "./PlaceTabs";
import { RootListScrolled } from "./pageScroll";
import { hiddenPlaces, placeFor, screenHidesTabs, type MobilePlaceId } from "./places";
import { SetSelectingThreads } from "./stageBar";
import { t } from "../language/translate";

type PlaceTabEvents = {
  tabPress: { data: undefined; canPreventDefault: true };
};

type Props = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  TabNavigationState<ParamListBase>,
  object,
  PlaceTabEvents,
  unknown
> &
  TabRouterOptions & {
    readonly onNew: () => void;
    readonly newDisabled: boolean;
  };

// The library declares the actions a tab router takes as a narrower type than
// the one it dispatches, which exact optional types keep apart.
function placeRouter(
  options: TabRouterOptions,
): Router<TabNavigationState<ParamListBase>, NavigationAction> {
  // Its jump helpers are left out: this navigator dispatches the jump itself.
  const { actionCreators: _jumpHelpers, ...router } = TabRouter(options);
  return {
    ...router,
    getStateForAction: (state, action, config) =>
      router.getStateForAction(
        state,
        action as Parameters<typeof router.getStateForAction>[1],
        config,
      ),
  };
}

/** The places as one tab state. Each keeps its own stack while another is open. */
function PlaceTabNavigator({ onNew, newDisabled, ...options }: Props) {
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    object,
    PlaceTabEvents
  >(placeRouter, options);
  // A place is mounted the first time it is opened, and kept after that.
  const opened = useRef(new Set<string>());
  const phone = useAppearance().preferences.navigation?.phone;
  const [more, setMore] = useState(false);
  const [reading, setReading] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const inboxCount = useInboxCount();
  const focused = state.routes[state.index];
  if (focused !== undefined) opened.current.add(focused.key);
  const activePage = focused === undefined ? undefined : getFocusedRouteNameFromRoute(focused);

  const atRoot = activePage === undefined || activePage.endsWith("Root");
  const rootKey = atRoot && hasLiquidGlass() ? focused?.key : undefined;
  const [scrolledRoot, setScrolledRoot] = useState<string>();
  const noteScroll = useCallback(
    (scrolled: boolean) => {
      setScrolledRoot((current) =>
        scrolled ? rootKey : current === rootKey ? undefined : current,
      );
    },
    [rootKey],
  );
  const screens: Partial<Record<MobilePlaceId, ReactNode>> = {};
  for (const route of state.routes) {
    if (opened.current.has(route.key)) {
      screens[placeFor(route.name)] = (
        <SetSelectingThreads.Provider value={setSelecting}>
          <RootListScrolled value={route.key === rootKey ? noteScroll : undefined}>
            {descriptors[route.key]?.render()}
          </RootListScrolled>
        </SetSelectingThreads.Provider>
      );
    }
  }

  const select = (place: MobilePlaceId) => {
    const route = state.routes.find((entry) => entry.name === place);
    if (route === undefined) return;
    // A second press returns the place's stack to its root.
    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (route.key !== focused?.key && !event.defaultPrevented) {
      navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
    }
  };
  return (
    <NavigationContent>
      <SetPlaceReading.Provider value={setReading}>
        <PlaceTabs
          active={placeFor(focused?.name ?? "threads")}
          inboxCount={inboxCount}
          newHidden={selecting}
          tabsHidden={reading || screenHidesTabs(activePage ?? "")}
          atRoot={atRoot}
          rootScrolled={rootKey !== undefined && scrolledRoot === rootKey}
          newDisabled={newDisabled}
          onNew={onNew}
          onSelect={select}
          phone={phone}
          onMore={() => setMore(true)}
          screens={screens}
        />
      </SetPlaceReading.Provider>
      {more ? (
        <MoreMenuSheet
          open
          label={t("More")}
          testID="mobile-more"
          onClose={() => setMore(false)}
          sections={[
            {
              id: "places",
              items: hiddenPlaces(phone).map((place) => ({
                id: place.id,
                label: place.label,
                icon: place.icon,
                checked: focused?.name === place.id,
                onPress: () => select(place.id),
              })),
            },
          ]}
        />
      ) : null}
    </NavigationContent>
  );
}

export const createPlaceTabNavigator = createNavigatorFactory(PlaceTabNavigator);
