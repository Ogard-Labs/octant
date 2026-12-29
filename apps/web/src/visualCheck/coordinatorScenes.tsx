import {
  decodeCheckoutThreadFollowUpView,
  type CheckoutThreadFollowUpView,
} from "@octant/contracts/code-operations";
import { decodePlaybooksView } from "@octant/contracts/playbook";
import { decodeProjectId } from "@octant/contracts/projects";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import {
  AUTO_FIX_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
} from "@octant/domain/code-pull-request-switch-policy";
import { CoordinatorAutoFixOffers } from "../checkout/CoordinatorAutoFixOffers";
import CoordinatorPlaybooksPanel from "../checkout/CoordinatorPlaybooksPanel";
import {
  CoordinatorMenu,
  CoordinatorWorkerGroup,
  CoordinatorWorkersToggle,
} from "../checkout/CoordinatorWorkersPanel";
import CoordinatorWorkersPanel from "../checkout/CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import { ComposerInput } from "../composer/ComposerInput";
import { ComposerWorkPills } from "../composer/ComposerWorkPills";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { ReadingThreadContext } from "../transcript/messageSenders";
import { VISUAL_NOW } from "./fixtures";
import { Received } from "./messageSenderScenes";
import { drawn, UserTurn } from "./surfaceScenes";
import "../checkout/coordinator-workers.css";

/**
 * Scenes for a coordinator's thread with the workers it started, its pane
 * header with the Workers panel, and the Playbooks dialog its header opens,
 * drawn by the real components over fixed data with no host behind them.
 */

const noop = (): void => undefined;

const THREAD = "11111111-1111-4111-8111-111111111111";
const PROJECT = "33333333-3333-4333-8333-333333333333";
const AT = "2026-12-08T10:00:00.000Z";

const RUN_STEPS = [
  { title: "Triage", instructions: "Sort the failures.", kind: "work" as const },
  {
    title: "Pick a fix",
    instructions: "Which fix should land first?",
    kind: "ask" as const,
    question: { choices: ["Retry", "Revert"] },
  },
  { title: "Ship", instructions: "Open the pull request.", kind: "work" as const },
];

/** One run waiting for the person at its second step, and one saved playbook. */
const PLAYBOOKS_VIEW = decodePlaybooksView({
  runs: [
    {
      playbookRunId: "22222222-2222-4222-8222-222222222222",
      threadId: THREAD,
      projectId: PROJECT,
      playbookId: "44444444-4444-4444-8444-444444444444",
      revisionId: "55555555-5555-4555-8555-555555555555",
      name: "Fix the build",
      steps: RUN_STEPS,
      startedAt: AT,
      stepStates: [
        { step: 1, status: "done", attempt: 1, resultSource: "helper", at: AT },
        { step: 2, status: "waiting-for-person", attempt: 0, at: AT },
        { step: 3, status: "pending", attempt: 0 },
      ],
    },
  ],
  playbooks: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      projectId: PROJECT,
      name: "Fix the build",
      revisionId: "55555555-5555-4555-8555-555555555555",
      steps: RUN_STEPS,
      savedBy: "agent",
      savedAt: AT,
    },
  ],
});

export const VISUAL_PLAYBOOK_CLIENT = {
  read: async () => PLAYBOOKS_VIEW,
  execute: async () => ({ status: "ok" as const }),
};

function PlaybooksScene() {
  return (
    <CoordinatorPlaybooksPanel
      client={VISUAL_PLAYBOOK_CLIENT}
      coordinatorThreadId={THREAD}
      onClose={() => undefined}
      serverUrl="http://127.0.0.1:1"
      windowCapability="visual-check"
    />
  );
}

function workerRow(
  id: string,
  title: string,
  state: CoordinatorWorkerRow["state"],
  flow?: string,
): CoordinatorWorkerRow {
  return {
    threadId: id,
    title,
    projectId: PROJECT as never,
    state,
    modelLabel: "Sonnet 5.5",
    ...(flow === undefined ? {} : { flow }),
    updatedAt: new Date(Date.parse(VISUAL_NOW) - 12 * 60_000).toISOString(),
  };
}

