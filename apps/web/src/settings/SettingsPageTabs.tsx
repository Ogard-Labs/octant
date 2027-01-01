import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";
import { InSettingsPageBar } from "./SettingsPageBar";
import { SETTINGS_REVEAL_EVENT, SettingsOutlineRegistration } from "./primitives";

export interface SettingsPageTab {
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
}

/**
 * A page too long to read in one go, in tabs beside its title. Every tab stays
 * mounted: what is typed or read on one is there on the way back, and a link
 * to a row on another opens that tab as it opens a fold.
 */
export function SettingsPageTabs(props: {
  /** What the row of tabs is called for a screen reader. */
  readonly label: string;
  readonly tabs: ReadonlyArray<SettingsPageTab>;
  /** What waits for an answer: it stands under the tabs whichever is open. */
  readonly onEveryTab?: ReactNode;
}): ReactElement {
  const [chosen, setChosen] = useState<string>();
  const open = props.tabs.some(({ id }) => id === chosen) ? chosen : props.tabs[0]?.id;
  return (
    <>
      <InSettingsPageBar>
        <OctantTabs onValueChange={(value) => setChosen(String(value))} value={open ?? null}>
          <OctantTabsList aria-label={props.label} className="settings-view__parts">
            {props.tabs.map(({ id, label }) => (
              <OctantTabsTab key={id} value={id}>
                {label}
              </OctantTabsTab>
            ))}
          </OctantTabsList>
        </OctantTabs>
      </InSettingsPageBar>
      {props.onEveryTab}
      {props.tabs.map(({ id, content }) => (
        <TabPage key={id} onReveal={() => setChosen(id)} open={id === open}>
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
    // "On this page" lists the sections of the open tab alone.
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
