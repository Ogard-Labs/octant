import { createContext, useContext, type ReactNode } from "react";

/** Whether what is drawn here stands inside a float: a menu, popover, picker or dialog. */
export const InsideFloat = createContext(false);

/**
 * What a floating recipe spreads on its popup. A float opened from inside
 * another marks itself, so components.css can draw it a step in front: with one
 * fill and one hairline for both, a tooltip over a picker read as part of its
 * list. Context follows the React tree, so it holds across the portals.
 */
export function useFloat(children: ReactNode) {
  return {
    "data-over-float": useContext(InsideFloat) ? "" : undefined,
    children: <InsideFloat value>{children}</InsideFloat>,
  };
}
