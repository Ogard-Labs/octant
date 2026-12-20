import { createContext, type RefObject } from "react";
import type { PageIconState } from "./PageFavicon";

// The panel's provider sits in the first load and the row only in the lazy
// Browser: a module both import loads whole with the first, so the row and
// its tab strip stay out of this one.
/** One page of the side panel's Browser, as its page row names it. */
export interface BrowserPageEntry {
  readonly id: string;
  /** What the page shows: its title, else its host, else "New tab". */
  readonly title: string;
  readonly icon?: PageIconState | undefined;
}

/**
 * What the side panel tells a Browser pane about the Browser's pages. The
 * Browser is one tab of the panel and its pages are chosen in a row under its
 * address bar, which the pane draws. Outside the side panel (the bottom panel
 * holds one page) there is no provider and so no row.
 */
export interface BrowserPages {
  readonly pages: ReadonlyArray<BrowserPageEntry>;
  /** The unstarted page, if one is waiting for an address. */
  readonly startPage?: string | undefined;
  /** The page this pane shows. */
  readonly front: string;
  readonly onSelect: (pageId: string) => void;
  readonly onClose: (pageId: string) => void;
  readonly onNew: () => void;
  /**
   * Set while the keyboard is in the row, so the row that stands after a page
   * is chosen or closed (a new pane, a new row) takes the keyboard back.
   */
  readonly keyboardInRow: RefObject<boolean>;
  /**
   * Set as New page is pressed, so the start page that comes to the front
   * takes the keyboard in its address: the button pressed leaves with its pane.
   */
  readonly keyboardInAddress: RefObject<boolean>;
}

export const BrowserPagesContext = createContext<BrowserPages | undefined>(undefined);
