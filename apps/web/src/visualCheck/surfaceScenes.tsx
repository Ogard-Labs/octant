import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  AUTO_FIX_OFFER,
  MERGE_WHEN_READY_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
} from "@octant/domain/code-pull-request-switch-policy";
import { RowWatchHandoff, ThreadWatchHandoff } from "../checkout/PullRequestHandoff";
import { LinkedThreadAggregateView } from "../linkedThread/LinkedThreadAggregateView";
import { reviewedAttempts } from "../linkedThread/parallelRunComparison.test-support";
import "../linkedThread/parallel-runs.css";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import {
  AutomationSummary,
  decodeCodeBranchesToPushView,
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestSwitchesView,
  decodeCodeProjectPullRequestView,
  decodeFinishedReceiptId,
  decodeHostAnswer,
  decodeProjectId,
  decodeThreadFollowUpSuggestions,
  decodeThreadMessageQueueSnapshot,
  decodeTurnMetricsRecord,
  decodeUtcTimestamp,
  type CodeProjectPullRequestSwitchesView,
  type CodeProjectPullRequestView,
  type GithubRepositoryRow,
  type ThreadFinishedReceipt,
  type TurnDiagnosticsReport,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { decodeLinkedThreadAggregate } from "@octant/contracts/linked-thread-aggregation";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import type { CodeRelativePath } from "@octant/contracts/checkout-threads";
import { buildTurnDiagnosticsReport } from "@octant/domain";
import { decodeCodeBoardCard } from "@octant/contracts/code-operations";
import type { HomeSections } from "@octant/contracts/shell";
import { homeSectionsOf } from "@octant/domain/home-sections";
import { decodeCanvasBlockId, decodeCanvasId } from "@octant/contracts/canvas";
import type { HomeCustomWidget } from "@octant/contracts/home-widgets";
import { canvasFixture } from "../canvas/test-fixtures";
import {
  decodeActivityView,
  type ActivityQuery,
  type ActivityView,
} from "@octant/contracts/code-home-activity";
import type { CheckoutTurnChangedFiles } from "@octant/contracts/code-operations";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import type { ConnectorAppRunOutcome } from "@octant/contracts/connector-apps";
import { useState, type ReactNode } from "react";
import { BrowserCaptureList } from "../browser/BrowserCaptureList";
import { BrowserWorkspace } from "../browser/BrowserWorkspace";
import { BrowserPagesContext, type BrowserPages } from "../shell/browserPages";
import { CodeDiffPane } from "../checkout/CodeDiffPane";
import { CodeProjectPullRequests } from "../checkout/CodeProjectPullRequests";
import { CodeFilesViewer } from "../checkout/CodeFilesViewer";
import { CodeTerminalPane } from "../checkout/CodeTerminalPane";
import { ProjectPullRequestReviewPane } from "../checkout/ProjectPullRequestReviewPane";
import { DockProjectPullRequestReviewTool } from "../shell/DockProjectPullRequestReviewTool";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import {
  PullRequestCatalogContext,
  type PullRequestCatalog,
} from "../checkout/PullRequestReferenceCatalog";
import { CheckoutTurnChangedFilesCard } from "../checkout/CheckoutTurnChangedFilesCard";
import { ComposerInput } from "../composer/ComposerInput";
import { ThreadComposer } from "../composer/ThreadComposer";
import {
  FollowUpSuggestionContext,
  type ComposerOffers,
} from "../followUps/FollowUpSuggestionChips";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import { HomeSectionsView } from "../home/sections/HomeSectionsView";
import { HomeWidgetGallery } from "../home/sections/HomeWidgetGallery";
import type { HomeReadSources } from "../home/sections/reads/sources";
import { HomePage } from "../home/HomePage";
import type { WorkingNowThread } from "../home/workingNow";
import type { DecisionAccess } from "../decisions/decisionAccess";
import { InboxView } from "../inbox/InboxView";
import type { PendingRequestAnswerClients } from "../pendingRequests/pendingRequests";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantCard,
  OctantCardContent,
  OctantCardHeader,
  OctantCardTitle,
} from "../ui/base/OctantCard";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import { ComposerWorkPills } from "../composer/ComposerWorkPills";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { usePublishThreadTaskList } from "../transcript/threadTaskLists";
import {
  providersWithModels,
  SUBAGENT_RESULT_ENTRY,
  SUBAGENT_TRAY_ENTRIES,
  subagentsRead,
} from "./fixtures";
import { SubagentProvidersProvider } from "../agents/subagentProviders";
import { ThreadMessageQueue } from "../messageQueue/ThreadMessageQueue";
import type { ThreadMessageQueue as QueueState } from "../messageQueue/useThreadMessageQueue";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import type { ConnectorAppTurn } from "../transcript/ConnectorAppView";
import { SentMessageText } from "../transcript/SentMessageText";
import { TurnActions } from "../transcript/TurnActions";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { TurnHeader, TurnLiveLine, TurnTime } from "../transcript/TurnHeader";
import { runningCommand, runningStepTitle, type TurnActivity } from "../transcript/turnActivity";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import {
  ThreadReferencesContext,
  type ThreadReferenceLists,
} from "../threadReferences/ThreadReferences";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import type { TrackerReferenceResolvePorts } from "../tracker/trackerReferenceResolve";
import {
  CODE_PROJECT,
  modelPickerGroups,
  planUsageClient,
  RAIL_ACCOUNTS,
  VISUAL_NOW,
} from "./fixtures";
import { scriptLiteral } from "./runningPageStub";
import {
  BROWSER_CAPTURES,
  BROWSER_TAB,
  browserCapturesClient,
  browserClient,
  browserFindHostBridge,
  browserLivePageClient,
  FILES_VIEW,
  OPEN_FILE_PATH,
  filesController,
  filesListingClient,
  REVIEW_PROJECTION,
  reviewClient,
  SURFACE_IDS,
  TERMINAL_RESULT,
  terminalClient,
} from "./surfaceFixtures";

/**
 * Scenes for the surfaces a checkout thread works in: its transcript, and the
 * Terminal, Files, Review and Browser panes beside it, each drawn by the real
 * components over fixed data with no host behind them.
 */

const noop = (): void => undefined;

/** An instant `seconds` before the page's fixed now. */
function beforeNow(seconds: number): string {
  return new Date(Date.parse(VISUAL_NOW) - seconds * 1_000).toISOString();
}

/** The first turn's steps, settled: a read, an edit and the command that checked it. */
const SETTLED_ACTIVITY: TurnActivity = {
  reasoning: "",
  rows: [
    {
      kind: "tool",
      id: "call-read",
      toolName: "Read",
      state: "completed",
      summary: "apps/web/src/composer/ThreadComposer.tsx",
      durationMs: 120,
    },
    {
      kind: "tool",
      id: "call-edit",
      toolName: "Edit",
      state: "completed",
      summary: "apps/web/src/composer/ThreadComposer.tsx",
      durationMs: 340,
    },
    {
      kind: "tool",
      id: "call-test",
      toolName: "Bash",
      state: "completed",
      summary: "bun run test apps/web/src/composer",
      durationMs: 8_400,
    },
  ],
};

/** The second turn, still working: a read done and the full suite running. */
const RUNNING_ACTIVITY: TurnActivity = {
  reasoning: "",
  rows: [
    {
      kind: "tool",
      id: "call-read-2",
      toolName: "Read",
      state: "completed",
      summary: "apps/web/package.json",
      durationMs: 90,
    },
    {
      kind: "tool",
      id: "call-suite",
      toolName: "Bash",
      state: "running",
      summary: "bun run test",
    },
  ],
};

const REPLY = `The editor lost focus because it was keyed by the draft revision, so every send remounted it.

- \`ThreadComposer\` now keys the editor by the thread, not the draft.
- Focus returns to the editor once the send resolves.
- The composer tests pass: 14 of 14.

\`\`\`tsx
<ComposerInput
  key={threadId}
  autoFocus={!sending}
  onSubmit={send}
/>
\`\`\`

Run \`bun run test apps/web/src/composer\` to check it again.`;

const CHANGED_FILES: CheckoutTurnChangedFiles = {
  files: [
    {
      path: "apps/web/src/composer/ThreadComposer.tsx" as CodeRelativePath,
      insertions: 6,
      deletions: 3,
    },
    {
      path: "apps/web/src/composer/ThreadComposer.test.tsx" as CodeRelativePath,
      insertions: 18,
      deletions: 0,
    },
  ],
  total: 2,
  truncated: false,
};

const FINISHED_RECEIPT: ThreadFinishedReceipt = {
  receipt: {
    receiptId: decodeFinishedReceiptId("11111111-1111-4111-8111-111111111111"),
    threadId: "22222222-2222-4222-8222-222222222222",
    mode: THREAD_ROUTE.checkout,
    projectId: decodeProjectId("00000000-0000-4000-8000-000000000101"),
    turnId: "turn-1",
    summary: "The composer keeps focus after a send, and its tests prove it.",
    items: [
      {
        kind: "check",
        label: "bun run test apps/web/src/composer",
        command: "bun run test apps/web/src/composer",
        status: "proven",
        exitCode: 0,
        outputTail: "14 passed (14)",
      },
    ],
    diff: { status: "observed", changedFiles: 2, insertions: 24, deletions: 3 },
    recordedAt: decodeUtcTimestamp(beforeNow(60)),
  },
  status: "proven",
  stale: false,
  provenCount: 1,
  claimedCount: 0,
  failedCount: 0,
  unavailableCount: 0,
};

export function UserTurn(props: { readonly text: string; readonly at: string }) {
  return (
    <article aria-label="Your message" className="checkout-workspace__message turn-user">
      <div className="bubble">
        <SentMessageText text={props.text} />
      </div>
      <TurnTime at={props.at} copyValue={props.text} />
    </article>
  );
}

/**
 * A checkout thread's transcript as the workspace lays it out: a settled turn
 * (its steps folded, then opened by the scene; the markdown reply, its code
 * in the editor's colours; the files it changed, the finished receipt and its
 * actions) and a second turn still
 * running a command. Built from the same parts and classes
 * `CheckoutWorkspace` draws a turn with, minus the controller behind them.
 */
