import type { HomeWidgetSize } from "@octant/contracts/home-widgets";
import { HOME_TILE_GEOMETRY } from "@octant/domain/home-board";

/**
 * A tile's slots while its read has not answered: in each, a 16px square for
 * the glyph and bars for the title and the line under it, at the size of what
 * they stand for. The bars carry the shared sheen, so a tile that waits shows
 * it is loading; still bars read as an empty grey box (maintainer request,
 * 2026-12-05). Home's outline and the board's own loading tiles draw this one
 * shape, so a tile does not change when the page's code arrives.
 */
export function HomeTileSkeletonSlots(props: { readonly size: HomeWidgetSize }) {
  return (
    <ul aria-hidden="true" className="home-tile__slots">
      {Array.from({ length: HOME_TILE_GEOMETRY[props.size].slots }, (_unused, slot) => (
        <li className="home-tile__slot" key={slot}>
          <span className="skeleton home-tile__bar-glyph" />
          <span className="home-tile__text">
            <span className="skeleton home-tile__bar-title" />
            <span className="skeleton home-tile__bar-meta" />
          </span>
        </li>
      ))}
    </ul>
  );
}
