import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeCodeBoardCard,
  decodeCodeBoardView,
  type CodeBoardQuery,
} from "@octant/contracts/code-operations";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { type ReactNode, useState } from "react";
import { CheckoutBoard } from "../checkout/CheckoutBoard";
import { WorkerOfStrip } from "../checkout/CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "../checkout/CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import type { ThreadDirectionPreview } from "../checkout/useCheckoutThreadController";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { ThreadDirectionDialog } from "../projects/ThreadDirectionDialog";
import { ThreadSearchOverlay } from "../shell/ThreadSearchOverlay";
import { useNarrowViewport } from "../shell/useShellPresentation";
import { CODE_PROJECT, SCENE_PROJECTS, VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const id = (tail: number) =>
  decodeThreadId(`00000000-0000-4000-8000-0000000081${String(tail).padStart(2, "0")}`);
const ago = (minutes: number) => new Date(Date.parse(VISUAL_NOW) - minutes * 60_000).toISOString();

const LEAD = id(1);
const THREADS = [
  { id: id(11), title: "Fix the sign-in link" },
  { id: id(12), title: "Move the importer to streams" },
  { id: id(13), title: "Which currency should refunds use?" },
  { id: id(14), title: "Write the upgrade guide for people who come from the first version" },
];

const READY: ThreadDirectionPreview = {
  status: "ready",
  version: 3 as never,
  wake: "available",
  threads: [
    { status: "eligible", threadId: id(11), version: 4 as never, state: "idle" },
    { status: "eligible", threadId: id(12), version: 9 as never, state: "working" },
    { status: "eligible", threadId: id(13), version: 6 as never, state: "waiting-for-person" },
    { status: "refused", threadId: id(14), reason: "directed" },
  ],
};

function ReviewScene(props: { readonly answer: ThreadDirectionPreview; readonly one?: boolean }) {
  return (
    <ThreadDirectionDialog
      destinations={[
        { id: String(LEAD), label: "Release 1.4" },
        { id: String(id(2)), label: "Project conversation" },
      ]}
      onClose={noop}
      onCoordinate={async () => undefined}
      preview={async () => props.answer}
      threads={props.one === true ? THREADS.slice(0, 1) : THREADS}
    />
  );
}

const row = (
  tail: number,
  title: string,
  state: CoordinatorWorkerRow["state"],
  extra: Partial<CoordinatorWorkerRow> = {},
): CoordinatorWorkerRow => ({
  threadId: String(id(tail)),
  title,
  projectId: CODE_PROJECT.id,
  state,
  modelLabel: "Sonnet 5.6",
  updatedAt: ago(12),
  ...extra,
});

/** A directed thread's header strip, and the panel that lists it with the workers. */
function PanelScene() {
  const [handedBack, setHandedBack] = useState<ReadonlyArray<string>>([]);
  return (
    <div style={{ display: "flex", height: "100vh", justifyContent: "space-between" }}>
      <div style={{ flex: "1 1 0", minWidth: 0, overflow: "hidden", padding: "16px 0" }}>
        <WorkerOfStrip coordinatorTitle="Release 1.4" directed onBack={noop} />
      </div>
      <CoordinatorWorkersPanel
        coordinatorThreadId={String(LEAD)}
        coordinatorTitle="Release 1.4"
        now={Date.parse(VISUAL_NOW)}
        source={{
          homeProjectId: String(CODE_PROJECT.id),
          rows: [
            row(13, "Which currency should refunds use?", "needs-you", { directed: true }),
            row(12, "Move the importer to streams", "working", { directed: true }),
            row(15, "Fix the sign-in link", "in-review", {
              directed: true,
              pullRequest: {
                identity: { number: 4821 },
                state: "open",
                checks: "passing",
              } as NonNullable<CoordinatorWorkerRow["pullRequest"]>,
            }),
            row(21, "Check the upgrade path", "working"),
            row(22, "Pin the export format of the ledger service", "idle", {
              projectName: "Ledger service",
              pullRequest: {
                identity: { number: 4822 },
                state: "open",
                checks: "passing",
              } as NonNullable<CoordinatorWorkerRow["pullRequest"]>,
            }),
          ].filter(({ threadId }) => !handedBack.includes(threadId)),
          onOpenWorker: noop,
          onHandBack: (threadId) => setHandedBack((before) => [...before, threadId]),
        }}
      />
    </div>
  );
}

const listed = (tail: number, title: string, extra: object = {}) => ({
  projectId: String(CODE_PROJECT.id),
  threadId: String(id(tail)),
  title,
  updatedAt: ago(tail),
  ...extra,
});

/** The Project's threads with one coordinator, one directed thread and two that could be. */
function SidebarScene() {
  return (
    <aside className="shell-sidebar" style={{ height: "100vh", width: 300 }}>
      <ProjectSidebarSection
        activityMode={THREAD_ROUTE.checkout}
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date(VISUAL_NOW)}
        onArchive={noop}
        onMove={noop}
        onProjectOpen={noop}
        onReorder={noop}
        onRestore={noop}
        onSelectThread={noop}
        projects={[CODE_PROJECT]}
        projectViewsEnabled
        projectViewsMode={THREAD_ROUTE.checkout}
        threadActions={{
          onArchiveThread: noop,
          onCoordinateThreads: noop,
          onHandBackThreads: noop,
          onPinThread: noop,
          onSetCoordinator: noop,
          onSetCoordinatorWake: noop,
        }}
        threads={[
          listed(1, "Release 1.4", { coordinator: true }),
          listed(12, "Move the importer to streams", {
            directorThreadId: String(LEAD),
            directorTitle: "Release 1.4",
            directionWake: true,
          }),
          listed(13, "Which currency should refunds use?", { coordinatable: true }),
          listed(14, "Fix the sign-in link", { coordinatable: true }),
        ]}
      />
    </aside>
  );
}