function CheckoutTranscriptScene() {
  const startedAt = beforeNow(14);
  const liveCommand = runningCommand(RUNNING_ACTIVITY, startedAt);
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <UserTurn
            at={beforeNow(180)}
            text="The composer loses focus after I send. Find the cause, fix it and prove it."
          />
          <article
            aria-label="Assistant message"
            className="checkout-workspace__message turn-agent"
          >
            <TurnActivityRows activity={SETTLED_ACTIVITY} running={false} settled />
            <AssistantMessageBody body={REPLY} />
            <CheckoutTurnChangedFilesCard changedFiles={CHANGED_FILES} proof={FINISHED_RECEIPT} />
            <TurnActions
              answeredBy={{ modelId: "Octant Code", providerInstanceId: undefined }}
              at={beforeNow(60)}
              copyValue={REPLY}
              latest={false}
              outcome="completed"
              workedFor="Worked for 1m 52s"
            />
          </article>
          <UserTurn at={beforeNow(20)} text="Run the whole suite as well." />
          <article
            aria-label="Assistant message"
            className="checkout-workspace__message turn-agent"
          >
            <TurnHeader outcome="running" startedAt={startedAt} />
            <TurnActivityRows activity={RUNNING_ACTIVITY} running liveCommand={liveCommand} />
            <TurnLiveLine
              outcome="running"
              startedAt={startedAt}
              step={runningStepTitle(RUNNING_ACTIVITY)}
              liveCommand={liveCommand}
            />
          </article>
        </div>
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
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
        }}
      />
    </section>
  );
}

const REFERENCES_PROJECT_ID = CODE_PROJECT.id;

/** A thread the window lists, named in the person's message. */
const REFERENCED_THREAD_LISTS: ThreadReferenceLists = {
  [THREAD_ROUTE.text]: [],
  [THREAD_ROUTE.folder]: [],
  [THREAD_ROUTE.checkout]: [
    {
      threadId: "33333333-3333-4333-8333-333333333331",
      title: "Composer focus",
      projectId: String(REFERENCES_PROJECT_ID),
      activity: "working",
      turnStartedAt: beforeNow(840),
    },
  ],
  withProviderMark: (thread) => thread,
  projects: [{ id: String(REFERENCES_PROJECT_ID), name: "Octant" }],
  onOpen: noop,
};

const REFERENCED_PULL_REQUEST = {
  identity: {
    projectId: REFERENCES_PROJECT_ID,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 42,
  },
  title: "Keep the composer focused after send",
  state: "merged" as const,
};

const REFERENCE_CATALOG: PullRequestCatalog = {
  connectedRepositories: new Map([["octant/octant", REFERENCES_PROJECT_ID]]),
  entriesByKey: new Map([["octant/octant#42", REFERENCED_PULL_REQUEST]]),
  entriesByProjectNumber: new Map([
    [`${String(REFERENCES_PROJECT_ID)}:42`, REFERENCED_PULL_REQUEST],
  ]),
};

const REFERENCE_TRACKERS: TrackerReferenceResolvePorts = {
  github: {
    available: true,
    readIssue: async () => ({
      kind: "resolved",
      title: "Caret jumps to the start after send",
      url: "https://github.com/octant/octant/issues/12",
      state: "open",
    }),
  },
  linear: {
    available: true,
    getIssue: async () => ({
      kind: "resolved",
      title: "Focus returns to the composer",
      url: "https://linear.app/example/issue/TEAM-99",
      state: "open",
    }),
  },
};

const REFERENCES_REPLY = `The fix is in the [composer guide](https://example.com/guide) and follows the [focus rules](https://example.com/focus) for every input.

It landed in https://github.com/octant/octant/pull/42, closes octant/octant#12 and finishes #TEAM-99. The change is in \`apps/web/src/composer/ThreadComposer.tsx\`.

| Check | Result |
| --- | --- |
| Composer tests | 14 passed |
| Focus after send | Kept |`;

/**
 * How links and references read in a thread: the person's message naming a
 * thread, and a reply with two links, a pull request, a GitHub issue, a Linear
 * issue, a file path and a small table, each kind drawn by the one recipe.
 */
function ReadingReferencesScene() {
  return (
    <TrackerReferenceProvider ports={REFERENCE_TRACKERS}>
      <ThreadReferencesContext value={REFERENCED_THREAD_LISTS}>
        <PullRequestCatalogContext value={REFERENCE_CATALOG}>
          <MarkdownFileActionsContext value={{ openCitedFile: noop }}>
            <section aria-label="Thread conversation" className="checkout-workspace">
              <div className="checkout-workspace__conversation transcript-scroll">
                <div className="checkout-workspace__transcript thread-column">
                  <article
                    aria-label="Your message"
                    className="checkout-workspace__message turn-user"
                  >
                    <div className="bubble">
                      <SentMessageText
                        text="Pick up where #[Composer focus] left off and tell me where it landed."
                        threadMentionIds={["33333333-3333-4333-8333-333333333331"]}
                      />
                    </div>
                  </article>
                  <article
                    aria-label="Assistant message"
                    className="checkout-workspace__message turn-agent"
                  >
                    <AssistantMessageBody body={REFERENCES_REPLY} />
                  </article>
                </div>
              </div>
            </section>
          </MarkdownFileActionsContext>
        </PullRequestCatalogContext>
      </ThreadReferencesContext>
    </TrackerReferenceProvider>
  );
}

/** A queue the host holds: three messages wait, one of them long, and nothing sends. */
const HELD_QUEUE: QueueState = {
  snapshot: decodeThreadMessageQueueSnapshot({
    scope: { mode: THREAD_ROUTE.checkout, threadId: SURFACE_IDS.thread },
    version: 3,
    paused: false,
    holdReason: "binding-changed",
    items: [
      "What happened to the last turn?",
      "Run the composer tests again once the thread is back, and tell me which of them still fail. Include the output of the first failure, and say whether the focus fix is what broke it.",
      "Then open a pull request.",
    ].map((prompt, index) => ({
      messageId: `33333333-3333-4333-8333-33333333333${String(index)}`,
      status: "queued",
      revision: 0,
      createdAt: beforeNow(30 - index * 10),
      payload: { mode: THREAD_ROUTE.checkout, prompt },
      ...(index === 2 ? { waitsForNextTurn: true } : {}),
    })),
  }),
  available: true,
  busy: false,
  uncertain: false,
  message: undefined,
  enqueue: async () => "refused",
  change: async () => "refused",
  refresh: async () => undefined,
  retry: async () => undefined,
};

/**
 * A thread whose turn stopped and whose queue is held: the turn's status and
 * reason, then the composer with the queue above its prompt. The scene opens
 * the queue, so its rows and their controls are drawn.
 */
/**
 * The recipes a page's controls share, side by side: the solid primary beside
 * the ordinary way out, a status chip in each tone, a notice and a card in the
 * one in-page card recipe, and a tooltip whose words wrap. No other scene
 * draws a notice or a wrapped tooltip, so their look had no picture.
 */
function ControlRecipesScene() {
  return (
    <section
      aria-label="Control recipes"
      className="flex max-w-[640px] flex-col gap-4 p-6 text-(--oct-fg)"
    >
      <div className="flex items-center gap-2">
        <OctantButton type="button">Save changes</OctantButton>
        <OctantButton type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton type="button" variant="ghost">
          More
        </OctantButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <OctantStatusChip glyph="check" tone="positive">
          Passed
        </OctantStatusChip>
        <OctantStatusChip glyph="cross" tone="negative">
          Failing
        </OctantStatusChip>
        <OctantStatusChip glyph="clock" tone="progress">
          Running
        </OctantStatusChip>
        <OctantStatusChip tone="held">Needs you</OctantStatusChip>
        <OctantStatusChip tone="neutral">Draft</OctantStatusChip>
      </div>
      <OctantAlert title="This folder is not a repository" tone="warning">
        Choose a folder with a Git repository or create one here.
      </OctantAlert>
      <OctantAlert tone="danger">The provider signed out. Sign in again to continue.</OctantAlert>
      <OctantCard>
        <OctantCardHeader>
          <OctantCardTitle>Review settings</OctantCardTitle>
        </OctantCardHeader>
        <OctantCardContent>
          A card in the page wears the composer's surface, edge and corner.
        </OctantCardContent>
      </OctantCard>
      {/* Last, in a row of its own and opening downward: beside the buttons
          above, the open tooltip wrapped down over the fifth status chip, so the
          picture hid a chip behind the recipe it was meant to show. */}
      <div className="flex items-center gap-2">
        <OctantTooltip
          label="Moves the thread, its checkout and its uncommitted work to the other computer, and keeps a copy here until the move is confirmed."
          align="start"
          side="bottom"
        >
          <OctantButton data-recipe="wrapped-tooltip" type="button" variant="secondary">
            Move thread
          </OctantButton>
        </OctantTooltip>
      </div>
    </section>
  );
}

function MessageQueueScene() {
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <UserTurn at={beforeNow(180)} text="Why did the composer tests fail on main?" />
          <article
            aria-label="Assistant message"
            className="checkout-workspace__message turn-agent"
          >
            <TurnHeader outcome="interrupted" reason="The provider stopped before it replied." />
          </article>
        </div>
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
        queue={<ThreadMessageQueue interrupted queue={HELD_QUEUE} />}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
        }}
      />
    </section>
  );
}

const PILL_TASKS: ThreadTaskProgress = {
  running: true,
  tasks: (
    [
      ["completed", "Find every place that draws a total"],
      ["completed", "Round once in total.ts"],
      ["completed", "Check the invoice email"],
      ["running", "Check the invoice PDF"],
      ["pending", "Open a pull request"],
    ] as const
  ).map(([state, summary], index) => ({ id: String(index), state, summary })),
};

const QUEUED_MESSAGES: QueueState = {
  ...HELD_QUEUE,
  snapshot: decodeThreadMessageQueueSnapshot({
    scope: { mode: THREAD_ROUTE.checkout, threadId: SURFACE_IDS.thread },
    version: 4,
    paused: false,
    items: ["Then open a pull request.", "And tell me what you left out."].map((prompt, index) => ({
      messageId: `33333333-3333-4333-8333-33333333334${String(index)}`,
      status: "queued",
      revision: 0,
      createdAt: beforeNow(30 - index * 10),
      payload: { mode: THREAD_ROUTE.checkout, prompt },
    })),
  }),
};

const PILL_PROVIDERS = providersWithModels();

/** The thread's agents on two providers, whose marks lead their rows. */
const PILL_AGENTS = [...SUBAGENT_TRAY_ENTRIES, SUBAGENT_RESULT_ENTRY].map((entry, index) => {
  const provider = index % 3 === 1 ? PILL_PROVIDERS.codex : PILL_PROVIDERS.claude;
  return {
    ...entry,
    route: {
      requestedProviderInstanceId: provider.id,
      requestedModelId: "model-fast",
      executionProviderInstanceId: provider.id,
      executionModelId: "model-fast",
      poolDerived: false,
    },
  };
});

