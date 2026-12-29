import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createAgentRunClient } from "@octant/client-runtime/agent-run-client";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import { decodeNativeHarnessSessionView } from "@octant/contracts";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import {
  decodeThreadPendingRequest,
  type ThreadPendingRequest,
} from "@octant/contracts/pending-requests";
import type { ReactNode } from "react";
import { SubagentProvidersProvider } from "../agents/subagentProviders";
import type { DecisionAccess } from "../decisions/decisionAccess";
import { DecisionsView } from "../decisions/DecisionsView";
import type { ThreadAnswer } from "../decisions/threadAnswers";
import AgentsModule from "../dockModules/AgentsModule";
import { ArtifactDockList } from "../dockModules/ArtifactsModule";
import { InboxView } from "../inbox/InboxView";
import type { PendingRequestAnswerClients } from "../pendingRequests/pendingRequests";
import { ToolHead } from "../surface/ToolParts";
import { ARTIFACT_LISTING, providersWithModels, VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

const noop = (): void => undefined;
const never = async (): Promise<never> => await new Promise<never>(noop);
const id = (n: number) => `00000000-0000-4000-8000-0000000008${String(n).padStart(2, "0")}`;
const THREAD = id(1);
const { claude, codex, instances, observedByInstance } = providersWithModels();
const ago = (seconds: number) => new Date(Date.parse(VISUAL_NOW) - seconds * 1_000).toISOString();

function run(
  n: number,
  task: string,
  model: string,
  more: {
    readonly role?: string;
    readonly provider?: string;
    readonly status: string;
    readonly seconds: number;
    readonly step?: { readonly toolName: string; readonly summary: string };
    readonly result?: string;
  },
) {
  const provider = more.provider ?? claude.id;
  return {
    runId: id(10 + n),
    requestId: id(30 + n),
    parentThreadId: THREAD,
    role: more.role ?? "research",
    task,
    lifecycleStatus: more.status,
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    route: {
      requestedProviderInstanceId: provider,
      requestedModelId: model,
      executionProviderInstanceId: provider,
      executionModelId: model,
      poolDerived: false,
    },
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 2,
    createdAt: ago(more.seconds),
    updatedAt: more.status === "completed" ? ago(more.seconds - 48) : ago(4),
    ...(more.step === undefined ? {} : { latestStep: more.step }),
    ...(more.result === undefined ? {} : { result: { text: more.result } }),
  };
}

const RUNS = [
  run(1, "Invoice PDF", "claude-sonnet-4", {
    role: "review",
    status: "waiting",
    seconds: 192,
  }),
  run(2, "Order page", "claude-sonnet-4", {
    status: "running",
    seconds: 124,
    step: { toolName: "Read", summary: "src/order/Summary.tsx" },
  }),
  run(3, "Diff review", "gpt-5", {
    provider: codex.id,
    role: "review",
    status: "running",
    seconds: 71,
    step: { toolName: "Grep", summary: "roundTotal in src" },
  }),
  run(4, "Invoice email", "claude-haiku-4", {
    status: "completed",
    seconds: 260,
    result: "Same total as the order page",
  }),
];

const SESSION = decodeNativeHarnessSessionView({
  session: {
    id: id(50),
    threadId: THREAD,
    mode: THREAD_ROUTE.checkout,
    leadSlotId: "default",
    lead: { hostId: id(51), providerInstanceId: claude.id, modelId: "claude-opus-4" },
    status: "running",
    turnsRun: 7,
    cutovers: 0,
    startedAt: ago(1_800),
    updatedAt: ago(4),
    version: 4,
  },
  routes: [],
  turns: [],
  reductions: [],
  interventions: [],
  activatedFollowUpIds: [],
  questions: [],
});

const agentRuns = createAgentRunClient({
  baseUrl: "http://127.0.0.1",
  fetch: async (input) =>
    String(input).includes("/parent-summary")
      ? Response.json({ parentThreadId: decodeAgentRunParentThreadId(THREAD), entries: RUNS })
      : await never(),
  windowCapability: "visual-check",
});

const harness = createNativeHarnessClient({
  baseUrl: "http://127.0.0.1",
  fetch: async (input) =>
    String(input).endsWith(`/sessions/${THREAD}`)
      ? Response.json({ view: SESSION })
      : await never(),
  windowCapability: "visual-check",
});

function Agents() {
  return (
    <SubagentProvidersProvider
      instances={instances}
      observedByInstance={observedByInstance}
      showMarks
    >
      <AgentsModule
        agentRunClient={agentRuns}
        nativeHarnessClient={harness}
        subject={{ mode: THREAD_ROUTE.checkout, threadId: THREAD }}
      />
    </SubagentProvidersProvider>
  );
}

const QUESTION = decodeThreadPendingRequest({
  mode: THREAD_ROUTE.checkout,
  kind: "decision",
  projectId: id(60),
  threadId: THREAD,
  threadTitle: "Speed up the product search",
  text: "The email and the PDF agree now. Should I open the pull request?",
  options: [
    { label: "Open it", recommended: true, detail: "Review can start today." },
    { label: "Wait for the invoice tests", recommended: false },
  ],
  requestedAt: ago(130),
  answer: { threadId: THREAD, checkoutId: id(61), operationId: id(62) },
});

const ANSWERS: ReadonlyArray<ThreadAnswer> = [
  { id: "1", asked: "Run the cart tests", answer: "Allowed for this session", at: 9 },
  { id: "2", asked: "Round each line, or only the total?", answer: "Only the total", at: 34 },
  {
    id: "3",
    asked: "Which currency should the examples use?",
    answer: "Norwegian kroner, with two decimals",
    at: 52,
  },
  { id: "4", asked: "Delete the old rounding helper", answer: "Denied", at: 71 },
].map(({ at, ...answer }) => ({ ...answer, answeredAt: ago(at * 60) }));

/** A choice of four with what each leads to, which takes an answer of the person's own. */
const FOUR_CHOICES = decodeThreadPendingRequest({
  ...QUESTION,
  text: "Which orders should the new rounding apply to?",
  why: "Old invoices keep their totals whichever you pick.",
  options: [
    { label: "New orders only", recommended: true, detail: "Nothing already sent changes." },
    { label: "Open orders too", recommended: false, detail: "Eleven carts get a new total." },
    { label: "Everything from this month", recommended: false },
    { label: "Ask me for each order", recommended: false },
  ],
  deferralKey: "d".repeat(64),
  requestedAt: ago(400),
});

/** A question the agent waits on mid-turn, answered by one of its choices. */
const PLAIN_QUESTION = decodeThreadPendingRequest({
  mode: THREAD_ROUTE.checkout,
  kind: "question",
  projectId: id(60),
  threadId: THREAD,
  threadTitle: "Speed up the product search",
  text: "Which branch should I base this on?",
  options: [{ label: "main" }, { label: "release" }],
  requestedAt: ago(60),
  answer: { threadId: THREAD, checkoutId: id(61), requestId: "question-1" },
});

const DECISION_CLIENT: PendingRequestClient = {
  list: never,
  listDecisions: never,
  defer: never,
  resolveDecision: never,
};

function decisionAccess(
  requests: ReadonlyArray<ThreadPendingRequest>,
  pendingRequestClient?: PendingRequestClient,
): DecisionAccess {
  return {
    decisions: {
      shared: {
        read: {
          status: "ready",
          read: 1,
          requests,
          asks: [],
          workflowQuestions: [],
          lostOfferModes: new Set(),
        },
        refresh: noop,
      },
      answerClients: {} as PendingRequestAnswerClients,
      pendingRequestClient,
      feedRevision: 0,
      settings: undefined,
      workspace: undefined,
      modes: [THREAD_ROUTE.checkout],
      now: Date.parse(VISUAL_NOW),
      projectNames: new Map([[id(60), "storefront"]]),
      onOpenThread: noop,
    },
    onOpenSource: noop,
  };
}

function Decisions() {
  return <DecisionsView {...decisionAccess([QUESTION])} answers={ANSWERS} threadId={THREAD} />;
}

function Artifacts() {
  const { entries } = ARTIFACT_LISTING;
  const own = new Set(entries.slice(0, 2).map((entry) => String(entry.canvasId)));
  return (
    <section aria-label="Project artifacts" className="dock-artifacts tool-pane">
      <ToolHead title="2 artifacts from this thread" />
      <ArtifactDockList
        entries={entries}
        observedAt={VISUAL_NOW}
        onOpen={noop}
        threadCanvasIds={own}
      />
    </section>
  );
}

/** What a thread hands off, asks and makes, each in the box the side panel gives it. */
function AgentTools(props: { readonly children: ReadonlyArray<ReactNode> }) {
  return (
    <div className="visual-check__tools">
      {props.children.map((tool, index) => (
        <div className="right-utility-dock__tool" key={index}>
          {tool}
        </div>
      ))}
    </div>
  );
}

export const AGENT_TOOL_RENDERERS = [
  {
    id: "tools-agents",
    render: () => (
      <AgentTools>
        {[<Agents key="agents" />, <Decisions key="decisions" />, <Artifacts key="artifacts" />]}
      </AgentTools>
    ),
    settled: async () => {
      await drawn(".agent-list-row")();
      await drawn(".native-harness-card__facts")();
    },
  },
  {
    id: "tools-decisions",
    render: () => (
      <AgentTools>
        {[
          <DecisionsView
            {...decisionAccess([FOUR_CHOICES], DECISION_CLIENT)}
            key="four"
            threadId={THREAD}
          />,
          <DecisionsView {...decisionAccess([PLAIN_QUESTION])} key="question" threadId={THREAD} />,
          <InboxView
            attentionItems={[]}
            decisionAccess={decisionAccess([FOUR_CHOICES], DECISION_CLIENT)}
            key="inbox"
            onOpenThread={noop}
          />,
        ]}
      </AgentTools>
    ),
  },
];
