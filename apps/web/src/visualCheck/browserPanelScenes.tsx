import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import { useState } from "react";
import { BrowserWorkspace } from "../browser/BrowserWorkspace";
import type { OctantHostBridge } from "../shell/hostBridge";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "../shell/rightUtilityDockModel";
import {
  selectUtilityTabState,
  shownPagePair,
  showPageAlone,
  showPagesSideBySide,
  type ThreadUtilityDockState,
} from "../shell/rightUtilityDockSelection";
import { RightUtilityDockSurface } from "../shell/RightUtilityDockSurface";
import {
  BROWSER_PANEL_PAGES,
  BROWSER_TAB,
  browserClient,
  browserPanelHostBridge,
  browserPanelPageClient,
} from "./surfaceFixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;

function tool(id: RightUtilityDockSurfaceId) {
  const surface = RIGHT_UTILITY_DOCK_SURFACES.find((candidate) => candidate.id === id);
  if (surface === undefined) throw new Error(`Missing ${id} dock surface.`);
  return surface;
}

const PAGES = BROWSER_PANEL_PAGES.map((page) => page.tabId);
const [FIRST = "", SECOND = ""] = PAGES;

/** The side panel with the Browser in front, holding as many of the pages as the scene opens. */
export function BrowserPanel(props: {
  readonly open: number;
  /** The desktop's own pages; without it the pages are the host's pictures. */
  readonly hostBridge?: OctantHostBridge;
  /** The page an agent is using, which only a desktop's live page reports. */
  readonly agentOn?: string;
  readonly beside?: boolean;
}) {
  const [state, setState] = useState<ThreadUtilityDockState>(() => {
    const opened: ThreadUtilityDockState = {
      tabs: [
        ...PAGES.slice(0, props.open).map((id) => ({ id, surface: "browser" }) as const),
        { id: "files", surface: "files" },
        { id: "vitals", surface: "vitals" },
      ],
      active: FIRST,
    };
    return props.beside === true ? showPagesSideBySide(opened, SECOND) : opened;
  });
  const [hostBridge] = useState(
    () =>
      props.hostBridge ??
      (props.agentOn === undefined ? undefined : browserPanelHostBridge(props.agentOn)),
  );
  const [clients] = useState(
    () =>
      new Map<string, BrowserAutomationClient>(
        BROWSER_PANEL_PAGES.map((page) => [page.tabId, browserPanelPageClient(page)]),
      ),
  );
  const pair = shownPagePair(state);
  const active = state.tabs.find((tab) => tab.id === state.active);
  return (
    <aside aria-label="Side panel" className="right-utility-dock visual-check__dock">
      <RightUtilityDockSurface
        {...(state.active === undefined ? {} : { activeTabId: state.active })}
        onCloseTab={noop}
        onSelectSurface={(id) => setState((current) => selectUtilityTabState(current, id))}
        pageTitle={(id) => BROWSER_PANEL_PAGES.find((page) => page.tabId === id)?.title}
        pageUsedByAgent={(id) => id === props.agentOn}
        panel={{
          ...(pair === undefined ? {} : { pagePair: pair }),
          narrow: false,
          resolveSurface: (id) => ({ kind: "surface", surface: tool(id) }),
          onMoveTab: noop,
          onShowBeside: noop,
          onShowAlone: noop,
          onPagesSideBySide: (id) =>
            setState((current) =>
              id === undefined ? showPageAlone(current) : showPagesSideBySide(current, id),
            ),
          onResizeSplit: noop,
          add: { tools: [], onChoose: noop },
        }}
        renderTab={(tab) => (
          <BrowserWorkspace
            client={clients.get(tab.id) ?? browserClient()}
            {...(hostBridge === undefined ? {} : { hostBridge })}
            tab={BROWSER_TAB}
          />
        )}
        resolution={
          active === undefined
            ? { kind: "closed", reason: "no-surface" }
            : { kind: "surface", surface: tool(active.surface) }
        }
        tabs={state.tabs.map((tab) => ({
          id: tab.id,
          label: tool(tab.surface).label,
          surface: tool(tab.surface),
        }))}
      />
    </aside>
  );
}

/** The start page with the pages the person opened lately. */
function BrowserStart() {
  useState(() => {
    try {
      globalThis.localStorage.setItem(
        "octant.browser.recent-pages.v1",
        JSON.stringify(
          BROWSER_PANEL_PAGES.map((page) => ({
            url: page.url,
            title: page.title,
            openedAt: page.openedAt,
          })),
        ),
      );
    } catch {
      // A page with storage blocked draws the start page without them.
    }
  });
  return (
    <section aria-label="Browser" className="visual-check__tool">
      <BrowserWorkspace client={browserClient()} tab={BROWSER_TAB} />
    </section>
  );
}

export const BROWSER_PANEL_RENDERERS = [
  {
    id: "browser-start",
    render: () => <BrowserStart />,
    settled: drawn(".browser-workspace__server-row"),
  },
  {
    id: "browser-agent-page",
    render: () => <BrowserPanel agentOn={FIRST} open={1} />,
    settled: drawn(".browser-workspace__agent-line"),
  },
  {
    id: "browser-agent-pages",
    render: () => <BrowserPanel agentOn={FIRST} open={BROWSER_PANEL_PAGES.length} />,
    settled: drawn(".browser-page-row .browser-workspace__take-over"),
  },
  {
    id: "browser-side-by-side",
    render: () => <BrowserPanel beside open={BROWSER_PANEL_PAGES.length} />,
    settled: async () => {
      await drawn('.browser-page-row [data-beside="true"]')();
      await drawn(".dock-tile:last-of-type .browser-workspace__preview")();
    },
  },
];