/** A thread at work: its agents, its task list and its queue as pills over the composer. */
function ComposerPillsScene() {
  usePublishThreadTaskList(SURFACE_IDS.thread, PILL_TASKS);
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <UserTurn at={beforeNow(180)} text="Round the total the same way everywhere." />
        </div>
      </div>
      <SubagentProvidersProvider
        instances={PILL_PROVIDERS.instances}
        observedByInstance={PILL_PROVIDERS.observedByInstance}
        showMarks
      >
        <ThreadSubagentsContext value={subagentsRead(PILL_AGENTS)}>
          <ThreadSubagentOpenContext value={noop}>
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
              queue={
                <>
                  <ComposerWorkPills threadId={SURFACE_IDS.thread} working />
                  <ThreadMessageQueue interrupted={false} queue={QUEUED_MESSAGES} />
                </>
              }
              row={{
                actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
                access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
              }}
            />
          </ThreadSubagentOpenContext>
        </ThreadSubagentsContext>
      </SubagentProvidersProvider>
    </section>
  );
}

/** What the latest reply offered next: a task for a thread of its own, and one for this thread. */
const FOLLOW_UP_OFFERS: ComposerOffers = {
  client: {
    suggestions: async () =>
      decodeThreadFollowUpSuggestions({
        threadId: SURFACE_IDS.thread,
        mode: THREAD_ROUTE.checkout,
        projectId: CODE_PROJECT.id,
        suggestedBy: {
          providerInstanceId: "66000000-0000-4000-8000-000000000001",
          modelId: "model-fast",
        },
        followUps: {
          turnId: "66000000-0000-4000-8000-0000000000d1",
          suggestions: [
            {
              id: "66000000-0000-4000-8000-0000000000e1",
              title: "Round the invoice PDF the same way",
              prompt:
                "Use roundTotal from total.ts in the invoice PDF, add a test for a total that ends in half a cent, and check that the email and the PDF show the same amount.",
              target: "new-worktree",
            },
            {
              id: "66000000-0000-4000-8000-0000000000e2",
              title: "Open a pull request",
              prompt: "Open a pull request with what changed and how it was checked.",
              target: "same-thread",
            },
          ],
        },
        activatedFollowUpIds: [],
      }),
    preview: async () => await new Promise<never>(noop),
    activate: async () => await new Promise<never>(noop),
    dismiss: async () => await new Promise<never>(noop),
  },
  threadId: SURFACE_IDS.thread,
  mode: THREAD_ROUTE.checkout,
  onCreated: noop,
};

/** A finished turn whose reply offered what to do next, as cards over the composer. */
function FollowUpCardsScene() {
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <UserTurn at={beforeNow(180)} text="Round the total the same way everywhere." />
        </div>
      </div>
      <FollowUpSuggestionContext value={FOLLOW_UP_OFFERS}>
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
          row={{
            actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
            access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
          }}
        />
      </FollowUpSuggestionContext>
    </section>
  );
}

const CI_PROJECT = CODE_PROJECT.id;

/** Two open pull requests with failing checks, one of them failing twice. */
const CI_FAILURES_VIEW = decodeCodeProjectPullRequestView({
  version: 1,
  query: { version: 1 },
  projects: [
    {
      kind: "connected",
      projectId: CI_PROJECT,
      projectName: "Octant",
      repositoryOwner: "octant",
      repositoryName: "octant",
    },
  ],
  rows: [
    { number: 3045, title: "Use a thread's Simulator from the phone", branch: "feature/simulator" },
    { number: 3044, title: "Stop capping streams", branch: "feature/streams" },
  ].map((pull, index) => ({
    projectId: CI_PROJECT,
    projectName: "Octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: pull.number,
    title: pull.title,
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "ada",
    baseBranch: "main",
    headBranch: pull.branch,
    updatedAt: beforeNow(3_600),
    checks: "failing",
    review: "pending",
    linkedThreads: [],
    failingChecks:
      index === 0
        ? [
            {
              name: "Exercise the offline demo on an owned iOS Simulator",
              completedAt: beforeNow(7_200),
            },
            { name: "Format, lint, typecheck, test, build", completedAt: beforeNow(10_800) },
          ]
        : [{ name: "Format, lint, typecheck, build", completedAt: beforeNow(10_800) }],
  })),
  repositoriesTruncated: false,
  pullRequestsTruncated: false,
  freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
  generatedAt: VISUAL_NOW,
});

/** Each of This week's counts: a count for the range, no rows to page. */
async function homeActivityRead(query: ActivityQuery): Promise<ActivityView> {
  const counts = {
    "prs-merged": 12,
    "issues-closed": 3,
    "releases-published": 1,
    runs: 9,
  } as const;
  const card = query.kind === "read" ? query.card : "runs";
  return decodeActivityView({
    status: "ready",
    source: card === "runs" ? "octant" : "github",
    checkedAt: VISUAL_NOW,
    count: counts[card],
    ...(card === "runs" ? { finished: { successful: 9, failed: 2, canceled: 1 } } : {}),
    records: [],
  });
}

/**
 * Today's turns as the host groups them, at the same local hours of the
 * scene's fixed morning: a quiet night, then a busy hour before nine.
 */
async function homeTurnsRead(): Promise<TurnDiagnosticsReport> {
  const turns: ReadonlyArray<readonly [number, number, "end-of-turn" | "failed"]> = [
    [1, 10, "end-of-turn"],
    [6, 20, "end-of-turn"],
    [7, 5, "end-of-turn"],
    [7, 40, "end-of-turn"],
    [8, 5, "end-of-turn"],
    [8, 15, "failed"],
    [8, 30, "end-of-turn"],
    [8, 50, "end-of-turn"],
  ];
  return buildTurnDiagnosticsReport(
    turns.map(([hour, minute, stopReason]) => {
      const ended = new Date();
      ended.setHours(hour, minute, 0, 0);
      return decodeTurnMetricsRecord({
        threadId: "66000000-0000-4000-8000-0000000000c1",
        mode: THREAD_ROUTE.checkout,
        providerInstanceId: "66000000-0000-4000-8000-000000000001",
        modelId: "model-fast",
        stopReason,
        metrics: { precision: "unavailable", wallMs: 1_000 },
        startedAt: new Date(ended.getTime() - 1_000).toISOString(),
        endedAt: ended.toISOString(),
      });
    }),
    { generatedAt: VISUAL_NOW, bucket: "hour", timeZone: "UTC" },
  );
}

/** A thread the window lists, `minutesAgo` since it last moved. */
function homeThread(
  id: string,
  title: string,
  minutesAgo: number,
  activity: "working" | "idle",
): WorkingNowThread {
  return {
    mode: THREAD_ROUTE.checkout,
    thread: {
      threadId: id,
      title,
      activity,
      projectId: String(CI_PROJECT),
      updatedAt: beforeNow(minutesAgo * 60),
      ...(activity === "working" ? { turnStartedAt: beforeNow(minutesAgo * 60) } : {}),
    },
  };
}

const HOME_THREADS: ReadonlyArray<WorkingNowThread> = [
  homeThread("thread-simulator", "Use a thread's Simulator from the phone", 4, "working"),
  homeThread("thread-streams", "Stop capping streams", 11, "working"),
  homeThread("thread-settings", "Tidy the settings pages", 12, "idle"),
  homeThread("thread-tray", "Draw the tools as one tray", 95, "idle"),
  homeThread("thread-search", "Search threads in place from the sidebar", 240, "idle"),
];

/** Two pull requests waiting on Ada's review, then two of her own. */
const HOME_PULL_REQUESTS = decodeCodeProjectPullRequestView({
  ...CI_FAILURES_VIEW,
  rows: [
    ...[
      { number: 3051, title: "Keep Home still while it loads", author: "grace" },
      { number: 3049, title: "Answer a request from its row", author: "linus" },
    ].map((pull) => ({
      ...CI_FAILURES_VIEW.rows[0],
      number: pull.number,
      title: pull.title,
      author: pull.author,
      headBranch: `feature/${String(pull.number)}`,
      checks: "passing" as const,
      reviewRequestedFrom: ["ada"],
      failingChecks: [],
    })),
    ...CI_FAILURES_VIEW.rows,
  ],
});

const HOME_LINEAR_ISSUES = [
  {
    id: "linear-1",
    identifier: "ENG-212",
    title: "Name the computer a handover came from",
    at: 50,
  },
  { id: "linear-2", identifier: "ENG-209", title: "Say when Pull requests last looked", at: 180 },
  { id: "linear-3", identifier: "ENG-204", title: "Keep a failed read's last answer", at: 600 },
].map((issue) => ({
  id: issue.id,
  identifier: issue.identifier,
  title: issue.title,
  url: `https://linear.app/team/issue/${issue.identifier}`,
  state: { name: "Todo", type: "unstarted" },
  teamId: "team-1",
  teamKey: "ENG",
  createdAt: beforeNow(issue.at * 60),
  updatedAt: beforeNow(issue.at * 60),
}));

/** One approval waiting on the person, as the host lists it. */
const HOME_APPROVAL = {
  mode: THREAD_ROUTE.checkout,
  kind: "approval",
  projectId: String(CI_PROJECT),
  threadId: "thread-release",
  threadTitle: "Publish the release for the activity panel",
  text: "Run: bun run release",
  approves: "tool-call",
  requestedAt: beforeNow(240),
  answer: { threadId: "thread-release", checkoutId: "checkout-1", approvalId: "approval-1" },
};

const HOME_PROJECT_NAMES = new Map([[String(CI_PROJECT), "Octant"]]);

/** Finished threads as the host's board lists them: with a pull request, with files, with neither. */
const HOME_FINISHED = [
  {
    tail: "01",
    title: "Tidy the settings pages",
    minutesAgo: 12,
    files: 9,
    pullRequest: 3040,
  },
  { tail: "02", title: "Draw the tools as one tray", minutesAgo: 95, files: 4 },
  { tail: "03", title: "Search threads in place from the sidebar", minutesAgo: 240, files: 0 },
].map(({ tail, title, minutesAgo, files, pullRequest }) => {
  const checkoutId = "11111111-1111-4111-8111-1111111111c1";
  const card = decodeCodeBoardCard({
    threadId: `22222222-2222-4222-8222-2222222223${tail}`,
    projectId: CI_PROJECT,
    checkoutId,
    checkoutKind: "managed-worktree",
    title,
    status: "waiting",
    statusReason: "delivery-waiting",
    outcomeKind: "opened-pr",
    deliverySatisfaction: "waiting",
    providerInstanceId: "66000000-0000-4000-8000-000000000001",
    modelId: "model-fast",
    executing: false,
    worktree: { kind: "unavailable", checkoutId },
    changedFiles:
      files === 0
        ? { kind: "unavailable" }
        : {
            kind: "observed",
            freshness: "fresh",
            changedPathCount: files,
            stagedCount: 0,
            committedAhead: 1,
            workingTreeClean: true,
            insertions: files * 12,
            deletions: files * 3,
          },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    pullRequestSummaries: {
      items:
        pullRequest === undefined
          ? []
          : [
              {
                identity: {
                  projectId: CI_PROJECT,
                  repositoryOwner: "octant",
                  repositoryName: "octant",
                  number: pullRequest,
                },
                title,
                state: "open",
                checks: "passing",
                review: "approved",
                mergeability: "mergeable",
                freshness: "fresh",
                readyToMerge: false,
              },
            ],
      hiddenCount: 0,
    },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    planProgress: { kind: "none" },
    recovery: { kind: "ok" },
    githubFreshness: "fresh",
    followUp: false,
    lastMeaningfulActivityAt: beforeNow(minutesAgo * 60),
  });
  return {
    threadId: String(card.threadId),
    projectId: card.projectId,
    status: card.status,
    statusReason: card.statusReason,
    lastMeaningfulActivityAt: card.lastMeaningfulActivityAt,
    executing: card.executing,
    card,
  };
});

