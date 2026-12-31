import {
  decodePaneId,
  decodeWorkspaceLayoutNode,
  type WorkspaceLayoutNode,
} from "@octant/contracts/shell";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ReactNode } from "react";
import { AttachmentStrip, type StripAttachment } from "../composer/AttachmentStrip";
import { buildDockToolButtons } from "../shell/dockToolButtonsModel";
import { PaneDockToolsContext, type PaneDockTools } from "../shell/PaneDockTools";
import { RIGHT_UTILITY_DOCK_SURFACES } from "../shell/rightUtilityDockModel";
import { SplitWorkspace } from "../shell/SplitWorkspace";
import { useWorkspaceSurfaceDrag } from "../shell/useWorkspaceTabDrag";
import { CODE_PROJECT, STOREFRONT } from "./fixtures";

/**
 * Three threads side by side: the one the person is in works and holds the whole
 * message box, the next has finished with a message half written, and the third
 * asks for a permission over its one line.
 */

const noop = (): void => undefined;

const id = (last: number) => `00000000-0000-4000-8000-0000000006${String(last)}`;

const THREADS = {
  working: { pane: id(31), node: id(41), surface: id(51), thread: id(61) },
  finished: { pane: id(32), node: id(42), surface: id(52), thread: id(62) },
  asking: { pane: id(33), node: id(43), surface: id(53), thread: id(63) },
} as const;

type SplitThread = keyof typeof THREADS;

const TITLES: Readonly<Record<SplitThread, string>> = {
  working: "Fix composer focus after send",
  finished: "Round prices on the order page",
  asking: "Read the sidebar's rows aloud in order",
};

const pane = (thread: SplitThread) => ({
  kind: "pane",
  nodeId: THREADS[thread].node,
  paneId: THREADS[thread].pane,
  surface: {
    kind: "thread",
    id: THREADS[thread].surface,
    threadId: THREADS[thread].thread,
    mode: THREAD_ROUTE.checkout,
    title: TITLES[thread],
  },
});

const LAYOUT: WorkspaceLayoutNode = decodeWorkspaceLayoutNode({
  kind: "split",
  nodeId: id(71),
  orientation: "horizontal",
  ratio: 1 / 3,
  first: pane("working"),
  second: {
    kind: "split",
    nodeId: id(72),
    orientation: "horizontal",
    ratio: 0.5,
    first: pane("finished"),
    second: pane("asking"),
  },
});

const PROVIDER = { displayName: "Claude", driverKind: "claude" };

const inProject = (project: typeof CODE_PROJECT) => ({
  projectName: project.name,
  projectId: String(project.id),
});

const FACTS = new Map([
  [THREADS.working.thread, inProject(CODE_PROJECT)],
  [THREADS.finished.thread, inProject(STOREFRONT)],
  [THREADS.asking.thread, inProject(CODE_PROJECT)],
]);

const DRAFT_FILE: StripAttachment = {
  id: "orders",
  name: "orders.csv",
  mediaType: "text/csv",
  bytes: 18_240,
};

const TOOLS: PaneDockTools = {
  model: buildDockToolButtons({
    surfaces: RIGHT_UTILITY_DOCK_SURFACES,
    tabs: [],
    shownTabIds: [],
    dockOpen: false,
    dockPresentedOpen: false,
    bottomHeld: [],
    bottomPresentedOpen: false,
    environmentSection: true,
  }),
  sidePanelShown: false,
  bottomPanelShown: false,
  onPress: noop,
  onMenuAction: noop,
  onTogglePanel: noop,
};

function ThreadsSideBySide(props: { readonly thread: SplitSceneThread }) {
  const drag = useWorkspaceSurfaceDrag({ onDrop: noop });
  const { thread } = props;
  return (
    <div className="visual-check__pane visual-check__draft">
      <main className="workspace">
        <PaneDockToolsContext.Provider value={TOOLS}>
          <SplitWorkspace
            activePaneId={decodePaneId(THREADS.working.pane)}
            contextLabel={CODE_PROJECT.name}
            contextProjectId={String(CODE_PROJECT.id)}
            drag={drag}
            endedThreadStates={new Map([[THREADS.finished.thread, "unread"]])}
            layout={LAYOUT}
            mode={THREAD_ROUTE.checkout}
            onActivatePane={noop}
            onClearFocus={noop}
            onClosePane={noop}
            onCommitResize={noop}
            onFocus={noop}
            onPreviewResize={noop}
            onSplitPane={noop}
            paneFactsByThreadId={FACTS}
            providerByThreadId={
              new Map(Object.values(THREADS).map((each) => [each.thread, PROVIDER]))
            }
            renderSurface={(surface) =>
              "threadId" in surface && String(surface.threadId) === THREADS.finished.thread
                ? thread({
                    asks: null,
                    finished: true,
                    chips: (
                      <AttachmentStrip
                        attachments={[DRAFT_FILE]}
                        label="Attached files"
                        onRemove={noop}
                        placement="composer"
                      />
                    ),
                    prompt: "Now do the same for the invoice, and check the totals in this file",
                  })
                : "threadId" in surface && String(surface.threadId) === THREADS.asking.thread
                  ? thread({})
                  : thread({ asks: null, running: true })
            }
            runningThreadIds={new Set([THREADS.working.thread])}
            showProviderIcons
            totalWorkspacePaneCount={3}
            waitingThreadAsks={new Map([[THREADS.asking.thread, "approval"]])}
          />
        </PaneDockToolsContext.Provider>
      </main>
    </div>
  );
}

type SplitSceneThread = (parts: {
  readonly asks?: null;
  readonly chips?: ReactNode;
  readonly prompt?: string;
  /** Every call in its turn is over. */
  readonly finished?: boolean;
  /** Its composer holds Stop, as while a turn runs. */
  readonly running?: boolean;
}) => ReactNode;

export function splitRenderers(thread: SplitSceneThread) {
  return [{ id: "threads-side-by-side", render: () => <ThreadsSideBySide thread={thread} /> }];
}
