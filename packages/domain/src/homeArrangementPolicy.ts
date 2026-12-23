import type { HomeWidgetId } from "@octant/contracts/home-widgets";
import type {
  HomeCardCustomization,
  HomeSectionColumn,
  HomeSections,
} from "@octant/contracts/shell";
import { columnsInOrder } from "./homeSectionsPolicy";

// What only Customize does to Home. It is apart from the sections' own rules
// because those are read as the window opens, and this only on the page.

/**
 * Bring back Octant's own order. It writes `null` rather than leaving the
 * sections out, since a settings replacement without them keeps the stored
 * ones; the board is cleared with them, so a client built before sections
 * resets too. The activity choices stay: they are not the arrangement's.
 */
export function resetHomeSections(customization: HomeCardCustomization): HomeCardCustomization {
  return { ...customization, board: null, sections: null };
}

/** Take a section off Home. */
export function hideHomeSection(sections: HomeSections, id: HomeWidgetId): HomeSections {
  const next = sections.filter((section) => section.id !== id);
  return next.length === sections.length ? sections : next;
}

/**
 * Put a section at a place in a column, counted after it leaves its own. A
 * place before the first or after the last is the first or last.
 */
export function moveHomeSection(
  sections: HomeSections,
  id: HomeWidgetId,
  to: { readonly column: HomeSectionColumn; readonly index: number },
): HomeSections {
  const moved = sections.find((section) => section.id === id);
  if (moved === undefined) return sections;
  const rest = sections.filter((section) => section.id !== id);
  const column = rest.filter((section) => section.column === to.column);
  const index = Math.min(Math.max(to.index, 0), column.length);
  const next = columnsInOrder([
    ...rest.filter((section) => section.column !== to.column),
    ...column.slice(0, index),
    { id, column: to.column },
    ...column.slice(index),
  ]);
  const unmoved = next.every(
    (section, at) => section.id === sections[at]?.id && section.column === sections[at]?.column,
  );
  return unmoved ? sections : next;
}

/** Remove a personal widget from Yours, and from Home where it is shown. */
export function deleteCustomHomeWidget(
  customization: HomeCardCustomization,
  id: HomeWidgetId,
): HomeCardCustomization {
  const { board, sections } = customization;
  return {
    ...customization,
    ...(board === undefined || board === null
      ? {}
      : { board: board.filter((placement) => placement.id !== id) }),
    ...(sections === undefined || sections === null
      ? {}
      : { sections: hideHomeSection(sections, id) }),
    customWidgets: (customization.customWidgets ?? []).filter((widget) => widget.id !== id),
  };
}