function homeSources(): HomeReadSources {
  const now = Date.parse(VISUAL_NOW);
  const pullRequests = {
    availability: { status: "available" },
    viewerLogin: "ada",
    load: async () => HOME_PULL_REQUESTS,
    onOpenRow: noop,
    onOpenAll: noop,
  } as const;
  return {
    mode: THREAD_ROUTE.checkout,
    now,
    needsYou: {
      pendingRequestClient: {
        list: async () => ({ requests: [HOME_APPROVAL], truncated: false }),
      },
      answerClients: {},
      feedRevision: 0,
      settings: {},
      workspace: {},
      modes: [THREAD_ROUTE.checkout],
      projectNames: HOME_PROJECT_NAMES,
      threadProviders: new Map(),
      now,
      onOpenThread: noop,
      onOpenInbox: noop,
    } as never,
    workingNow: {
      agentRunClient: undefined,
      runRevision: 0,
      now,
      onOpenRow: noop,
      onOpenRunning: noop,
      threads: HOME_THREADS,
      modes: [THREAD_ROUTE.checkout],
      projectNames: HOME_PROJECT_NAMES,
      providers: new Map(),
      boardFacts: new Map(),
    },
    board: { status: "ready", entries: HOME_FINISHED, reread: noop, onOpenEntry: noop },
    finished: {
      threads: HOME_FINISHED.map(({ card }) => ({
        mode: THREAD_ROUTE.checkout,
        thread: {
          threadId: String(card.threadId),
          title: card.title,
          activity: "unread",
          projectId: String(card.projectId),
          updatedAt: card.lastMeaningfulActivityAt ?? VISUAL_NOW,
        },
      })),
      projectNames: HOME_PROJECT_NAMES,
      onOpenThread: noop,
      onReview: noop,
      onOpenAll: noop,
    },
    pullRequests,
    recentWork: {
      threads: HOME_THREADS,
      projectNames: HOME_PROJECT_NAMES,
      onOpenThread: noop,
      listedInSidebar: true,
    },
    issues: {
      loadOpenLinearIssues: async () => ({ rows: HOME_LINEAR_ISSUES as never }),
      onPickIssue: noop,
      onPickLinear: noop,
      onOpenAll: noop,
    },
    services: { client: undefined, canOpen: () => false, onOpenTarget: noop },
    computers: {
      hosts: [
        { hostId: "local", name: "This Mac", connection: "connected", figuresAllowed: false },
      ],
      launchHostId: "local",
      agentRunClient: undefined,
      runRevision: 0,
      now,
      readResources: async () => ({ status: "refused" }),
      onOpenRunning: noop,
      onOpenAll: noop,
    },
    automations: undefined,
    failingChecks: {
      availability: pullRequests.availability,
      currentBranches: [],
      now,
      onStartFix: noop,
    },
    repositories: {
      availability: { status: "unavailable", sentence: "GitHub is off." },
      client: undefined,
      localRepositoryKeys: new Set(),
      onClone: noop,
    },
    branchesToPush: {
      availability: {
        status: "unavailable",
        sentence: "Branches with work to push are only checked on this computer.",
      },
      read: undefined,
      onPush: noop,
    },
    pinnedThreads: {
      threads: [],
      projectNames: HOME_PROJECT_NAMES,
      onOpenThread: noop,
    },
    turns: { client: { diagnostics: homeTurnsRead } },
    activity: {
      read: homeActivityRead,
      choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
      onOpenThread: noop,
      weekStartsOn: 1,
    },
    onOpenUsage: noop,
  };
}

/** Matches once a busy Home's sections have read their rows. */
export const BUSY_HOME_READY =
  '.home-page:has([data-widget="pull-requests"][data-state="ready"]):has([data-widget="needs-you"][data-state="ready"]):has([data-widget="activity"][data-state="ready"])';

/**
 * Home with work on it: its title and counts, what needs the person, what
 * works and what finished, then pull requests, with the plan's limits and the
 * week's numbers beside them. The ground scenes draw it too, to show its rows
 * on the page's veil over each ground.
 */
export function BusyHome() {
  return (
    <HomePage
      counts={{ needYou: 1, working: 2, finished: 3 }}
      customization={{ order: [], visibility: [] }}
      displayName="Grace"
      onCustomizationChange={noop}
      onNewThread={noop}
      sources={homeSources()}
    />
  );
}

function HomePageScene() {
  return (
    <div className="visual-check__pane">
      <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
        <BusyHome />
      </PlanUsageProvider>
    </div>
  );
}

/**
 * Home's sources on a host where every read answers with nothing: no request
 * waits, nothing works, no pull request or issue is open, no turn ran today
 * and This week counted none.
 */
function homeEmptySources(): HomeReadSources {
  const full = homeSources();
  const empty = { ...CI_FAILURES_VIEW, rows: [] };
  return {
    ...full,
    needsYou: {
      ...full.needsYou,
      pendingRequestClient: { list: async () => ({ requests: [], truncated: false }) },
    } as never,
    workingNow: { ...full.workingNow, threads: [] },
    board: { ...full.board, entries: [] },
    finished: { ...full.finished, threads: [] },
    pullRequests: {
      ...full.pullRequests,
      load: async () => decodeCodeProjectPullRequestView(empty),
    },
    recentWork: { ...full.recentWork, threads: [] },
    issues: {
      loadOpenLinearIssues: async () => ({ rows: [] }),
      onPickIssue: noop,
      onPickLinear: noop,
      onOpenAll: noop,
    },
    turns: {
      client: {
        diagnostics: async () =>
          buildTurnDiagnosticsReport([], {
            generatedAt: VISUAL_NOW,
            bucket: "hour",
            timeZone: "UTC",
          }),
      },
    },
    ...(full.activity === undefined
      ? {}
      : {
          activity: {
            ...full.activity,
            read: async (query: ActivityQuery) => ({
              ...(await homeActivityRead(query)),
              count: 0,
            }),
          },
        }),
  };
}

/** Home when nothing waits, works or has finished, with whatever limits the window reads. */
export function QuietHome() {
  return (
    <HomePage
      counts={{ needYou: 0, working: 0, finished: 0 }}
      customization={{ order: [], visibility: [] }}
      displayName="Grace"
      onCustomizationChange={noop}
      onNewThread={noop}
      sources={homeEmptySources()}
    />
  );
}

/** A quiet Home with no plan limit either: its title and what an empty Home says. */
export function EmptyHome() {
  return (
    <PlanUsageProvider client={planUsageClient()} instances={[]}>
      <QuietHome />
    </PlanUsageProvider>
  );
}

function HomeEmptyScene() {
  return (
    <div className="visual-check__pane">
      <EmptyHome />
    </div>
  );
}

/**
 * The widget gallery as it floats over Home while the person arranges it: the
 * widgets Home does not show first, each with a line saying what it shows.
 */
function HomeWidgetGalleryScene() {
  return (
    <div className="visual-check__pane visual-check__pane--float">
      <HomeWidgetGallery
        onAdd={noop}
        onClose={noop}
        placed={new Set(homeSectionsOf({ order: [], visibility: [] }).map(({ id }) => id))}
      />
    </div>
  );
}

/**
 * Home while its page's code loads: the same header, with a place held only
 * for what the window already counts.
 */
function HomeOutlineScene() {
  return (
    <div className="visual-check__pane">
      <SurfaceLoading
        counts={{ needYou: 1, working: 2, finished: 3 }}
        displayName="Grace"
        requests={1}
        sections={[
          { id: "needs-you", rows: 1 },
          { id: "working-now", rows: 2 },
          { id: "finished", rows: 3 },
        ]}
        variant="home"
      />
    </div>
  );
}

/** Widgets a person adds from the gallery, each read from the same fixtures as Home's page. */
const GALLERY_SECTIONS: HomeSections = [
  { id: "ci-failures", column: "main" },
  { id: "computers", column: "main" },
  { id: "open-issues", column: "main" },
  { id: "running-services", column: "main" },
  { id: "automations", column: "main" },
];

/**
 * Home's sections from the gallery: CI failures and Open issues with their
 * rows. Computers has none to list here, and a section with nothing in it is
 * not drawn; the two this window cannot read are left out as well.
 */
function HomeGallerySections() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <HomeSectionsView
        counts={{ needYou: 1, working: 2, finished: 0 }}
        generation={0}
        onRefresh={noop}
        sections={GALLERY_SECTIONS}
        sources={homeSources()}
      />
    </div>
  );
}

const MORE_SECTIONS: HomeSections = [
  { id: "your-repositories", column: "main" },
  { id: "branches-to-push", column: "main" },
  { id: "routines-due-today", column: "main" },
  { id: "pinned-threads", column: "main" },
];

const HOME_REPOSITORIES: ReadonlyArray<GithubRepositoryRow> = [
  {
    nodeId: "R_octant_site",
    owner: "octant",
    name: "octant-site",
    visibility: "public",
    defaultBranch: "main",
    viewerPermission: "admin",
    capabilities: [],
    pushedAt: decodeUtcTimestamp(beforeNow(25 * 60)),
  },
  {
    nodeId: "R_octant_cli",
    owner: "octant",
    name: "octant-cli",
    visibility: "private",
    defaultBranch: "main",
    viewerPermission: "admin",
    capabilities: [],
    pushedAt: decodeUtcTimestamp(beforeNow(4 * 3_600)),
  },
  {
    nodeId: "R_acme_kit",
    owner: "acme",
    name: "design-kit",
    visibility: "internal",
    defaultBranch: "main",
    viewerPermission: "write",
    capabilities: [],
    host: "ghe.acme.internal",
    accountLogin: "ada",
    pushedAt: decodeUtcTimestamp(beforeNow(18 * 3_600)),
  },
];

const HOME_BRANCHES_TO_PUSH = decodeCodeBranchesToPushView({
  observedAt: VISUAL_NOW,
  branches: [
    {
      checkoutId: "11111111-1111-4111-8111-111111111101",
      projectId: CI_PROJECT,
      projectName: "Octant",
      branch: "feature/home-widgets",
      upstream: "origin/feature/home-widgets",
      commitsAhead: 2,
      threadId: "22222222-2222-4222-8222-222222222201",
      threadTitle: "Add Home widgets",
      observedAt: VISUAL_NOW,
    },
    {
      checkoutId: "11111111-1111-4111-8111-111111111102",
      projectId: CI_PROJECT,
      projectName: "Octant",
      branch: "main",
      upstream: "origin/main",
      commitsAhead: 1,
      observedAt: VISUAL_NOW,
    },
  ],
});

