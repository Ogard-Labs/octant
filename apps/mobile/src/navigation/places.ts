import type { TabsScreenIconIOS } from "react-native-screens";
import type { MobileIconName } from "../ui/IconButton";

type SFSymbol = Extract<TabsScreenIconIOS, { type: "sfSymbol" }>["name"];

/**
 * `home` is the workbench's overview, the stage with no thread open; it is no
 * place in a bar. `settings` is a place in the phone's bar only: the workbench
 * keeps Settings among its own controls.
 */
export type MobilePlaceId = "home" | "bots" | "threads" | "prs" | "inbox" | "settings";

export interface MobilePlace {
  readonly id: MobilePlaceId;
  /** Spoken for the icon-only item. */
  readonly label: string;
  /**
   * The system's symbol for the bar on iOS. Absent where the system has none
   * that reads right, and the bar draws the icon below instead.
   */
  readonly symbol?: SFSymbol;
  readonly selectedSymbol?: SFSymbol;
  readonly icon: MobileIconName;
  readonly selectedIcon: MobileIconName;
  /** False for a place whose own work has not landed; it keeps its order. */
  readonly shipped: boolean;
  /** In the phone's bar only. */
  readonly phoneOnly?: true;
}

/**
 * The phone's bar, in order. The thread list comes first: the app opens on
 * the person's threads, and what waits on them is one place along. A Home
 * page stood first, which showed what needs the person a third way (its
 * counts, beside Threads' groups and Inbox) and kept Settings behind a button
 * on it (maintainer request, 2026-11-30).
 */
export const MOBILE_PLACES: ReadonlyArray<MobilePlace> = [
  {
    id: "threads",
    label: "Threads",
    symbol: "bubble.left.and.bubble.right",
    selectedSymbol: "bubble.left.and.bubble.right.fill",
    icon: "chatbubbles-outline",
    selectedIcon: "chatbubbles",
    shipped: true,
  },
  {
    id: "bots",
    label: "Bots",
    symbol: "sparkles",
    selectedSymbol: "sparkles",
    icon: "sparkles-outline",
    selectedIcon: "sparkles",
    shipped: false,
  },
  {
    id: "inbox",
    label: "Inbox",
    symbol: "tray",
    selectedSymbol: "tray.fill",
    icon: "file-tray-outline",
    selectedIcon: "file-tray",
    shipped: true,
  },
  {
    id: "prs",
    label: "Pull requests",
    // The system's pull symbol is a filled arrowhead that reads as a figure
    // in the bar (seen on the iOS 26 Simulator), so the bar keeps the glyph
    // developers know.
    icon: "git-pull-request-outline",
    selectedIcon: "git-pull-request",
    shipped: true,
  },
  {
    id: "settings",
    label: "Settings",
    symbol: "gearshape",
    selectedSymbol: "gearshape.fill",
    icon: "settings-outline",
    selectedIcon: "settings",
    shipped: true,
    phoneOnly: true,
  },
];

export function shippedMobilePlaces(): ReadonlyArray<MobilePlace> {
  return MOBILE_PLACES.filter((place) => place.shipped);
}

/** The places the workbench lists beside its own controls. */
export function workbenchPlaces(): ReadonlyArray<MobilePlace> {
  return shippedMobilePlaces().filter((place) => place.phoneOnly !== true);
}

export function placeFor(id: string): MobilePlaceId {
  return shippedMobilePlaces().find((place) => place.id === id)?.id ?? "threads";
}

/**
 * New drawn over the list's corner would cover a thread's composer, and on
 * the New thread page it would cover Send and open the page it stands on.
 */
export function screenHidesNew(screen: string): boolean {
  return screen === "thread" || screen === "newThread";
}

/** Room under a place's list for New, which floats over it where the bar has no place for it. */
export const NEW_BUTTON_CLEARANCE = 96;
