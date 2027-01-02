import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";
import { SETTINGS_REVEAL_EVENT, SettingsOutlineRegistration } from "./primitives";

/** One of the parts a page keeps itself, such as Usage's Spending. */
export interface SettingsOwnPart {
  readonly id: string;
  readonly label: string;
}

/**
 * Settings as the one that shows a page's own parts, as rows in its list or as
 * tabs in its bar. A page drawn anywhere else has them as tabs of its own.
 */
export interface SettingsOwnPartsFrame {
  readonly open: string | undefined;
  readonly onOpen: (id: string) => void;
  /** Takes the parts the page has now. */
  readonly onParts: (parts: ReadonlyArray<SettingsOwnPart>) => void;
}

export const SettingsOwnParts = createContext<SettingsOwnPartsFrame | undefined>(undefined);

/** Which of its own parts a page shows, and what opens another. */
export function useSettingsOwnParts(parts: ReadonlyArray<SettingsOwnPart>) {
  const frame = useContext(SettingsOwnParts);
  const [chosen, setChosen] = useState<string>();
  const wanted = frame === undefined ? chosen : frame.open;
  const names = JSON.stringify(parts.map(({ id, label }) => ({ id, label })));
  const onParts = frame?.onParts;
  // Before the page is painted, so its parts are in the list as it arrives.
  useLayoutEffect(() => {
    onParts?.(JSON.parse(names) as ReadonlyArray<SettingsOwnPart>);
  }, [names, onParts]);
  return {
    open: parts.some(({ id }) => id === wanted) ? wanted : parts[0]?.id,
    onOpen: frame?.onOpen ?? setChosen,
    framed: frame !== undefined,
  };
}

export interface SettingsPageTab extends SettingsOwnPart {
  readonly content: ReactNode;
}

/**
 * A page too long to read in one go, in parts of its own. Every part stays
 * mounted: what is typed or read on one is there on the way back, and a link
 * to a row on another opens that part as it opens a fold.
 */
export function SettingsPageTabs(props: {
  /** What the row of tabs is called for a screen reader. */
  readonly label: string;
  readonly tabs: ReadonlyArray<SettingsPageTab>;
  /** What waits for an answer: it stands over whichever part is open. */
  readonly onEveryTab?: ReactNode;
}): ReactElement {
  const { open, onOpen, framed } = useSettingsOwnParts(props.tabs);
  return (
    <>
      {framed ? null : (
        <OctantTabs onValueChange={(value) => onOpen(String(value))} value={open ?? null}>
          <OctantTabsList aria-label={props.label} className="settings-view__parts">
            {props.tabs.map(({ id, label }) => (
              <OctantTabsTab key={id} value={id}>
                {label}
              </OctantTabsTab>
            ))}
          </OctantTabsList>
        </OctantTabs>
      )}
      {props.onEveryTab}
      {props.tabs.map(({ id, content }) => (
        <TabPage key={id} onReveal={() => onOpen(id)} open={id === open}>
          {content}
        </TabPage>
      ))}
    </>
  );
}

function TabPage(props: {
  readonly open: boolean;
  readonly onReveal: () => void;
  readonly children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const reveal = useRef(props.onReveal);
  const register = useContext(SettingsOutlineRegistration);
  // A layout effect: a linked row announces itself from a passive effect in the
  // same commit, so the listener has to be there first.
  useLayoutEffect(() => {
    reveal.current = props.onReveal;
  });
  useLayoutEffect(() => {
    const element = page.current;
    if (element === null) return;
    const open = (event: Event) => {
      if (event.target === element) reveal.current();
    };
    element.addEventListener(SETTINGS_REVEAL_EVENT, open);
    return () => element.removeEventListener(SETTINGS_REVEAL_EVENT, open);
  }, []);
  return (
    // "On this page" lists the sections of the open part alone.
    <SettingsOutlineRegistration.Provider value={props.open ? register : undefined}>
      <div
        className="settings-section-stack"
        data-settings-fold={props.open ? "open" : "closed"}
        hidden={!props.open}
        ref={page}
      >
        {props.children}
      </div>
    </SettingsOutlineRegistration.Provider>
  );
}