const decodeRoutineSummary = decodeHostAnswer(AutomationSummary);

const HOME_ROUTINES_DUE_TODAY: ReadonlyArray<AutomationSummary> = [
  decodeRoutineSummary({
    id: "33333333-3333-4333-8333-333333333301",
    displayName: "Morning PR triage",
    hostId: LOCAL_HOST_ID,
    mode: THREAD_ROUTE.checkout,
    projectId: CI_PROJECT,
    lifecycle: "enabled",
    definitionRevision: 1,
    trigger: {
      kind: "weekly-local",
      weekdays: [1, 2, 3, 4, 5],
      localTime: "10:30",
      timeZone: "UTC",
    },
    nextDueAt: "2026-08-18T10:30:00.000Z",
    latestRunLifecycle: "completed",
    version: 1,
    updatedAt: VISUAL_NOW,
  }),
  decodeRoutineSummary({
    id: "33333333-3333-4333-8333-333333333302",
    displayName: "Dependency audit",
    hostId: LOCAL_HOST_ID,
    mode: THREAD_ROUTE.checkout,
    projectId: CI_PROJECT,
    lifecycle: "enabled",
    definitionRevision: 1,
    trigger: { kind: "weekly-local", weekdays: [2], localTime: "15:00", timeZone: "UTC" },
    nextDueAt: "2026-08-18T15:00:00.000Z",
    version: 1,
    updatedAt: VISUAL_NOW,
  }),
];

/** Home's sources with the gallery's other reads answered too. */
function homeMoreSources(): HomeReadSources {
  return {
    ...homeSources(),
    repositories: {
      availability: { status: "available" },
      client: {
        readCatalogue: async () => ({
          kind: "repositories" as const,
          page: {
            rows: HOME_REPOSITORIES,
            hasNextPage: false,
            freshness: { status: "fresh" as const },
          },
        }),
      } as never,
      localRepositoryKeys: new Set(),
      onClone: noop,
      onOpenAll: noop,
    },
    branchesToPush: {
      availability: { status: "available" },
      read: async () => HOME_BRANCHES_TO_PUSH,
      onPush: noop,
    },
    automations: {
      client: { list: async () => ({ items: HOME_ROUTINES_DUE_TODAY }) } as never,
      projectNames: HOME_PROJECT_NAMES,
      timeZone: "UTC",
      onOpen: noop,
      onOpenAll: noop,
    },
    pinnedThreads: {
      threads: [
        {
          threadId: "pinned-1",
          title: "Ship Home widgets",
          projectId: String(CI_PROJECT),
          pinned: true,
          lifecycle: "active",
          executing: true,
          branch: "feature/home-widgets",
          updatedAt: beforeNow(5 * 60),
        },
        {
          threadId: "pinned-2",
          title: "Release checklist",
          projectId: String(CI_PROJECT),
          pinned: true,
          lifecycle: "active",
          awaitingInput: true,
          awaitingKind: "approval",
          branch: "release/1.2",
          updatedAt: beforeNow(18 * 60),
        },
      ],
      projectNames: HOME_PROJECT_NAMES,
      onOpenThread: noop,
    },
  };
}

/** Four more of the gallery's widgets: Your repositories, Branches with work to push, Routines due today and Pinned threads. */
function HomeMoreWidgetsScene() {
  return (
    <div className="visual-check__pane visual-check__pane--padded">
      <HomeSectionsView
        counts={{ needYou: 1, working: 2, finished: 0 }}
        generation={0}
        onRefresh={noop}
        sections={MORE_SECTIONS}
        sources={homeMoreSources()}
      />
    </div>
  );
}

/** A tool pane as the dock or the bottom panel holds it, filling the window. */
function ToolPane(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section aria-label={props.label} className="visual-check__tool">
      {props.children}
    </section>
  );
}

/**
 * The thread's shell, running and quiet, with the session the journal replays:
 * a status, a test run with a failure, and the prompt. The live stream stays
 * open and silent, so nothing is appended after the replay draws.
 */
function TerminalScene() {
  return (
    <ToolPane label="Terminal">
      <CodeTerminalPane
        client={terminalClient()}
        createOperationId={() => SURFACE_IDS.operation}
        executionPolicy="full-access"
        onAddSelectionToThread={noop}
        onOpenAnotherTerminal={noop}
        result={TERMINAL_RESULT}
        scope={{ checkoutId: SURFACE_IDS.checkout, threadId: SURFACE_IDS.thread }}
      />
    </ToolPane>
  );
}

/** The file a reply cited, which the tool opens as it is drawn. */
const FILES_REQUEST = { file: { path: OPEN_FILE_PATH } };

/** A changed file open beside the checkout's tree, which opens its folders down to it. */
function FilesScene() {
  return (
    <ToolPane label="Files">
      <CodeFilesViewer
        controller={filesController()}
        explorer={{
          threadId: SURFACE_IDS.thread,
          checkoutId: SURFACE_IDS.checkout,
          client: filesListingClient(),
        }}
        onOpenInMainArea={noop}
        onReviewFile={noop}
        requestedFile={FILES_REQUEST}
        view={FILES_VIEW}
      />
    </ToolPane>
  );
}

/** The checkout's changes in Review: a small edit with its context, and a new test file. */
function ReviewScene() {
  return (
    <ToolPane label="Review">
      <CodeDiffPane
        client={reviewClient()}
        diff={REVIEW_PROJECTION}
        executionPolicy="full-access"
        onCommit={noop}
        onOpenFile={noop}
      />
    </ToolPane>
  );
}

const SCENE_PULL_REQUEST_DETAIL_VIEW = decodeCodeProjectPullRequestDetailView({
  version: 1,
  query: {
    projectId: decodeProjectId("00000000-0000-4000-8000-000000000901"),
    repositoryOwner: "Ogard-Labs",
    repositoryName: "octant",
    number: 42,
  },
  detail: {
    state: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    number: 42,
    url: "https://github.com/Ogard-Labs/octant/pull/42",
    title: "Group Environment in work order and open pull requests beside the thread",
    pullRequestState: "open",
    baseRepository: "Ogard-Labs/octant",
    baseBranch: "main",
    headRepository: "Ogard-Labs/octant",
    headBranch: "feature/environment-work-order",
    headSha: "a".repeat(40),
    author: "ada",
    mergeability: "mergeable",
    matchesDeliveryBranch: false,
    description: [
      "Regroups Environment into five plain sections and gives each pull request its own `#42` side-panel tab.",
      "",
      "| Surface | Change | Scope |",
      "| --- | --- | --- |",
      "| Environment | Five plain groups in work order | Code, Work, Chat |",
      "| Side panel | Dedicated `#N` pull request tab | Local `Review` stays untouched |",
      "| Mentions | Quiet chips with local hover cards | Zero network reads |",
      "",
      "> Held header facts paint on the first frame while detail refreshes in the background.",
      "",
      "- Parse `changedFileCount` and `commitsAhead` from the existing `git status --branch` call",
      "- Wire one shared `PullRequestActionsMenu` across every pull request surface",
      "- [x] Update design specifications and visual scenes",
      "- [ ] Complete live packaged-app smoke",
    ].join("\n"),
    diff: "diff --git a/apps/web/src/environment/CheckoutEnvironment.tsx b/apps/web/src/environment/CheckoutEnvironment.tsx\n--- a/apps/web/src/environment/CheckoutEnvironment.tsx\n+++ b/apps/web/src/environment/CheckoutEnvironment.tsx\n@@ -1,3 +1,3 @@\n-export const legacy = true;\n+export const workOrder = true;\n",
    diffTruncated: false,
    commits: [
      {
        oid: "a".repeat(40),
        messageHeadline: "Group Environment in work order",
        author: "ada",
      },
    ],
    files: [
      {
        path: "apps/web/src/environment/CheckoutEnvironment.tsx",
        additions: 42,
        deletions: 18,
      },
      {
        path: "apps/web/src/checkout/PullRequestActionsMenu.tsx",
        additions: 112,
        deletions: 0,
      },
    ],
    checks: [
      { name: "Typecheck", state: "success" },
      { name: "Web tests", state: "success" },
    ],
    reviews: [{ author: "grace", state: "approved", body: "Looks clean." }],
    comments: [],
  },
  freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-18T08:55:00.000Z" },
  linkedThreads: [
    {
      threadId: SURFACE_IDS.thread,
      title: "Group Environment in work order",
    },
  ],
  generatedAt: VISUAL_NOW,
});

const SCENE_PULL_REQUEST_ACTIONS: PullRequestActions = {
  activeMode: THREAD_ROUTE.checkout,
  openInSidePanel: noop,
  openAsTab: noop,
  openInBrowser: noop,
  openInSystemBrowser: noop,
  copyLink: noop,
  addressOf: (identity) => githubPullRequestUrl(identity, "github.com"),
  unlinkFromThread: async () => ({ status: "ok" }),
};

function ThreadAutoFixOfferScene() {
  const [client] = useState(() => ({
    ...createCheckoutThreadClient({
      baseUrl: "http://127.0.0.1",
      windowCapability: "visual-check",
      fetch: async () => {
        throw new Error("No live requests in a visual check.");
      },
    }),
    queryProjectPullRequestSwitches: async () =>
      decodeCodeProjectPullRequestSwitchesView({
        version: 1,
        target: {
          projectId: CI_PROJECT,
          repositoryOwner: "octant",
          repositoryName: "app",
          number: 42,
        },
        mergeWhenReady: { status: "off" },
        autoFix: { status: "off" },
        autoFixAttempts: 3,
        generatedAt: VISUAL_NOW,
      }),
  }));
  return (
    <section className="checkout-workspace" aria-label="Thread conversation">
      <div className="thread-column">
        <ThreadWatchHandoff
          client={client}
          projectId={CI_PROJECT}
          threadId={SURFACE_IDS.thread}
          mayStartAutoFix
          onDismissLine={async () => true}
          followUp={{
            state: "open",
            origin: "automatic",
            threadId: SURFACE_IDS.thread,
            createdAt: decodeUtcTimestamp(VISUAL_NOW),
            triggerSequence: 1,
            acknowledgedThroughSequence: 0,
            reason:
              PULL_REQUEST_HANDOFF_HEADING +
              [AUTO_FIX_OFFER, MERGE_WHEN_READY_OFFER]
                .map((offer) => `octant/app#42 ${offer}`)
                .join("\n"),
          }}
        />
      </div>
    </section>
  );
}

