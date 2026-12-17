import { useContext, useEffect, useRef } from "react";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Plus } from "../ui/icons";
import { BrowserPagesContext } from "./browserPages";
import { PageFavicon } from "./PageFavicon";
import { PanelTab, PanelTabStrip } from "./PanelTabs";

/**
 * The Browser's pages as a row of tabs under the address bar. It stands only
 * with two or more pages: one page is the Browser itself.
 */
export function BrowserPageRow(props: { readonly focusAddress?: () => void }) {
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
      <PanelTabStrip label="Browser pages" selectedId={browser.front}>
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
      <OctantIconButton
        label="New page"
        onClick={
          browser.front === browser.startPage
            ? (props.focusAddress ?? browser.onNew)
            : browser.onNew
        }
        type="button"
      >
        <Plus aria-hidden="true" size={16} />
      </OctantIconButton>
    </div>
  );
}
