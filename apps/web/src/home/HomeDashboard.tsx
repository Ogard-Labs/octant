import type { HomeCardCustomization } from "@octant/contracts/shell";
import { useMemo, type ReactNode } from "react";
import { HomeCard } from "./HomeCard";
import { HomeCustomize } from "./HomeCustomize";
import { HomeList, homeListSectionOrder } from "./HomeList";
import {
  arrangeHomeCards,
  isGridCard,
  type HomeCardDefinition,
  type HomeListContributor,
} from "./homeCards";
import "./home.css";

export interface HomeDashboardProps {
  /** The registry: every card this screen could show, available or not. */
  readonly cards: ReadonlyArray<HomeCardDefinition>;
  readonly customization: HomeCardCustomization;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
  /**
   * Rows this screen adds to the list that are not cards of the registry (what is
   * assigned to the person, the threads to continue). They are always on and
   * Customize does not list them.
   */
  readonly extraRows?: ReadonlyArray<HomeListContributor> | undefined;
  /** The host and Project the list is read for: the key its last answer is kept under. */
  readonly cacheScope?: string | undefined;
  /** Injectable for tests; defaults to the browser's local storage. */
  readonly cacheStorage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  /** A section below the cards, drawn only where there is one: Code's activity panel. */
  readonly activity?: ReactNode;
  /**
   * Where Customize stands: in the list's first header, or outside the card
   * area when the page's own header carries it.
   */
  readonly customize?: "in-list" | "outside";
  /** Told the time each time the list has answered in full. */
  readonly onListSettled?: (at: number) => void;
  /** Counts the person's Refreshes; each one reads the list again in place. */
  readonly refreshCount?: number;
}

/**
 * Home's card area. Cards that give rows (Needs you, Working now, Running
 * services, Pull requests) are not drawn as cards: their rows go into one calm
 * list, with a "…" menu for Customize at the right end of its first header
 * unless the page carries it. Any other card keeps its place in a grid below
 * the list. Everything is drawn on the first frame: on its own page nothing
 * competes with it, and a card area that waited a frame appeared late. The
 * frame knows nothing about any card; it arranges the definitions it is given
 * and lets each one read its own data.
 */
export function HomeDashboard(props: HomeDashboardProps) {
  const placements = useMemo(
    () => arrangeHomeCards(props.cards, props.customization),
    [props.cards, props.customization],
  );
  const extraRows = props.extraRows;
  const contributors = useMemo(
    (): ReadonlyArray<HomeListContributor> => [
      ...placements.flatMap((placement) =>
        placement.visible && placement.definition.useListRows !== undefined
          ? [{ id: placement.definition.id, useRows: placement.definition.useListRows }]
          : [],
      ),
      ...(extraRows ?? []),
    ],
    [placements, extraRows],
  );
  const sectionOrder = useMemo(
    () =>
      props.customization.order.length === 0
        ? undefined
        : homeListSectionOrder(placements.map((placement) => placement.definition.id)),
    [placements, props.customization.order.length],
  );
  if (placements.length === 0 && contributors.length === 0 && props.activity === undefined) {
    return null;
  }
  const grid = placements.flatMap((placement) =>
    placement.visible && isGridCard(placement.definition) ? [placement.definition] : [],
  );
  const customize =
    placements.length === 0 || props.customize === "outside" ? null : (
      <HomeCustomize
        customization={props.customization}
        definitions={props.cards}
        onChange={props.onCustomizationChange}
        placements={placements}
      />
    );
  const listed = contributors.length > 0;
  return (
    <section aria-label="Home cards" className="home-dashboard">
      {listed ? (
        <HomeList
          cacheScope={props.cacheScope}
          contributors={contributors}
          // A Refresh mounts the list again: its sources read anew, and the
          // stored answer holds every row in place until they have.
          key={`${props.cacheScope ?? "default"}:${String(props.refreshCount ?? 0)}`}
          menu={customize}
          onSettled={props.onListSettled}
          sectionOrder={sectionOrder}
          storage={props.cacheStorage}
        />
      ) : customize === null ? null : (
        <div className="home-dashboard__bar">{customize}</div>
      )}
      {grid.length === 0 ? null : (
        <div className="home-dashboard__grid">
          {grid.map((definition) => (
            <HomeCard definition={definition} key={definition.id} />
          ))}
        </div>
      )}
      {props.activity}
    </section>
  );
}