/** The threads a parallel review started, with what each made, and one that did not start. */
function ParallelReviewScene() {
  const attempts = reviewedAttempts.entries.map((entry, index) => ({
    ...entry,
    threadId: `40000000-0000-4000-8000-00000000001${String(index)}`,
  }));
  return (
    <section className="checkout-workspace" aria-label="Thread conversation">
      <div className="thread-column">
        <LinkedThreadAggregateView
          onOpenThread={noop}
          aggregate={decodeLinkedThreadAggregate({
            aggregateId: "40000000-0000-4000-8000-000000000001",
            requestId: "40000000-0000-4000-8000-000000000002",
            sourceThreadId: SURFACE_IDS.thread,
            skillName: "review-in-parallel",
            requestedCount: 4,
            status: "partial",
            results: [
              ...attempts.map(({ label, threadId }, index) => ({
                targetIndex: index + 1,
                label,
                status: "created",
                threadId,
              })),
              {
                targetIndex: 4,
                label: "Attempt D",
                status: "rejected",
                reason: "The provider takes three threads at a time.",
              },
            ],
            createdAt: VISUAL_NOW,
            updatedAt: VISUAL_NOW,
          })}
          runs={{
            comparison: { ...reviewedAttempts, entries: attempts },
            busy: false,
            onBringHome: noop,
            onRefresh: noop,
          }}
        />
      </div>
    </section>
  );
}

/**
 * A pull request opened beside a thread in its own `#42` side-panel tab,
 * showing the styled GFM prose (table, blockquote, inline code, task list).
 */
function PullRequestSidePanelScene({ redraft = false }: { readonly redraft?: boolean } = {}) {
  const detail = SCENE_PULL_REQUEST_DETAIL_VIEW.detail;
  if (detail.state !== "observed") return null;
  return (
    <PullRequestActionsContext.Provider value={SCENE_PULL_REQUEST_ACTIONS}>
      <ToolPane label="#42">
        <ProjectPullRequestReviewPane
          detail={
            redraft
              ? {
                  ...detail,
                  bodySha256: "a".repeat(64),
                  description: "## Summary\n\nGroup Environment into five sections in work order.",
                }
              : detail
          }
          freshness={SCENE_PULL_REQUEST_DETAIL_VIEW.freshness}
          layout="side-panel"
          linkedThreads={SCENE_PULL_REQUEST_DETAIL_VIEW.linkedThreads.map((thread) =>
            redraft ? { ...thread, openedByPerson: { checkoutId: SURFACE_IDS.checkout } } : thread,
          )}
          {...(redraft
            ? {
                onAct: async () => ({ status: "done" as const }),
                onRedraftDescription: async () => ({
                  kind: "git-draft-state" as const,
                  operationId: SURFACE_IDS.operation,
                  purpose: "pull-request" as const,
                  state: "completed" as const,
                  title: detail.title,
                  body: "## Summary\n\nGroup Environment in work order and open pull requests beside the thread.\n\n## Checks\n\n- [x] Verify the side panel layout",
                }),
              }
            : {})}
          onMerge={async () => ({
            status: "refused",
            reason: "not-open",
          })}
          onOpenLinkedThread={noop}
          onRefresh={noop}
          onUnlinkFromThread={async () => ({ status: "ok" })}
          pullRequestTarget={SCENE_PULL_REQUEST_DETAIL_VIEW.query}
          updatedAt="2026-08-18T08:52:00.000Z"
        />
      </ToolPane>
    </PullRequestActionsContext.Provider>
  );
}

/**
 * The wide pull request page with its shared More actions menu opened,
 * exercising the full six-item menu and wide prose layout together.
 */
function PullRequestMenuScene() {
  const detail = SCENE_PULL_REQUEST_DETAIL_VIEW.detail;
  if (detail.state !== "observed") return null;
  return (
    <PullRequestActionsContext.Provider value={SCENE_PULL_REQUEST_ACTIONS}>
      <div className="visual-check__tool">
        <ProjectPullRequestReviewPane
          detail={detail}
          freshness={SCENE_PULL_REQUEST_DETAIL_VIEW.freshness}
          layout="page"
          linkedThreads={SCENE_PULL_REQUEST_DETAIL_VIEW.linkedThreads}
          onMerge={async () => ({
            status: "refused",
            reason: "not-open",
          })}
          onOpenLinkedThread={noop}
          onRefresh={noop}
          onUnlinkFromThread={async () => ({ status: "ok" })}
          pullRequestTarget={SCENE_PULL_REQUEST_DETAIL_VIEW.query}
          updatedAt="2026-08-18T08:52:00.000Z"
        />
      </div>
    </PullRequestActionsContext.Provider>
  );
}

/** The pull request with three tests newly skipped, one of them far down the tree. */
const TEST_SKIPS_DETAIL_VIEW = decodeCodeProjectPullRequestDetailView({
  ...SCENE_PULL_REQUEST_DETAIL_VIEW,
  detail: {
    ...SCENE_PULL_REQUEST_DETAIL_VIEW.detail,
    diff: [
      ["apps/web/src/environment/CheckoutEnvironment.test.tsx", 118, "keeps the order"],
      [
        "apps/web/src/environment/CheckoutEnvironment.test.tsx",
        204,
        "opens a pull request beside the thread when its number is pressed in the overview",
      ],
      ["packages/domain/src/workOrder.test.ts", 9, "sorts"],
    ]
      .map(([path, line, title]) =>
        [
          `diff --git a/${String(path)} b/${String(path)}`,
          `--- a/${String(path)}`,
          `+++ b/${String(path)}`,
          `@@ -${String(line)},0 +${String(line)},1 @@`,
          `+  it.skip("${String(title)}", () => {});`,
          "",
        ].join("\n"),
      )
      .join(""),
  },
});

/** The same pull request as a watch declared it ready, with the merge its row offers. */
function TestSkipsMergeScene() {
  const { detail, query } = TEST_SKIPS_DETAIL_VIEW;
  const row = CI_FAILURES_VIEW.rows[0];
  if (detail.state !== "observed" || row === undefined) return null;
  return (
    <div className="visual-check__tool">
      <RowWatchHandoff
        client={{
          queryProjectPullRequestDetail: async () => TEST_SKIPS_DETAIL_VIEW,
          mergeProjectPullRequest: async () => ({ status: "refused", reason: "not-open" }),
        }}
        onUpdated={noop}
        row={{
          ...row,
          ...query,
          title: detail.title,
          babysit: {
            threadId: SURFACE_IDS.thread,
            status: "ready",
            readyHeadSha: detail.headSha,
          },
        }}
      />
    </div>
  );
}

function TestSkipsScene() {
  const { detail, freshness, linkedThreads, query } = TEST_SKIPS_DETAIL_VIEW;
  if (detail.state !== "observed") return null;
  return (
    <PullRequestActionsContext.Provider value={SCENE_PULL_REQUEST_ACTIONS}>
      <div className="visual-check__tool">
        <ProjectPullRequestReviewPane
          detail={detail}
          freshness={freshness}
          layout="page"
          linkedThreads={linkedThreads}
          onMerge={async () => ({ status: "refused", reason: "not-open" })}
          onOpenLinkedThread={noop}
          onRefresh={noop}
          pullRequestTarget={query}
          updatedAt="2026-08-18T08:52:00.000Z"
        />
      </div>
    </PullRequestActionsContext.Provider>
  );
}

/** The app's page: its own words in its own look, and the height it asks for. */
const CONNECTOR_APP_PAGE = `data:text/html,${encodeURIComponent(
  `<body style="font:14px sans-serif;color:gray;margin:16px"><h3 style="margin:0">Oslo</h3><p>Rain from noon, 6 degrees.</p><p>Sleet by evening, 1 degree.</p><script>parent.postMessage(${scriptLiteral(
    { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "size", height: 128 },
  )}, "*");</script>`,
)}`;

const CONNECTOR_APP: Extract<ConnectorAppRunOutcome, { readonly kind: "ready" }> = {
  kind: "ready",
  serverName: "Weather",
  resourceUri: "ui://weather/forecast",
  pageBytes: 1_024,
  leftOut: [],
  strict: false,
  permissions: [],
  hosts: [],
  frameOrigins: [],
};

const CONNECTOR_APP_TURN: ConnectorAppTurn = {
  client: {
    runConnectorApp: async (request) =>
      request.run ? { ...CONNECTOR_APP, page: CONNECTOR_APP_PAGE } : CONNECTOR_APP,
  },
  mode: THREAD_ROUTE.folder,
  threadId: String(SURFACE_IDS.thread),
  turnId: "request-1",
};

/** A step whose connector answered with an app, running in the thread's own column. */
function ConnectorAppScene() {
  return (
    <section aria-label="Thread workspace" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <UserTurn at={beforeNow(180)} text="What is the weather in Oslo today?" />
          <article
            aria-label="Assistant message"
            className="checkout-workspace__message turn-agent"
          >
            <TurnActivityRows
              activity={{
                reasoning: "",
                rows: [
                  {
                    kind: "tool",
                    id: "call-forecast",
                    toolName: "mcp__weather__forecast",
                    state: "completed",
                    summary: "Forecast for Oslo.",
                    connectorApp: { pageDigest: "a".repeat(64) },
                  },
                ],
              }}
              connectorApps={CONNECTOR_APP_TURN}
              running={false}
            />
          </article>
        </div>
      </div>
    </section>
  );
}

const ENTERPRISE_HOST = "github.acme.example";

const ENTERPRISE_PULL_REQUEST_ACTIONS: PullRequestActions = {
  ...SCENE_PULL_REQUEST_ACTIONS,
  addressOf: (identity) => githubPullRequestUrl(identity, ENTERPRISE_HOST),
};

/**
 * A pull request on the Project's Enterprise host: the bar's "…" menu, which
 * the picture shows open, offers its browser and link entries as for one on
 * github.com. That they lead to the Enterprise host is a test of the address
 * (`githubPullRequestUrl.test.ts`), since a menu item has no address to read.
 */
function EnterprisePullRequestScene() {
  const detail = SCENE_PULL_REQUEST_DETAIL_VIEW.detail;
  if (detail.state !== "observed") return null;
  return (
    <PullRequestActionsContext.Provider value={ENTERPRISE_PULL_REQUEST_ACTIONS}>
      <div className="visual-check__tool">
        <ProjectPullRequestReviewPane
          detail={{ ...detail, url: `https://${ENTERPRISE_HOST}/Ogard-Labs/octant/pull/42` }}
          freshness={SCENE_PULL_REQUEST_DETAIL_VIEW.freshness}
          layout="page"
          linkedThreads={SCENE_PULL_REQUEST_DETAIL_VIEW.linkedThreads}
          onMerge={async () => ({ status: "refused", reason: "not-open" })}
          onOpenLinkedThread={noop}
          onRefresh={noop}
          onUnlinkFromThread={async () => ({ status: "ok" })}
          pullRequestTarget={SCENE_PULL_REQUEST_DETAIL_VIEW.query}
          updatedAt="2026-08-18T08:52:00.000Z"
        />
      </div>
    </PullRequestActionsContext.Provider>
  );
}

