import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeActiveWorkRow, type ActiveWorkRow } from "@octant/contracts/active-work";
import {
  decodeCodeBoardCard,
  decodeCodeBoardView,
  type CodeBoardQuery,
} from "@octant/contracts/code-operations";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  decodeWorkBoardCard,
  decodeWorkBoardView,
  type WorkBoardQuery,
} from "@octant/contracts/work-board";
import type { ReactNode } from "react";
import type { ActiveWorkHost } from "../activeWork/useActiveWork";
import { AgentsCenter } from "../agents/AgentsCenter";
import { CheckoutBoard } from "../checkout/CheckoutBoard";
import { InboxView, type InboxDecisionSource } from "../inbox/InboxView";
import type { PendingRequestAnswerClients } from "../pendingRequests/pendingRequests";
import { useNarrowViewport } from "../shell/useShellPresentation";
import type { SettleListed } from "../threadBoard/SettleThread";
import {
  agentRunClient,
  CODE_PROJECT,
  RELEASE_NOTES,
  SCENE_PROJECTS,
  STOREFRONT,
  VISUAL_NOW,
} from "./fixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const id = (tail: number) => `00000000-0000-4000-8000-0000000074${String(tail)}`;
const ago = (minutes: number) => new Date(Date.parse(VISUAL_NOW) - minutes * 60_000).toISOString();

const CLAUDE = id(90);
const FINISHED = { status: "waiting", statusReason: "delivery-waiting" };
const NO_REQUESTS = { items: [], hiddenCount: 0 };

const shared = (tail: number, title: string, projectId: string, minutes: number) => ({
  threadId: id(tail),
  projectId,
  title,
  deliverySatisfaction: "waiting",
  providerInstanceId: CLAUDE,
  modelId: "claude-opus-5",
  executing: false,
  pullRequestSummaries: NO_REQUESTS,
  recovery: { kind: "ok" },
  followUp: false,
  lastMeaningfulActivityAt: ago(minutes),
});

const codeCard = (
  tail: number,
  title: string,
  project: { readonly id: unknown },
  minutes: number,
  overrides: Record<string, unknown> = {},
) =>
  decodeCodeBoardCard({
    ...shared(tail, title, String(project.id), minutes),
    ...FINISHED,
    checkoutId: id(91),
    checkoutKind: "managed-worktree",
    outcomeKind: "opened-pr",
    worktree: {
      kind: "available",
      checkoutId: id(91),
      path: "/Users/example/Dev/Worktrees/parser",
      head: { kind: "branch", name: "fix/parser-newline", oid: "a".repeat(40) },
    },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    planProgress: { kind: "none" },
    githubFreshness: "fresh",
    ...overrides,
  });