function HeaderAndWorkersScene() {
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <span className="coordinator-header-controls">
        <CoordinatorWorkersToggle coordinatorThreadId={THREAD} needsYouCount={1} workerCount={2} />
        <CoordinatorMenu
          thread={{ threadId: THREAD, title: "Backlog", coordinator: true, messageWake: true }}
          actions={{ onEditCoordinatorBounds: () => undefined, onSetMessageWake: () => undefined }}
          doneWhenCount={2}
          modelRouting={() => {
            throw new Error("The scene never opens Model routing.");
          }}
          serverUrl="http://127.0.0.1:1"
          windowCapability="visual-check"
        />
      </span>
      <div style={{ display: "flex", flex: 1, justifyContent: "flex-end", minHeight: 0 }}>
        {/* The real slot loads this body on first open; the scene draws it directly. */}
        <CoordinatorWorkersPanel
          coordinatorThreadId={THREAD}
          coordinatorTitle="Backlog"
          now={Date.parse(VISUAL_NOW)}
          source={{
            rows: [
              workerRow("w1", "Pick a fix for the build", "needs-you", "Security"),
              workerRow("w2", "Sort the failures", "working"),
            ],
            onOpenWorker: () => undefined,
          }}
        />
      </div>
    </div>
  );
}

const FAILURES = "66666666-6666-4666-8666-666666666661";
const EXPORT = "66666666-6666-4666-8666-666666666662";

/**
 * Three workers started in one turn: one waiting for the person, and one whose
 * title is longer than any line that names it.
 */
const RELEASE_WORKERS: ReadonlyArray<CoordinatorWorkerRow> = [
  {
    ...workerRow("w1", "Write the release notes", "working"),
    progress: { count: "2 of 5", step: "Running bun run test apps/web/src/release" },
  },
  workerRow("w2", "Check the upgrade path from the last release", "needs-you", "Security"),
  {
    ...workerRow(
      FAILURES,
      "Sort the failures from the last three nightly runs and say which of them are new since the release branch",
      "working",
    ),
    openPullRequests: [openPullRequest(41)],
  },
];
/** One more, started in the turn after. */
const EXPORT_WORKER: CoordinatorWorkerRow = {
  ...workerRow(EXPORT, "Fix the export button", "in-review"),
  openPullRequests: [openPullRequest(42)],
};

function openPullRequest(number: number) {
  return {
    projectId: decodeProjectId(PROJECT),
    repositoryOwner: "octant",
    repositoryName: "app",
    number,
  };
}

/** The coordinator and the worker its wake names, in one Project as they are. */
const THREADS = {
  [THREAD_ROUTE.text]: [],
  [THREAD_ROUTE.folder]: [],
  [THREAD_ROUTE.checkout]: [
    { threadId: THREAD, title: "Release", status: "", projectId: PROJECT },
    { threadId: EXPORT, title: EXPORT_WORKER.title, status: "", projectId: PROJECT },
  ],
  projects: [{ id: PROJECT, name: "Website" }],
  withProviderMark: <Thread,>(thread: Thread) => thread,
  onOpen: noop,
};

const autoFixClient = {
  readFollowUp: async (threadId: ThreadId): Promise<CheckoutThreadFollowUpView> =>
    decodeCheckoutThreadFollowUpView({
      threadId,
      followUpVersion: 1,
      followUp: {
        threadId,
        state: "open",
        origin: "automatic",
        reason: `${PULL_REQUEST_HANDOFF_HEADING}octant/app#${
          threadId === decodeThreadId(FAILURES) ? "41" : "42"
        } ${AUTO_FIX_OFFER}`,
        triggerSequence: 1,
        acknowledgedThroughSequence: 0,
        createdAt: AT,
      },
    }),
  setProjectPullRequestAutoFix: async () => await new Promise<never>(noop),
};