function SearchScene() {
  const thread = (tail: number, title: string, extra: object = {}) => ({
    mode: "code" as const,
    threadId: id(tail),
    title,
    projectId: CODE_PROJECT.id,
    lifecycle: "active" as const,
    updatedAt: ago(tail),
    ...extra,
  });
  return (
    <ThreadSearchOverlay
      initialQuery="release"
      onClose={noop}
      onOpenThread={noop}
      projects={[{ id: CODE_PROJECT.id, name: CODE_PROJECT.name }]}
      threads={[
        thread(1, "Release 1.4"),
        thread(12, "Move the importer to streams", { directedBy: "Release 1.4" }),
        thread(13, "Check the release notes", { workerOf: "Release 1.4" }),
      ]}
    />
  );
}

const card = (tail: number, title: string, extra: object) =>
  decodeCodeBoardCard({
    threadId: id(tail),
    projectId: CODE_PROJECT.id,
    checkoutId: id(91),
    checkoutKind: "managed-worktree",
    title,
    status: "in-progress",
    statusReason: "executing",
    outcomeKind: "opened-pr",
    deliverySatisfaction: "pending",
    providerInstanceId: id(90),
    modelId: "claude-opus-5",
    executing: true,
    worktree: { kind: "unavailable", checkoutId: id(91) },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    pullRequestSummaries: { items: [], hiddenCount: 0 },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    planProgress: { kind: "none" },
    recovery: { kind: "ok" },
    githubFreshness: "fresh",
    followUp: false,
    lastMeaningfulActivityAt: ago(tail),
    ...extra,
  });
const CARDS = [
  card(12, "Move the importer to streams", { directorThreadId: LEAD }),
  card(21, "Check the upgrade path", { coordinatorThreadId: LEAD }),
  card(14, "Fix the sign-in link", {}),
];

function BoardScene() {
  return (
    <div className="visual-check__pane">
      <CheckoutBoard
        coordinators={{
          titleByCoordinator: new Map([[String(LEAD), "Release 1.4"]]),
          projectByCoordinator: new Map([[String(LEAD), String(CODE_PROJECT.id)]]),
          workersOnBoard: () => true,
        }}
        isNarrow={useNarrowViewport()}
        loadBoard={async (query: CodeBoardQuery) =>
          decodeCodeBoardView({ version: 1, query, cards: CARDS, generatedAt: VISUAL_NOW })
        }
        onOpenThread={noop}
        projects={SCENE_PROJECTS}
        providerKinds={new Map([[String(id(90)), "claude"]])}
        providerLabels={new Map([[String(id(90)), "Claude"]])}
        storage={{ getItem: () => null, setItem: noop }}
      />
    </div>
  );
}

const reviewDrawn = drawn(".thread-direction-dialog__threads[aria-busy='false']");

export const THREAD_DIRECTION_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}> = [
  {
    id: "coordinator-direct-review",
    render: () => <ReviewScene answer={READY} />,
    settled: reviewDrawn,
  },
  {
    id: "coordinator-direct-review-no-wake",
    render: () => (
      <ReviewScene
        answer={{ ...READY, wake: "switched-off", threads: READY.threads.slice(0, 1) }}
        one
      />
    ),
    settled: reviewDrawn,
  },
  {
    id: "coordinator-direct-review-refused",
    render: () => (
      <ReviewScene
        answer={{
          status: "refused",
          message:
            "The provider rule of Customer payments and billing service does not allow Claude Sonnet 5.6, which this coordinator or one of the threads it directs uses.",
        }}
      />
    ),
    settled: reviewDrawn,
  },
  { id: "coordinator-direct-panel", render: () => <PanelScene /> },
  { id: "coordinator-direct-sidebar", render: () => <SidebarScene /> },
  { id: "coordinator-direct-search", render: () => <SearchScene /> },
  {
    id: "coordinator-direct-board",
    render: () => <BoardScene />,
    settled: drawn(".board-card-top"),
  },
];
