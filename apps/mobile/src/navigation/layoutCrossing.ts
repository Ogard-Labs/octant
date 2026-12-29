import type { NavigationState, PartialState } from "@react-navigation/native";
import type { MobileIssueRouteParams } from "../issues/issuePresentation";
import { DEFAULT_DESTINATIONS, hasMoreTab, type Destination, type MobilePlaceId } from "./places";
import type { MobilePullRequestRouteParams, MobileStackParams } from "./routes";

/**
 * A page open above a place's list or the iPad stage, by name and params.
 * Crossing 640 points (resizing an iPad window, folding or opening a
 * foldable) swaps the phone's navigation for the iPad's or back, and a pull
 * request, Settings or other page open there disappeared with it. What the
 * person typed on such a page lives in the page itself and is not carried.
 */
export interface CarriedPage {
  readonly name: string;
  readonly params?: object | undefined;
}

/** What the phone shows in its focused place: the place and the pages above its list. */
export interface PhoneStack {
  readonly place: string;
  readonly rootParams?: object | undefined;
  readonly pages: ReadonlyArray<CarriedPage>;
}

/** Folding carries the visible selection, even if the other list has a saved detail. */
export function visibleReview(
  list: "issues" | "pulls",
  pullRequest: MobilePullRequestRouteParams | undefined,
  issue: MobileIssueRouteParams | undefined,
): Pick<PadLayout, "issue" | "pullRequest"> {
  return list === "issues" ? { issue } : { pullRequest };
}

/** What the iPad workbench shows: the place, its stage, and the pages pushed over it. */
export interface PadLayout {
  readonly place: "threads" | "inbox" | "prs";
  readonly thread?:
    | Pick<
        MobileStackParams["thread"],
        "row" | "focusTurnId" | "focusVisualId" | "focusDiff" | "focusMessage" | "focusDesign"
      >
    | undefined;
  readonly pullRequest?: MobilePullRequestRouteParams | undefined;
  /** Open in the Pull requests place instead of a pull request; never both. */
  readonly issue?: MobileIssueRouteParams | undefined;
  readonly pages: ReadonlyArray<CarriedPage>;
}

type Stack = NavigationState | PartialState<NavigationState>;

function shownPages(stack: Stack, from: number): ReadonlyArray<CarriedPage> {
  const top = stack.index ?? stack.routes.length - 1;
  return stack.routes
    .slice(from, top + 1)
    .map((route) => (route.params === undefined ? { name: route.name } : route));
}

/** The phone's focused place and what is open above its list. */
export function phoneStackOnScreen(state: NavigationState | undefined): PhoneStack | undefined {
  const place = state?.routes[state.index];
  const stack = place?.state;
  if (place === undefined || stack === undefined) return undefined;
  return { place: place.name, rootParams: stack.routes[0]?.params, pages: shownPages(stack, 1) };
}

/** The pages pushed over the iPad stage's root. */
export function padPagesOnScreen(state: NavigationState | undefined): ReadonlyArray<CarriedPage> {
  return state === undefined ? [] : shownPages(state, 1);
}

function padPlaceFor(place: string): PadLayout["place"] {
  return place === "inbox" ? "inbox" : place === "prs" ? "prs" : "threads";
}

/**
 * The workbench that shows what the phone had open: its newest thread moves to
 * the stage with the pages opened from it still above, and a pull request or an
 * issue opened from the Pull requests place takes the stage the same way.
 */
export function padFromPhone(stack: PhoneStack): PadLayout {
  // These places are pages on the workbench. Keep their entire path,
  // including the selected Activity view and the decision queue above it.
  if (
    stack.place === "activity" ||
    stack.place === "todos" ||
    stack.place === "artifacts" ||
    stack.place === "automations" ||
    stack.place === "settings"
  ) {
    const params = stack.rootParams ?? (stack.place === "settings" ? {} : undefined);
    const root = params === undefined ? { name: stack.place } : { name: stack.place, params };
    return { place: "threads", pages: [root, ...stack.pages] };
  }
  const threadAt = stack.pages.findLastIndex((page) => page.name === "thread");
  const thread = stack.pages[threadAt];
  if (thread?.params !== undefined) {
    const place = padPlaceFor(stack.place);
    const params = thread.params as MobileStackParams["thread"];
    // A decision queue and a filtered Overview both need the original Back
    // destination. Promoting their thread to the stage would erase that page.
    if (
      params.review !== undefined ||
      stack.pages
        .slice(0, threadAt)
        .some((page) => page.name === "activity" || page.name === "overview")
    )
      return { place, pages: stack.pages };
    return {
      place: place === "prs" ? "threads" : place,
      thread: {
        row: params.row,
        focusTurnId: params.focusTurnId,
        focusVisualId: params.focusVisualId,
        focusDesign: params.focusDesign,
        focusDiff: params.focusDiff,
        focusMessage: params.focusMessage,
      },
      pages: stack.pages.slice(threadAt + 1),
    };
  }
  const [first, ...rest] = stack.pages;
  if (stack.place === "prs" && first?.name === "pullRequest" && first.params !== undefined) {
    return {
      place: "prs",
      pullRequest: first.params as MobilePullRequestRouteParams,
      pages: rest,
    };
  }
  if (stack.place === "prs" && first?.name === "issue" && first.params !== undefined) {
    return { place: "prs", issue: first.params as MobileIssueRouteParams, pages: rest };
  }
  return { place: padPlaceFor(stack.place), pages: stack.pages };
}

/** The phone place and stack that show what the workbench had open. */
export function phoneFromPad(
  layout: PadLayout,
  tabs: ReadonlyArray<Destination> = DEFAULT_DESTINATIONS,
): {
  readonly place: MobilePlaceId;
  readonly routes: ReadonlyArray<CarriedPage>;
} {
  const root =
    layout.place === "inbox" ? "inboxRoot" : layout.place === "prs" ? "prsRoot" : "threadsRoot";
  const stage: ReadonlyArray<CarriedPage> =
    layout.place === "prs"
      ? layout.pullRequest !== undefined
        ? [{ name: "pullRequest", params: layout.pullRequest }]
        : layout.issue !== undefined
          ? [{ name: "issue", params: layout.issue }]
          : []
      : layout.thread !== undefined
        ? [
            {
              name: "thread",
              params: {
                row: layout.thread.row,
                ...(layout.thread.focusDesign ? { focusDesign: layout.thread.focusDesign } : {}),
                ...(layout.thread.focusMessage ? { focusMessage: layout.thread.focusMessage } : {}),
                ...(layout.thread.focusDiff ? { focusDiff: layout.thread.focusDiff } : {}),
                ...(layout.thread.focusVisualId === undefined
                  ? {}
                  : { focusVisualId: layout.thread.focusVisualId }),
                ...(layout.thread.focusTurnId === undefined
                  ? {}
                  : { focusTurnId: layout.thread.focusTurnId }),
              },
            },
          ]
        : [];
  const [first, ...above] = layout.pages;
  const place = first?.name;
  // Never trade away a thread or a pull request underneath the page.
  if (
    layout.place === "threads" &&
    stage.length === 0 &&
    (place === "activity" ||
      place === "todos" ||
      place === "artifacts" ||
      place === "automations" ||
      place === "settings") &&
    (tabs.includes(place) || hasMoreTab(tabs))
  ) {
    return { place, routes: [{ name: `${place}Root`, params: first?.params }, ...above] };
  }
  return { place: layout.place, routes: [{ name: root }, ...stage, ...layout.pages] };
}