function Reply(props: { readonly text: string }) {
  return (
    <article aria-label="Assistant message" className="checkout-workspace__message turn-agent">
      <AssistantMessageBody body={props.text} />
    </article>
  );
}

const NONE_OPENED = new Set<string>();

/**
 * A coordinator's thread at rest while its workers run: three started in one
 * turn as one line, the wake that names the worker whose state changed, one
 * more worker as its own card, the workers' open Auto-fix offers, and the pill
 * that counts those in hand. `panel` opens the Workers panel beside it.
 */
function CoordinatorThreadScene({ panel = false }: { readonly panel?: boolean }) {
  const source = { rows: [...RELEASE_WORKERS, EXPORT_WORKER], onOpenWorker: noop };
  return (
    <ThreadReferencesContext.Provider value={THREADS}>
      <div className="checkout-environment__content" style={{ display: "flex", height: "100vh" }}>
        <section aria-label="Thread conversation" className="checkout-workspace">
          <div className="checkout-workspace__conversation transcript-scroll">
            <div className="checkout-workspace__transcript thread-column">
              <UserTurn at={AT} text="Share out the release checklist." />
              <Reply text="Three workers have it. I will say so when one finishes or needs you." />
              <CoordinatorWorkerGroup
                onOpenWorker={noop}
                openedWorkers={NONE_OPENED}
                rows={RELEASE_WORKERS}
              />
              <ReadingThreadContext.Provider value={THREAD}>
                <Received
                  sender={{
                    kind: "wake",
                    worker: { threadId: decodeThreadId(EXPORT), change: "finished", others: 1 },
                  }}
                />
              </ReadingThreadContext.Provider>
              <Reply text="The export button is fixed, and its pull request is open." />
              <CoordinatorWorkerGroup
                onOpenWorker={noop}
                openedWorkers={NONE_OPENED}
                rows={[EXPORT_WORKER]}
              />
            </div>
            <CoordinatorAutoFixOffers
              client={autoFixClient}
              conversationAt="message-1"
              mayStartAutoFix
              onDismissLine={async () => true}
              onOpenWorker={noop}
              workers={source.rows}
            />
          </div>
          <ThreadComposer
            className="thread-composer checkout-workspace__composer thread-column"
            input={
              <ComposerInput
                aria-label="Follow-up message"
                className="composer-input"
                onChange={noop}
                placeholder="Reply…"
                value=""
              />
            }
            notices={[]}
            queue={<ComposerWorkPills threadId={THREAD} workers={source} working={false} />}
            row={{
              actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
              access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
            }}
          />
        </section>
        {panel ? (
          <CoordinatorWorkersPanel
            coordinatorThreadId={THREAD}
            coordinatorTitle="Release"
            now={Date.parse(VISUAL_NOW)}
            source={source}
          />
        ) : null}
      </div>
    </ThreadReferencesContext.Provider>
  );
}

/** The offers load with a part of their own and are read from the host. */
const offersDrawn = drawn(".worker-offer:nth-of-type(2) button[aria-label^='Start Auto-fix']");

export const COORDINATOR_RENDERERS = [
  { id: "coordinator-thread", render: () => <CoordinatorThreadScene />, settled: offersDrawn },
  { id: "coordinator-thread-pill", render: () => <CoordinatorThreadScene />, settled: offersDrawn },
  {
    id: "coordinator-thread-offers",
    render: () => <CoordinatorThreadScene />,
    settled: offersDrawn,
  },
  {
    id: "coordinator-thread-panel",
    render: () => <CoordinatorThreadScene panel />,
    settled: offersDrawn,
  },
  {
    id: "coordinator-playbooks",
    render: () => <PlaybooksScene />,
    settled: drawn(".coordinator-playbooks__run"),
  },
  { id: "coordinator-header-workers", render: () => <HeaderAndWorkersScene /> },
];