const SIGNED_OUT_HOST_VIEW = decodeCodeProjectPullRequestView({
  version: 1,
  query: { version: 1 },
  projects: [
    {
      kind: "connected",
      projectId: CI_PROJECT,
      projectName: "Octant",
      repositoryOwner: "octant-dev",
      repositoryName: "octant",
      host: ENTERPRISE_HOST,
    },
  ],
  rows: [],
  repositoriesTruncated: false,
  pullRequestsTruncated: false,
  freshness: { status: "stale", staleReason: "disconnected" },
  generatedAt: VISUAL_NOW,
});

/**
 * The pull requests of a Project on a recognised GitHub host where gh holds
 * no sign-in: connected and signed out, with the command that signs in.
 */
function SignedOutHostPullRequestsScene() {
  return (
    <div className="visual-check__pane">
      <CodeProjectPullRequests
        load={async () => SIGNED_OUT_HOST_VIEW}
        refresh={async () => SIGNED_OUT_HOST_VIEW}
        storage={{ getItem: () => null, setItem: noop }}
      />
    </div>
  );
}

const GITLAB_PROJECT = decodeProjectId("00000000-0000-4000-8000-000000000102");
const GITLAB_SIGNED_OUT_PROJECT = decodeProjectId("00000000-0000-4000-8000-000000000103");

function gitlabPullRequestsView(): CodeProjectPullRequestView {
  return decodeCodeProjectPullRequestView({
    version: 1,
    query: { version: 1, forges: ["gitlab"] },
    projects: [
      {
        kind: "connected",
        projectId: CI_PROJECT,
        projectName: "Octant",
        repositoryOwner: "octant-dev",
        repositoryName: "octant",
      },
      {
        kind: "connected",
        projectId: GITLAB_PROJECT,
        projectName: "Platform app",
        forge: "gitlab",
        repositoryOwner: "acme/platform",
        repositoryName: "app",
        host: "code.acme.io",
      },
      {
        kind: "unconnected",
        projectId: GITLAB_SIGNED_OUT_PROJECT,
        projectName: "Billing",
        signedOut: { forge: "gitlab", host: "gitlab.example.org" },
      },
    ],
    rows: [
      {
        projectId: CI_PROJECT,
        projectName: "Octant",
        repositoryOwner: "octant-dev",
        repositoryName: "octant",
        number: 41,
        title: "Draw the pull request list wider",
        draft: false,
        state: "open",
        mergeability: "mergeable",
        author: "ada",
        baseBranch: "main",
        headBranch: "feature/wider-list",
        updatedAt: "2026-08-18T08:20:00.000Z",
        checks: "passing",
        review: "approved",
        linkedThreads: [],
      },
      {
        projectId: GITLAB_PROJECT,
        projectName: "Platform app",
        forge: "gitlab",
        repositoryOwner: "acme/platform",
        repositoryName: "app",
        number: 12,
        title: "Read merge requests from the nested group",
        draft: false,
        state: "open",
        mergeability: "conflicting",
        author: "grace",
        baseBranch: "main",
        headBranch: "feature/read",
        updatedAt: "2026-08-18T08:40:00.000Z",
        checks: "failing",
        review: "changes-requested",
        linkedThreads: [],
      },
    ],
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
    projectFreshness: [
      {
        projectId: CI_PROJECT,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
      },
      {
        projectId: GITLAB_PROJECT,
        freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
      },
    ],
    generatedAt: VISUAL_NOW,
  });
}

/**
 * The GitLab connection's reading (Settings › Integrations): one address signed
 * in, one with no sign-in.
 */
async function gitlabConnectionSnapshot(): Promise<GitlabConnectionSnapshot> {
  return {
    glab: { status: "installed", version: "1.140.0" },
    minimumGlabVersion: "1.130.0",
    gitlabVersionFloor: "16.0",
    hosts: [
      {
        state: "signed-out",
        host: decodeForgeHost("gitlab.example.org"),
        reason: "no-login",
        line: "glab holds no sign-in for gitlab.example.org.",
        signInCommand: "glab auth login --hostname gitlab.example.org",
      },
    ],
  };
}

/**
 * The Pull requests page with GitLab included: a GitHub pull request beside a
 * nested-group merge request listed as !12, and a GitLab address where glab
 * holds no sign-in, with the command that signs in.
 */
function GitlabPullRequestsScene() {
  const view = gitlabPullRequestsView();
  return (
    <div className="visual-check__pane">
      <CodeProjectPullRequests
        forges={["gitlab"]}
        load={async () => view}
        readGitlabConnection={gitlabConnectionSnapshot}
        refresh={async () => view}
        storage={{ getItem: () => null, setItem: noop }}
      />
    </div>
  );
}

const GITLAB_DETAIL_QUERY = {
  projectId: GITLAB_PROJECT,
  forge: "gitlab",
  repositoryOwner: "acme/platform",
  repositoryName: "app",
  number: 12,
} as const;

const GITLAB_DETAIL_VIEW = decodeCodeProjectPullRequestDetailView({
  version: 1,
  query: GITLAB_DETAIL_QUERY,
  detail: {
    state: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    number: 12,
    url: "https://code.acme.io/acme/platform/app/-/merge_requests/12",
    title: "Read merge requests from the nested group",
    pullRequestState: "open",
    baseRepository: "acme/platform/app",
    baseBranch: "main",
    headRepository: "acme/platform/app",
    headBranch: "feature/read",
    headSha: "9".repeat(40),
    author: "grace",
    mergeability: "mergeable",
    matchesDeliveryBranch: false,
    description: "Reads the merge requests of a Project in a nested GitLab group.",
    diff: "",
    diffTruncated: false,
    commits: [],
    files: [],
    checks: [
      { name: "test", state: "failure" },
      { name: "lint", state: "success" },
    ],
    reviews: [],
    comments: [],
    reviewDecision: "changes-requested",
    mergeOptions: {
      methods: ["merge", "squash"],
      viewerMayMerge: true,
      autoMerge: false,
      train: false,
    },
  },
  freshness: { status: "fresh", lastSuccessfulRefreshAt: VISUAL_NOW },
  linkedThreads: [],
  generatedAt: VISUAL_NOW,
});

/** The same merge request on a project that merges through a train, waiting in it. */
const GITLAB_TRAIN_VIEW = decodeCodeProjectPullRequestDetailView({
  ...GITLAB_DETAIL_VIEW,
  detail: {
    ...GITLAB_DETAIL_VIEW.detail,
    checks: [
      { name: "test", state: "pending" },
      { name: "lint", state: "success" },
    ],
    reviewDecision: "approved",
    mergeOptions: { methods: ["merge"], viewerMayMerge: true, autoMerge: true, train: true },
  },
});

const gitlabSwitches = (
  mergeWhenReady: CodeProjectPullRequestSwitchesView["mergeWhenReady"],
): CodeProjectPullRequestSwitchesView =>
  decodeCodeProjectPullRequestSwitchesView({
    version: 1,
    target: GITLAB_DETAIL_QUERY,
    mergeWhenReady,
    autoFix: { status: "off" },
    generatedAt: VISUAL_NOW,
  });

/**
 * A GitLab merge request's page: its pipeline and review decision, Merge with
 * the two methods its project allows, Merge when ready off, the Guide tab that
 * says the reviewer and the Guide are not here, and the menu with Open on GitLab
 * and Close. The person's comment and review forms read one open discussion;
 * the tool strips every other write before the page sees it.
 */
function GitlabPullRequestDetailScene() {
  return (
    <div className="visual-check__tool">
      <DockProjectPullRequestReviewTool
        act={async () => ({ status: "done" })}
        layout="page"
        load={async () => GITLAB_DETAIL_VIEW}
        loadSwitches={async () => gitlabSwitches({ status: "off" })}
        onMerge={async () => ({ status: "queued", number: 12 })}
        setMergeWhenReady={async () => ({
          status: "applied",
          view: gitlabSwitches({ status: "off" }),
        })}
        loadActionContext={async () => ({
          status: "read",
          labels: [],
          repositoryLabels: [],
          reviewThreads: [
            {
              id: "6a9c1f0b",
              resolved: false,
              outdated: false,
              path: "src/mergeRequests.ts",
              author: "grace",
              excerpt: "Read the nested group's path once.",
            },
          ],
        })}
        query={GITLAB_DETAIL_QUERY}
        refresh={async () => GITLAB_DETAIL_VIEW}
      />
    </div>
  );
}

/**
 * A GitLab merge request waiting in its project's merge train: Merge when
 * ready is on and says the train holds it, and Merge offers the one method
 * the project allows.
 */
function GitlabMergeTrainScene() {
  return (
    <div className="visual-check__tool">
      <DockProjectPullRequestReviewTool
        layout="page"
        load={async () => GITLAB_TRAIN_VIEW}
        loadSwitches={async () =>
          gitlabSwitches({
            status: "on",
            method: "merge",
            enabledAt: decodeUtcTimestamp(VISUAL_NOW),
            waitingOn: [],
          })
        }
        onMerge={async () => ({ status: "queued", number: 12 })}
        setMergeWhenReady={async () => ({
          status: "applied",
          view: gitlabSwitches({ status: "off" }),
        })}
        query={GITLAB_DETAIL_QUERY}
        refresh={async () => GITLAB_TRAIN_VIEW}
      />
    </div>
  );
}

/**
 * The Browser pane's chrome over its start page. No page is open, so nothing
 * from the web is drawn; without a desktop host the pane is the headless one a
 * browser window gets.
 */
function BrowserScene() {
  return (
    <ToolPane label="Browser">
      <div className="right-utility-dock__tool">
        <BrowserWorkspace client={browserClient()} tab={BROWSER_TAB} />
      </div>
    </ToolPane>
  );
}

/**
 * The Browser pane over a live desktop page with its find row open between
 * the toolbar and the page. The page is a native view, so the picture shows
 * the pane's own rows over an empty page area.
 */
function BrowserFindScene() {
  return (
    <ToolPane label="Browser">
      <BrowserWorkspace
        client={browserLivePageClient()}
        hostBridge={browserFindHostBridge()}
        tab={BROWSER_TAB}
      />
    </ToolPane>
  );
}

/**
 * The side panel's Browser holding one started page. No page row is drawn for
 * one page, so the toolbar holds New page, before the profile.
 */
const ONE_BROWSER_PAGE: BrowserPages = {
  pages: [{ id: "browser", title: "Example Domain" }],
  front: "browser",
  onSelect: noop,
  onClose: noop,
  onNew: noop,
  keyboardInRow: { current: false },
  keyboardInAddress: { current: false },
  keyboardInSideBySide: { current: false },
};

