import { useContext, useEffect, useRef, type ReactNode } from "react";
import { OctantSpinner } from "../ui/base/OctantSpinner";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Globe, Plus } from "../ui/icons";
import { BrowserPagesContext } from "./browserPages";
import { PageFavicon } from "./PageFavicon";
import { PanelTab, PanelTabStrip } from "./PanelTabs";

/**
 * The Browser's pages as a row of tabs under the address bar. It stands only
 * with two or more pages: one page is the Browser itself. An agent's mark
 * stands on the page it is using, in the place of the page's icon, and of two
 * pages side by side the one not in front keeps a frame round its tab.
 */
export function BrowserPageRow(props: {
  readonly focusAddress?: () => void;
  /**
   * The agent is using the page in front, as the pane itself knows first, in
   * the words that name the profile it is using.
   */
  readonly agentHere?: string | undefined;
  /** What stands at the row's end: taking the page over from an agent. */
  readonly action?: ReactNode;
}) {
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
    <div
      className="browser-page-row"
      data-beside={browser.pair === undefined ? undefined : "true"}
      ref={row}
    >
      <PanelTabStrip label="Browser pages" selectedId={browser.front}>
        {browser.pages.map((page) => {
          const agent =
            (page.id === browser.front ? props.agentHere : undefined) ??
            (page.agent === true ? "the agent is using it" : undefined);
          const beside = page.id === browser.pair?.beside;
          const said = [
            ...(beside ? ["shown beside this page"] : []),
            ...(agent === undefined ? [] : [agent]),
          ].join(", ");
          return (
            <PanelTab
              beside={beside}
              closeLabel={`Close ${page.title}`}
              icon={
                agent !== undefined ? (
                  <OctantSpinner size={16} />
                ) : (
                  <PageFavicon
                    {...(page.icon ?? {})}
                    fallback={<Globe aria-hidden="true" size={16} />}
                  />
                )
              }
              id={page.id}
              key={page.id}
              label={page.title}
              {...(said === "" ? {} : { note: said })}
              onClose={() => close(page.id)}
              onSelect={() => select(page.id)}
              roving={page.id === browser.front}
              selected={page.id === browser.front}
              title={said === "" ? page.title : `${page.title} (${said})`}
            />
          );
        })}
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
      {props.action ?? null}
    </div>
  );
}
