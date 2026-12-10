import { createContext, useContext, useEffect, useRef, type RefObject } from "react";
import { PageFavicon, type PageIconState } from "./PageFavicon";
import { PanelTab, PanelTabStrip } from "./PanelTabs";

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
}

export const BrowserPagesContext = createContext<BrowserPages | undefined>(undefined);

/**
 * The Browser's pages as a row of tabs under the address bar. It stands only
 * with two or more pages: one page is the Browser itself.
 */
export function BrowserPageRow() {
  const browser = useContext(BrowserPagesContext);
  const row = useRef<HTMLDivElement>(null);
  const count = browser?.pages.length ?? 0;
  const front = browser?.front;
  const keyboardInRow = browser?.keyboardInRow;
  useEffect(() => {
    if (keyboardInRow?.current !== true) return;
    keyboardInRow.current = false;
    row.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [count, front, keyboardInRow]);
  if (browser === undefined || browser.pages.length < 2) return null;
  const select = (id: string) => {
    if (id !== browser.front) browser.keyboardInRow.current = true;
    browser.onSelect(id);
  };
  const close = (id: string) => {
    browser.keyboardInRow.current = true;
    browser.onClose(id);
  };
  return (
    <div className="browser-page-row" ref={row}>
      <PanelTabStrip
        label="Browser pages"
        newTabLabel="New page"
        onNewTab={browser.onNew}
        selectedId={browser.front}
      >
        {browser.pages.map((page) => (
          <PanelTab
            closeLabel={`Close ${page.title}`}
            icon={<PageFavicon {...(page.icon ?? {})} />}
            id={page.id}
            key={page.id}
            label={page.title}
            onClose={() => close(page.id)}
            onSelect={() => select(page.id)}
            roving={page.id === browser.front}
            selected={page.id === browser.front}
            title={page.title}
          />
        ))}
      </PanelTabStrip>
    </div>
  );
}