function BrowserNewPageScene() {
  const [client] = useState(browserLivePageClient);
  const [hostBridge] = useState(() => browserFindHostBridge(false));
  return (
    <ToolPane label="Browser">
      <BrowserPagesContext.Provider value={ONE_BROWSER_PAGE}>
        <BrowserWorkspace client={client} hostBridge={hostBridge} tab={BROWSER_TAB} />
      </BrowserPagesContext.Provider>
    </ToolPane>
  );
}

/**
 * A thread's Browser captures: a recording's tile shows its poster, an older
 * recording kept before posters shows the play mark alone, and a screenshot
 * shows its picture.
 */
function BrowserCapturesScene() {
  const [client] = useState(browserCapturesClient);
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          <BrowserCaptureList
            className="thread-column"
            client={client}
            threadId={BROWSER_CAPTURES.threadId}
          />
        </div>
      </div>
    </section>
  );
}

/** Nothing waits here, one computer cannot be asked, and threads there still wait. */
const INBOX_OTHER_COMPUTERS: DecisionAccess = {
  decisions: {
    pendingRequestClient: { list: async () => ({ requests: [], truncated: false }) },
    // Every row here is answered on its own computer, so no client is called.
    answerClients: {} as PendingRequestAnswerClients,
    shared: {
      read: {
        status: "ready",
        read: 1,
        requests: [],
        workflowQuestions: [],
        asks: [],
        lostOfferModes: new Set(),
      },
      refresh: noop,
    },
    feedRevision: 0,
    settings: undefined,
    workspace: undefined,
    modes: [THREAD_ROUTE.checkout],
    now: Date.parse(VISUAL_NOW),
    projectNames: new Map(),
    onOpenThread: noop,
  },
  paired: {
    asks: [],
    failures: [{ hostId: "studio", computer: "Studio Mac" }],
    retry: noop,
    waiting: [
      {
        hostId: "studio",
        computer: "Studio Mac",
        threadId: "00000000-0000-4000-8000-000000000641",
        title: "Publish the release notes",
        awaitingKind: "approval",
      },
      {
        hostId: "studio",
        computer: "Studio Mac",
        threadId: "00000000-0000-4000-8000-000000000642",
        title: "Choose the export format",
        awaitingKind: "user-input",
      },
      {
        hostId: "studio",
        computer: "Studio Mac",
        threadId: "00000000-0000-4000-8000-000000000643",
        title: "Rename the parser module",
      },
    ],
    onOpen: noop,
  },
  onOpenSource: noop,
};

function InboxOtherComputersScene() {
  return (
    <div className="visual-check__pane">
      <InboxView attentionItems={[]} decisionAccess={INBOX_OTHER_COMPUTERS} onOpenThread={noop} />
    </div>
  );
}

const PINNED_BLOCK: HomeCustomWidget = {
  id: "custom:pinned-metric",
  kind: "canvas-block",
  title: "Volume",
  canvasId: decodeCanvasId("11111111-1111-4111-8111-111111111111"),
  blockId: decodeCanvasBlockId("metric-1"),
  sourceLabel: "Signed Q3 report",
  icon: "gauge",
  sizes: ["small", "wide", "large"],
  defaultSize: "small",
};

/** Lines of a half and two quarters, of two halves, and of four quarters. */
const WIDTH_SECTIONS: HomeSections = [
  { id: "needs-you", column: "main", width: "half" },
  { id: "usage", column: "main", width: "quarter" },
  { id: "activity", column: "main", width: "quarter" },
  { id: "finished", column: "main", width: "half" },
  { id: "working-now", column: "main", width: "half" },
  { id: "pull-requests", column: "main", width: "quarter" },
  { id: "your-repositories", column: "main", width: "quarter" },
  { id: "branches-to-push", column: "main", width: "quarter" },
  { id: PINNED_BLOCK.id, column: "main", width: "quarter" },
  { id: "open-issues", column: "main", width: "full" },
];

/** Home with sections side by side, and nothing in the side column. */
function HomeWidthsScene() {
  return (
    <div className="visual-check__pane">
      <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
        <HomePage
          counts={{ needYou: 1, working: 2, finished: 3 }}
          customization={{
            order: [],
            visibility: [],
            sections: WIDTH_SECTIONS,
            customWidgets: [PINNED_BLOCK],
          }}
          displayName="Grace"
          onCustomizationChange={noop}
          onNewThread={noop}
          sources={{
            ...homeMoreSources(),
            canvas: {
              client: {
                get: async () =>
                  ({ kind: "ready", version: { definition: canvasFixture } }) as never,
              },
              onOpenCanvas: noop,
            },
          }}
        />
      </PlanUsageProvider>
    </div>
  );
}

/** Resolves once `selector` is drawn, or rejects after ten seconds. */
export function drawn(selector: string): () => Promise<void> {
  return async () => {
    const deadline = performance.now() + 10_000;
    while (document.querySelector(selector) === null) {
      if (performance.now() > deadline) throw new Error(`${selector} was never drawn.`);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  };
}

interface SurfaceRenderer {
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}

export const SURFACE_RENDERERS: ReadonlyArray<SurfaceRenderer> = [
  { id: "code-transcript", render: () => <CheckoutTranscriptScene /> },
  { id: "code-transcript-end", render: () => <CheckoutTranscriptScene /> },
  { id: "message-queue", render: () => <MessageQueueScene /> },
  { id: "composer-pills", render: () => <ComposerPillsScene /> },
  { id: "composer-pills-agents", render: () => <ComposerPillsScene /> },
  {
    id: "composer-follow-ups",
    render: () => <FollowUpCardsScene />,
    settled: drawn(".follow-up-card"),
  },
  {
    id: "reading-references",
    render: () => <ReadingReferencesScene />,
    // The thread's chip loads with its own chunk and the issues resolve after
    // a debounce, so the picture waits for all three.
    settled: drawn(
      '.checkout-workspace:has(.turn-user .inline-reference):has(a.inline-reference[href*="linear.app"]):has(a.inline-reference[href*="/issues/12"])',
    ),
  },
  { id: "control-recipes", render: () => <ControlRecipesScene /> },
  {
    id: "home-cards",
    render: () => <HomeGallerySections />,
    settled: drawn('.home-section[data-widget="ci-failures"][data-state="ready"]'),
  },
  {
    id: "home-more-widgets",
    render: () => <HomeMoreWidgetsScene />,
    settled: drawn(
      '.home-columns:has(.home-section[data-widget="your-repositories"][data-state="ready"]):has(.home-section[data-widget="branches-to-push"][data-state="ready"]):has(.home-section[data-widget="routines-due-today"][data-state="ready"])',
    ),
  },
  {
    id: "home-page",
    render: () => <HomePageScene />,
    settled: drawn(BUSY_HOME_READY),
  },
  { id: "home-board-outline", render: () => <HomeOutlineScene /> },
  {
    id: "home-empty",
    render: () => <HomeEmptyScene />,
    settled: drawn(".home-columns[data-quiet]"),
  },
  {
    id: "home-customize",
    render: () => <HomePageScene />,
    settled: drawn(BUSY_HOME_READY),
  },
  {
    id: "home-widths",
    render: () => <HomeWidthsScene />,
    settled: drawn(`${BUSY_HOME_READY} .home-canvas-block`),
  },
  {
    id: "home-widths-customize",
    render: () => <HomeWidthsScene />,
    settled: drawn(`${BUSY_HOME_READY} .home-canvas-block`),
  },
  { id: "home-widget-gallery", render: () => <HomeWidgetGalleryScene /> },
  { id: "inbox-other-computers", render: () => <InboxOtherComputersScene /> },
  {
    id: "terminal-pane",
    render: () => <TerminalScene />,
    // The engine paints its rows once the replay is written.
    settled: drawn(".xterm-rows > div, .xterm-screen canvas"),
  },
  { id: "files-pane", render: () => <FilesScene /> },
  { id: "review-pane", render: () => <ReviewScene />, settled: drawn(".unified-diff") },
  {
    id: "thread-auto-fix-offer",
    render: () => <ThreadAutoFixOfferScene />,
    settled: async () => {
      await drawn("button[aria-label='Start Auto-fix for octant/app#42']")();
      await drawn("button[aria-label='Merge octant/app#42 when ready']")();
    },
  },
  { id: "thread-parallel-review", render: () => <ParallelReviewScene /> },
  {
    id: "pull-request-side-panel",
    render: () => <PullRequestSidePanelScene />,
    settled: drawn(".pr-detail__prose table"),
  },
  {
    id: "pull-request-redraft",
    render: () => <PullRequestSidePanelScene redraft />,
    settled: drawn(".pr-redraft__actions button"),
  },
  {
    id: "pull-request-menu",
    render: () => <PullRequestMenuScene />,
    settled: drawn(".pr-detail__prose table"),
  },
  {
    id: "pull-request-test-skips",
    render: () => <TestSkipsScene />,
    settled: drawn(".new-test-skips"),
  },
  { id: "pull-request-test-skips-merge", render: () => <TestSkipsMergeScene /> },
  {
    id: "connector-app",
    render: () => <ConnectorAppScene />,
    settled: drawn(".connector-app__frame"),
  },
  {
    id: "connector-app-full-screen",
    render: () => <ConnectorAppScene />,
    settled: drawn(".connector-app__frame"),
  },
  {
    id: "pull-request-enterprise",
    render: () => <EnterprisePullRequestScene />,
    settled: drawn('button[aria-label="More pull request actions"]'),
  },
  {
    id: "pull-requests-signed-out-host",
    render: () => <SignedOutHostPullRequestsScene />,
    settled: drawn(".pr-page__sign-in button"),
  },
  {
    id: "pull-requests-gitlab",
    render: () => <GitlabPullRequestsScene />,
    settled: drawn(".pr-page__sign-in code"),
  },
  {
    id: "pull-request-gitlab-detail",
    render: () => <GitlabPullRequestDetailScene />,
    settled: drawn('.pr-detail__tools button[aria-label^="More "]'),
  },
  {
    id: "pull-request-gitlab-merge-train",
    render: () => <GitlabMergeTrainScene />,
    settled: drawn('[aria-label="Automatic actions"] [role="switch"]'),
  },
  {
    id: "browser-pane",
    render: () => <BrowserScene />,
    settled: drawn(".browser-workspace__chrome"),
  },
  {
    id: "browser-find",
    render: () => <BrowserFindScene />,
    settled: drawn(".browser-find"),
  },
  {
    id: "browser-new-page",
    render: () => <BrowserNewPageScene />,
    settled: drawn('.browser-workspace__chrome button[aria-label="New page"]'),
  },
  {
    id: "browser-captures",
    render: () => <BrowserCapturesScene />,
    settled: drawn(
      '.browser-captures__list:has(img[alt="Recording of Checkout"]):has(img[alt="Capture of Order placed"])',
    ),
  },
];