const CODE_CARDS = [
  codeCard(11, "Accept a missing trailing newline in the parser", CODE_PROJECT, 18, {
    pullRequestSummaries: {
      items: [
        {
          identity: {
            projectId: CODE_PROJECT.id,
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 214,
          },
          title: "Accept a missing trailing newline",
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
  }),
  codeCard(12, "Checkout totals round twice", STOREFRONT, 190, {
    changedFiles: {
      kind: "observed",
      freshness: "fresh",
      changedPathCount: 4,
      stagedCount: 0,
      committedAhead: 1,
      workingTreeClean: true,
      insertions: 38,
      deletions: 12,
    },
  }),
  // Started with no Project, so no list names one for it.
  codeCard(16, "Rename the backup folders by date", { id: id(92) }, 300),
  codeCard(13, "Which currency should refunds use?", STOREFRONT, 6, {
    statusReason: "awaiting-input",
    deliverySatisfaction: "pending",
  }),
  codeCard(14, "Move the importer to streams", CODE_PROJECT, 2, {
    status: "in-progress",
    statusReason: "executing",
    deliverySatisfaction: "pending",
    executing: true,
  }),
];

const WORK_CARD = decodeWorkBoardCard({
  ...shared(15, "What changed since the last release", String(RELEASE_NOTES.id), 65),
  ...FINISHED,
  deliveryTarget: "What changed since the last release",
  binding: { kind: "bound", workingDirectory: "." },
  activeRequest: { kind: "none" },
  artifacts: { count: 0 },
  citations: { count: 0, staleCount: 0 },
  goal: { kind: "none" },
  childRuns: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
  staleEvidence: false,
});

const loadCheckout = async (query: CodeBoardQuery) =>
  decodeCodeBoardView({ version: 1, query, cards: CODE_CARDS, generatedAt: VISUAL_NOW });
const loadFolder = async (query: WorkBoardQuery) =>
  decodeWorkBoardView({ version: 1, query, cards: [WORK_CARD], generatedAt: VISUAL_NOW });
const settleListed: SettleListed = () => async () => false;

function FinishedBoardScene() {
  return (
    <div className="visual-check__pane">
      <CheckoutBoard
        isNarrow={useNarrowViewport()}
        loadBoard={loadCheckout}
        onOpenThread={noop}
        onSelectPullRequest={noop}
        projects={SCENE_PROJECTS}
        providerKinds={new Map([[CLAUDE, "claude"]])}
        providerLabels={new Map([[CLAUDE, "Claude"]])}
        settleListed={settleListed}
        storage={{ getItem: () => null, setItem: noop }}
        folder={{ loadBoard: loadFolder, onOpenThread: noop }}
      />
    </div>
  );
}

/** The window's pending-request source with nothing in it, which names the Projects. */
const NOTHING_ASKED: InboxDecisionSource = {
  pendingRequestClient: { list: async () => ({ requests: [], truncated: false }) },
  answerClients: {} as PendingRequestAnswerClients,
  feedRevision: 0,
  settings: undefined,
  workspace: undefined,
  modes: [THREAD_ROUTE.checkout, THREAD_ROUTE.folder],
  now: Date.parse(VISUAL_NOW),
  projectNames: new Map(SCENE_PROJECTS.map((project) => [String(project.id), project.name])),
  onOpenThread: noop,
};

const activeRow = (tail: number, title: string, minutes: number, row: Record<string, unknown>) =>
  decodeActiveWorkRow({
    kind: "thread",
    mode: THREAD_ROUTE.checkout,
    threadId: id(tail),
    title,
    board: { status: "waiting", reason: "delivery-waiting" },
    pullRequests: [],
    issues: [],
    updatedAt: ago(minutes),
    ...row,
  });

const inProject = (project: { readonly id: unknown; readonly name: string }) => ({
  projectId: project.id,
  projectName: project.name,
});

const computer = (
  hostId: string,
  name: string,
  rows: ReadonlyArray<ActiveWorkRow>,
): ActiveWorkHost => ({
  hostId,
  name,
  reach: "ready",
  revision: 0,
  client: { read: async () => ({ status: "answered", work: { rows, truncated: false } }) },
});

/** Work on two computers, as the Agents page and Navigator's start list it. */
export const ACTIVE_WORK_COMPUTERS = [
  computer(String(LOCAL_HOST_ID), "studio", [
    activeRow(16, "Fix composer focus after send", 4, {
      ...inProject(CODE_PROJECT),
      repository: "octant/octant",
      branch: "fix/composer-focus",
      board: { status: "waiting", reason: "decision-pending" },
    }),
    activeRow(14, "Move the importer to streams", 2, {
      ...inProject(CODE_PROJECT),
      board: { status: "in-progress", reason: "executing" },
    }),
    activeRow(11, "Accept a missing trailing newline in the parser", 18, {
      ...inProject(CODE_PROJECT),
      repository: "octant/octant",
      branch: "fix/parser-newline",
      ownWorktree: true,
      pullRequests: [{ owner: "octant", repository: "octant", number: 214 }],
    }),
    activeRow(15, "What changed since the last release", 65, {
      ...inProject(RELEASE_NOTES),
      mode: THREAD_ROUTE.folder,
    }),
  ]),
  computer("mini", "mini", [
    activeRow(12, "Checkout totals round twice", 190, {
      ...inProject(STOREFRONT),
      repository: "octant/storefront",
      branch: "fix/round-once",
    }),
  ]),
];

/** Waits for the list, then puts the focus on a Settle, which shows with it. */
const settleFocused = async (): Promise<void> => {
  await drawn(".settle-thread")();
  document.querySelector<HTMLElement>(".settle-thread")?.focus();
};

export const FINISHED_THREAD_RENDERERS: ReadonlyArray<{
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled: () => Promise<void>;
}> = [
  { id: "board-finished", render: () => <FinishedBoardScene />, settled: settleFocused },
  {
    id: "inbox-finished",
    render: () => (
      <div className="visual-check__pane">
        <InboxView
          attentionItems={[]}
          decisions={NOTHING_ASKED}
          finished={{ loadCheckout, loadFolder }}
          onOpenThread={noop}
          settleListed={settleListed}
        />
      </div>
    ),
    settled: drawn(".settle-thread"),
  },
  {
    id: "active-work-finished",
    render: () => (
      <div className="visual-check__pane">
        <AgentsCenter
          activeWork={{
            hosts: ACTIVE_WORK_COMPUTERS,
            canOpen: () => true,
            onOpen: noop,
            settleListed,
          }}
          client={agentRunClient()}
        />
      </div>
    ),
    settled: settleFocused,
  },
];
