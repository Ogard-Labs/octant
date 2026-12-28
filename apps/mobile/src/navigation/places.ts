import type { TabsScreenIconIOS } from "react-native-screens";
import type { MobileIconName } from "../ui/IconButton";
import { t } from "../language/translate";

type SFSymbol = Extract<TabsScreenIconIOS, { type: "sfSymbol" }>["name"];

/**
 * Home is the empty stage. Bots is reserved until it ships.
 */
export type Destination =
  | "threads"
  | "prs"
  | "inbox"
  | "settings"
  | "activity"
  | "todos"
  | "artifacts"
  | "automations";
export type MobilePlaceId = "home" | "bots" | Destination;

export interface MobilePlace<Id extends string = MobilePlaceId> {
  readonly id: Id;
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
  /** Opens over the workbench's list and stage. */
  readonly page?: true;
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
    label: t("Threads"),
    symbol: "bubble.left.and.bubble.right",
    selectedSymbol: "bubble.left.and.bubble.right.fill",
    icon: "chatbubbles-outline",
    selectedIcon: "chatbubbles",
    shipped: true,
  },
  {
    id: "bots",
    label: t("Bots"),
    symbol: "sparkles",
    selectedSymbol: "sparkles",
    icon: "sparkles-outline",
    selectedIcon: "sparkles",
    shipped: false,
  },
  {
    id: "inbox",
    label: t("Inbox"),
    symbol: "tray",
    selectedSymbol: "tray.fill",
    icon: "file-tray-outline",
    selectedIcon: "file-tray",
    shipped: true,
  },
  {
    id: "prs",
    label: t("Pull requests"),
    // The system's pull symbol is a filled arrowhead that reads as a figure
    // in the bar (seen on the iOS 26 Simulator), so the bar keeps the glyph
    // developers know.
    icon: "git-pull-request-outline",
    selectedIcon: "git-pull-request",
    shipped: true,
  },
  {
    id: "settings",
    label: t("Settings"),
    symbol: "gearshape",
    selectedSymbol: "gearshape.fill",
    icon: "settings-outline",
    selectedIcon: "settings",
    shipped: true,
    page: true,
  },
  {
    id: "activity",
    label: t("Activity"),
    symbol: "waveform.path.ecg",
    icon: "pulse-outline",
    selectedIcon: "pulse",
    shipped: true,
    page: true,
  },
  {
    id: "todos",
    label: t("To-dos"),
    symbol: "checkmark.square",
    selectedSymbol: "checkmark.square.fill",
    icon: "checkbox-outline",
    selectedIcon: "checkbox",
    shipped: true,
    page: true,
  },
  {
    id: "artifacts",
    label: t("Artifacts"),
    symbol: "square.stack.3d.up",
    selectedSymbol: "square.stack.3d.up.fill",
    icon: "layers-outline",
    selectedIcon: "layers",
    shipped: true,
    page: true,
  },
  {
    id: "automations",
    label: t("Automations"),
    symbol: "calendar",
    icon: "calendar-outline",
    selectedIcon: "calendar",
    shipped: true,
    page: true,
  },
];

export const DEFAULT_DESTINATIONS: ReadonlyArray<Destination> = [
  "threads",
  "inbox",
  "prs",
  "settings",
];
// Leave the fifth native item for New or More. Android cannot display a sixth.
export const PHONE_LIMIT = 4;

export function shippedMobilePlaces(): ReadonlyArray<MobilePlace<Destination>> {
  return MOBILE_PLACES.filter((place): place is MobilePlace<Destination> => place.shipped);
}

export function orderedPlaces(ids: ReadonlyArray<Destination> = DEFAULT_DESTINATIONS) {
  const places = shippedMobilePlaces();
  return ids.flatMap((id) => places.filter((place) => place.id === id));
}

export function hiddenPlaces(ids: ReadonlyArray<Destination> = DEFAULT_DESTINATIONS) {
  return shippedMobilePlaces().filter((place) => !ids.includes(place.id));
}

/** Keep the outgoing tab's slot and every other selection exactly as shown in the preview. */
export function replacePhoneTab(
  ids: ReadonlyArray<Destination>,
  outgoing: Destination,
  incoming: Destination,
) {
  if (!ids.includes(outgoing) || ids.includes(incoming)) return ids;
  return ids.map((id) => (id === outgoing ? incoming : id));
}

export const MORE_TAB: MobilePlace<"more"> = {
  id: "more",
  label: t("More"),
  symbol: "ellipsis",
  icon: "ellipsis-horizontal",
  selectedIcon: "ellipsis-horizontal",
  shipped: true,
};

export function hasMoreTab(ids: ReadonlyArray<Destination>) {
  // With all four original places present, Activity, Artifacts, To-dos and Automations have
  // buttons in Threads. Keep the familiar bar in that case.
  return DEFAULT_DESTINATIONS.some((id) => !ids.includes(id));
}

export function phoneTabs(ids: ReadonlyArray<Destination> = DEFAULT_DESTINATIONS) {
  const places = orderedPlaces(ids);
  return hasMoreTab(ids) ? [...places, MORE_TAB] : places;
}

/** The places the workbench lists beside its own controls. */
export function workbenchPlaces(): ReadonlyArray<MobilePlace> {
  return shippedMobilePlaces().filter((place) => place.page !== true);
}

export function placeFor(id: string): MobilePlaceId {
  return shippedMobilePlaces().find((place) => place.id === id)?.id ?? "threads";
}

/** Keep destinations on lists. A focused conversation, review or run has its own Back action. */
export function screenHidesTabs(screen: string): boolean {
  return (
    screen === "thread" ||
    screen === "newThread" ||
    screen === "pullRequest" ||
    screen === "issue" ||
    screen === "automation" ||
    screen === "automationEditor"
  );
}

/** Room under a place's list for New, which floats over it where the bar has no place for it. */
export const NEW_BUTTON_CLEARANCE = 96;
