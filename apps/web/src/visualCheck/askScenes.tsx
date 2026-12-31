import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AgentRunClient,
  AgentRunParentSummaryResponse,
} from "@octant/client-runtime/agent-run-client";
import type { AutomationClient } from "@octant/client-runtime/automation-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import {
  decodeAgentRunConversationResponse,
  decodeAgentRunId,
  decodeAgentRunParentThreadId,
  decodeNativeHarnessApproval,
  decodeNativeHarnessQuestion,
  decodeNativeHarnessSessionView,
  decodeProjectMemoryProposal,
  decodeRoutineFinishWaitProposal,
  type AgentRunConversationResponse,
  type NativeHarnessSessionView,
} from "@octant/contracts";
import type { CredentialRequestCard as CredentialRequest } from "@octant/contracts/credential-request";
import type { ThreadSecretRequestCard } from "@octant/contracts/thread-secrets";
import type { ReactNode } from "react";
import { ChildRunRequests, type ChildRunInteractionsClient } from "../agents/ChildRunRequests";
import { SubagentThread } from "../agents/SubagentThread";
import { RoutineProposalPrompt } from "../automation/RoutineProposalPrompt";
import { CredentialRequestCard } from "../credentials/CredentialRequestCard";
import { ThreadSecretCard } from "../credentials/ThreadSecretCard";
import { ThreadHarnessApproval } from "../harness/ThreadHarnessApproval";
import {
  ProjectMemoryProposalPrompt,
  type ProjectMemoryProposalClient,
} from "../projects/ProjectMemoryProposalPrompt";
import { approvalReason } from "../transcript/approvalReason";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { ProviderQuestionCard } from "../transcript/ProviderQuestionCard";
import { ThreadAsksContext } from "../transcript/threadAsks";
import { VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

/**
 * Scenes for the cards that ask, each drawn by its real component in the
 * stack above a thread's composer: the family of kinds waiting at once, a
 * sign-in with one field and with several, a one-use token, and the harness
 * lead's own approval. Nothing answers them; the clients refuse whatever
 * reaches them. Navigation changes only which request is shown.
 */

const noop = (): void => undefined;

const THREAD_ID = "00000000-0000-4000-8000-000000000701";

/** A sign-in with one masked field, its page to open, and every time it can be kept. */
const DEPLOY_TOKEN: ThreadSecretRequestCard = {
  id: "00000000-0000-4000-8000-000000000a01",
  threadId: THREAD_ID,
  name: "PREVIEW_DEPLOY_TOKEN",
  label: "Preview deploy token",
  kind: "token",
  reason: "Publish a preview build so you can try the fix.",
  url: "https://deploy.example.com/account/tokens",
  delivery: "file",
  fields: [{ name: "PREVIEW_DEPLOY_TOKEN", label: "Preview deploy token", secret: true }],
  lifetimes: ["this-command", "this-turn", "1-hour", "24-hours", "until-archived", "remember"],
  defaultLifetime: "24-hours",
  sources: ["pasted"],
  remembered: [],
  state: "pending",
};

/**
 * A sign-in with two fields, each with its source (a value or a 1Password
 * reference), a plain one with a hint and a masked one, kept for a tool only.
 */
const STAGING_SIGN_IN: ThreadSecretRequestCard = {
  id: "00000000-0000-4000-8000-000000000a02",
  threadId: THREAD_ID,
  name: "STAGING",
  label: "Staging sign-in",
  kind: "token",
  reason: "Sign in to staging to check the composer there before the pull request opens.",
  delivery: "handle",
  fields: [
    { name: "USERNAME", label: "Username", placeholder: "you@example.com", secret: false },
    { name: "PASSWORD", label: "Password", secret: true },
  ],
  lifetimes: ["this-turn", "1-hour", "until-archived"],
  defaultLifetime: "this-turn",
  sources: ["pasted", "onepassword"],
  remembered: [],
  state: "pending",
};

/** The scene's window takes no answer; a card that sent one would say so. */
const answerSecret = async () => ({ status: "not-taken" as const });

/** The sign-in with one masked field, for a scene of a thread somewhere else. */
export const signInAsk = <ThreadSecretCard answer={answerSecret} card={DEPLOY_TOKEN} />;

/** A one-use token for a service Octant calls on the thread's behalf. */
const TRACKER_TOKEN: CredentialRequest = {
  id: "00000000-0000-4000-8000-000000000a03",
  threadId: THREAD_ID,
  label: "Linear API token",
  reason: "Check that this token can read your team's issues.",
  consumer: "Linear",
  destination: "https://api.linear.app",
  actionLabel: "Check access",
  state: "pending",
};

/** The agent asks to write a decision into Project memory. */
const MEMORY_PROPOSAL = decodeProjectMemoryProposal({
  proposalId: "00000000-0000-4000-8000-000000000a04",
  projectId: "00000000-0000-4000-8000-000000000101",
  mode: THREAD_ROUTE.checkout,
  threadId: THREAD_ID,
  change: {
    kind: "create",
    memoryKind: "decision",
    content: "The composer's editor is keyed by the thread, never by the draft.",
  },
  expectedVersion: 0,
  requestedAt: VISUAL_NOW,
});

const memoryProposals: ProjectMemoryProposalClient = {
  listMemoryProposals: async () => [MEMORY_PROPOSAL],
  decideMemoryProposal: async () => ({ kind: "project-memory-proposal-gone" }),
};

/** The harness lead's own approval, waiting on a command. */
const HARNESS_APPROVAL = decodeNativeHarnessApproval({
  id: "00000000-0000-4000-8000-000000000a11",
  toolName: "bash",
  summary: "bash: bun run test apps/web/src/composer --reporter=verbose",
  approvalClass: "shell-commands",
  status: "pending",
  askedAt: VISUAL_NOW,
});

/** The lead's session, running, with that approval waiting. */
const HARNESS_VIEW: NativeHarnessSessionView = decodeNativeHarnessSessionView({
  session: {
    id: "00000000-0000-4000-8000-000000000a10",
    threadId: THREAD_ID,
    mode: THREAD_ROUTE.checkout,
    leadSlotId: "default",
    lead: {
      hostId: "00000000-0000-4000-8000-0000000000aa",
      providerInstanceId: "00000000-0000-4000-8000-000000000001",
      modelId: "frontier-large",
    },
    status: "running",
    turnsRun: 1,
    cutovers: 0,
    startedAt: "2026-08-18T08:50:00.000Z",
    updatedAt: VISUAL_NOW,
    version: 4,
  },
  routes: [],
  turns: [],
  reductions: [],
  interventions: [],
  activatedFollowUpIds: [],
  questions: [],
  approvals: [HARNESS_APPROVAL],
});

const REFUSED = "The visual check answers nothing.";

const harnessClient: Pick<NativeHarnessClient, "decideApproval" | "command"> = {
  decideApproval: async () => ({
    kind: "approval-refused",
    approvalId: HARNESS_APPROVAL.id,
    reason: "not-authorized",
    message: REFUSED,
  }),
  command: async () => ({
    kind: "native-harness-session-refused",
    reason: "not-authorized",
    message: REFUSED,
  }),
};

/** One of each kind of ask, in the order a checkout thread's stack holds them. */
function AskFamily() {
  return (
    <>
      <ProviderApprovalPrompt
        command="bun run test apps/web/src/composer"
        kind="command"
        onAnswer={noop}
        onRememberForProject={noop}
        reason={approvalReason("ask-first")}
        summary="Run the composer tests?"
      />
      <ProviderQuestionCard
        className="checkout-workspace__provider-request"
        onAnswer={noop}
        options={[{ label: "Keep each thread's draft" }, { label: "Clear the draft on switch" }]}
        prompt="Should the editor keep its draft when you switch threads?"
      />
      <ThreadSecretCard answer={answerSecret} card={DEPLOY_TOKEN} />
      <ProjectMemoryProposalPrompt client={memoryProposals} threadId={THREAD_ID} turnActive />
    </>
  );
}

/**
 * Two provider runtime asks that take a decline reason; the scene opens the
 * first one's field while the other request waits.
 */
function DeclineWithReason() {
  return (
    <>
      <ProviderApprovalPrompt
        command="rm -rf apps/web/dist"
        declineWithReason={noop}
        kind="command"
        onAnswer={noop}
        reason={approvalReason("ask-first")}
        summary="Run this command?"
      />
      <ProviderApprovalPrompt
        command="apps/web/src/composer/Composer.tsx"
        declineWithReason={noop}
        kind="edit"
        onAnswer={noop}
        reason={approvalReason("ask-first")}
        summary="Edit this file?"
      />
    </>
  );
}

const PLAN = `## Keep the draft when a thread closes

The composer drops its text because the draft is written **after** the pane is gone.

1. Write the draft in \`useDraft\` before the pane closes.
2. Read it back when the thread opens:
   - only for the thread it belongs to
   - never over text typed since
3. Add a test that closes and opens a thread.

### Files

| File | Change |
| --- | --- |
| \`apps/web/src/composer/useDraft.ts\` | Write on close |
| \`apps/web/src/composer/Composer.test.tsx\` | New test |

\`\`\`sh
bun run test apps/web/src/composer --reporter=verbose --testTimeout=30000 --retry=0
\`\`\`

Background: [how drafts are kept](https://docs.example.com/threads/drafts?view=all).
`;

/** A plan an agent asks to carry out, drawn as a document, and one shown as written. */
function PlanApproval() {
  return (
    <>
      {[
        PLAN,
        "## Steps\n\n1. Stop the worker.\n2. Empty the queue.\n4. Start it, then repeat step 2.",
      ].map((plan) => (
        <ProviderApprovalPrompt
          declineWithReason={noop}
          key={plan}
          levelChange={{ to: "auto-accept-edits", plan }}
          onAnswer={noop}
          summary="Claude finished planning. Start on this plan?"
        />
      ))}
    </>
  );
}

/**
 * Allow for this session beside Allow once, and alone where the agent offers
 * no one-call allow.
 */
function AllowForSession() {
  return (
    <>
      <ProviderApprovalPrompt
        command="bun run test apps/web/src/composer"
        declineWithReason={noop}
        kind="command"
        onAllowForSession={noop}
        onAnswer={noop}
        reason={approvalReason("ask-first")}
        summary="Run the composer tests?"
      />
      <ProviderApprovalPrompt
        command="apps/web/src/composer/Composer.tsx"
        declineWithReason={noop}
        kind="edit"
        onAllowForSession={noop}
        onAnswer={noop}
        reason={approvalReason("ask-first")}
        sessionOnly
        summary="Edit this file?"
      />
    </>
  );
}

/** The proposal reads its client after it mounts; the picture waits for its place in the stack. */
const PROPOSAL_PLACED = drawn(
  ".thread-pending-requests [data-ask-kind='proposal'] .ask-card__place",
);

/**
 * A helper opened as a thread of its own, waiting on its person: the card
 * that asks stands above its composer, as the parent's stack shows it. Its
 * clients read fixed answers, decoded as the host's would be, and refuse any
 * answer, so nothing settles while the picture is taken.
 */
const HELPER_PARENT_ID = decodeAgentRunParentThreadId("00000000-0000-4000-8000-000000000702");
const HELPER_RUN_ID = decodeAgentRunId("00000000-0000-4000-8000-000000000b01");
const HELPER_TASK = "Rebase the composer fix onto the branch the release ships from";
const HELPER_PROVIDER_ID = "00000000-0000-4000-8000-000000000001";

const HELPER_SOURCE = {
  runId: HELPER_RUN_ID,
  providerInstanceId: HELPER_PROVIDER_ID,
  providerName: "Codex",
  modelId: "frontier-large",
  targetFolder: "~/Code/octant",
};

const HELPER_QUESTION = decodeNativeHarnessQuestion({
  id: "00000000-0000-4000-8000-000000000b02",
  source: HELPER_SOURCE,
  prompt: "The fix is on main, but the release ships from release/0.9. Which should I rebase onto?",
  options: ["release/0.9", "main"],
  status: "pending",
  askedAt: "2026-08-18T08:58:40.000Z",
});

/** The helper's own approval, waiting on a command. */
const HELPER_APPROVAL = decodeNativeHarnessApproval({
  id: "00000000-0000-4000-8000-000000000b04",
  source: HELPER_SOURCE,
  toolName: "provider-action",
  summary: "Command · git rebase --onto origin/release/0.9 origin/main fix/composer-focus",
  approvalClass: "child-command",
  status: "pending",
  askedAt: "2026-08-18T08:58:40.000Z",
});

/** The same ask from an agent that offers no one-call allow. */
const HELPER_SESSION_ONLY_APPROVAL = decodeNativeHarnessApproval({
  ...HELPER_APPROVAL,
  source: { ...HELPER_SOURCE, providerName: "Google Antigravity" },
  summary: "execute: git rebase --onto origin/release/0.9 origin/main fix/composer-focus",
});

const HELPER_APPROVAL_ASKS = {
  approvals: [HELPER_APPROVAL],
  approvalAnswers: [{ approvalId: HELPER_APPROVAL.id, session: "offered" as const }],
};

type HelperAsks = Partial<
  Pick<NativeHarnessSessionView, "approvalAnswers" | "approvals" | "questions">
>;

/** The parent's session, with what the helper asks waiting or, once answered, nothing. */
function helperRequestsView(asks: HelperAsks): NativeHarnessSessionView {
  return decodeNativeHarnessSessionView({
    session: {
      id: "00000000-0000-4000-8000-000000000b03",
      threadId: HELPER_PARENT_ID,
      mode: THREAD_ROUTE.checkout,
      leadSlotId: "default",
      lead: {
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: HELPER_PROVIDER_ID,
        modelId: "frontier-large",
      },
      status: "running",
      turnsRun: 1,
      cutovers: 0,
      startedAt: "2026-08-18T08:50:00.000Z",
      updatedAt: VISUAL_NOW,
      version: 6,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    approvals: [],
    ...asks,
  });
}

function helperRequests(asks: HelperAsks): ChildRunInteractionsClient {
  const view = helperRequestsView(asks);
  return {
    session: async () => view,
    decideApproval: async () => ({
      kind: "approval-refused",
      approvalId: HARNESS_APPROVAL.id,
      reason: "not-authorized",
      message: REFUSED,
    }),
    answerQuestion: async () => ({
      kind: "question-refused",
      questionId: HELPER_QUESTION.id,
      reason: "not-authorized",
      message: REFUSED,
    }),
  };
}

/** What the helper said before it asked, and, once answered, the answer and what it did. */
function helperConversation(answered: boolean): AgentRunConversationResponse {
  const asked = [
    {
      sequence: 1,
      kind: "assistant",
      text: "The composer fix is one commit on main. The release branch is three commits behind it and carries its own copy of the focus handling, so the rebase target decides which copy changes.",
      occurredAt: "2026-08-18T08:58:30.000Z",
    },
  ];
  const after = [
    {
      sequence: 2,
      kind: "status",
      text: "answer: release/0.9",
      occurredAt: "2026-08-18T08:59:20.000Z",
    },
    {
      sequence: 3,
      kind: "assistant",
      text: "Rebasing onto release/0.9. The focus handling there keeps the editor keyed by the draft, so I am moving it to the thread key as main does.",
      occurredAt: "2026-08-18T08:59:40.000Z",
    },
  ];
  return decodeAgentRunConversationResponse({
    runId: HELPER_RUN_ID,
    parentThreadId: HELPER_PARENT_ID,
    executionKind: "octant-managed",
    modelId: "frontier-large",
    lifecycleStatus: "running",
    status: "live",
    entries: answered ? [...asked, ...after] : asked,
    truncated: false,
  });
}

const HELPER_SUMMARY: AgentRunParentSummaryResponse = {
  parentThreadId: HELPER_PARENT_ID,
  entries: [
    {
      runId: HELPER_RUN_ID,
      requestId: "00000000-0000-4000-8000-000000000b05",
      parentThreadId: HELPER_PARENT_ID,
      role: "implementation",
      task: HELPER_TASK,
      lifecycleStatus: "running",
      executionKind: "octant-managed",
      usageQuality: "provider-reported",
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 4,
      createdAt: "2026-08-18T08:56:00.000Z",
      updatedAt: "2026-08-18T08:59:40.000Z",
    },
  ],
};

/** Reads the helper and its conversation; it is never steered, stopped or resumed here. */
function helperRuns(answered: boolean): AgentRunClient {
  const conversation = helperConversation(answered);
  const refused = async (): Promise<never> => Promise.reject(new Error(REFUSED));
  return {
    center: async () => ({ items: [] }),
    conversation: async () => conversation,
    parentSummary: async () => HELPER_SUMMARY,
    snapshotCanvas: refused,
    acknowledge: refused,
    cancel: refused,
    steer: refused,
    retry: refused,
    resume: refused,
    usageResume: refused,
  };
}

function HelperThread(props: { readonly answered: boolean; readonly asks: HelperAsks }) {
  return (
    <div className="visual-check__pane">
      <SubagentThread
        client={helperRuns(props.answered)}
        onOpenParent={noop}
        parentThreadId={HELPER_PARENT_ID}
        parentTitle="Fix the composer losing focus after send"
        requests={helperRequests(props.asks)}
        runId={String(HELPER_RUN_ID)}
        title={HELPER_TASK}
      />
    </div>
  );
}

/** The same asks in the stack above the parent thread's composer. */
function HelperAsk(props: { readonly asks: HelperAsks }) {
  return (
    <ChildRunRequests
      client={helperRequests(props.asks)}
      disconnected={false}
      entries={HELPER_SUMMARY.entries}
      onOpenSubagent={noop}
      threadId={String(HELPER_PARENT_ID)}
    />
  );
}

/** An agent's proposal to go on here once another thread has finished its turn. */
const WAIT_PROPOSAL = decodeRoutineFinishWaitProposal({
  kind: "routine-finish-wait-proposal",
  proposalId: "00000000-0000-4000-8000-000000000c01",
  threadId: THREAD_ID,
  mode: "code",
  projectId: "00000000-0000-4000-8000-000000000901",
  displayName: "Continue once the build is fixed",
  action: "same-thread",
  taskPrompt: "The build is fixed. Rebase this branch and run the checks again.",
  targetThreadId: "7f3a1c20-0000-4000-8000-000000000c02",
  targetMode: "code",
  targetProjectId: "00000000-0000-4000-8000-000000000901",
  condition: "turn-finished",
  expiresAt: "2026-08-25T09:00:00.000Z",
  requestedAt: "2026-08-18T08:59:00.000Z",
});

const waitProposals: Pick<AutomationClient, "decideProposal" | "listProposals"> = {
  listProposals: async () => [WAIT_PROPOSAL],
  decideProposal: async () => Promise.reject(new Error(REFUSED)),
};

interface AskRenderer {
  readonly id: string;
  readonly render: () => ReactNode;
  readonly settled?: () => Promise<void>;
}

/** `thread` draws a thread pane with the given cards in the stack above its composer. */
export function askRenderers(
  thread: (asks: ReactNode, shape?: { readonly long: boolean }) => ReactNode,
): ReadonlyArray<AskRenderer> {
  return [
    { id: "ask-stack", render: () => thread(<AskFamily />), settled: PROPOSAL_PLACED },
    {
      id: "ask-stack-end",
      render: () => thread(<AskFamily />),
      settled: async () => {
        await PROPOSAL_PLACED();
        for (const kind of ["permission", "question", "sign-in"]) {
          document
            .querySelector<HTMLButtonElement>(
              `.thread-pending-requests [data-ask-kind='${kind}']:not([hidden]) [aria-label="Next request"]`,
            )
            ?.click();
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      },
    },
    {
      id: "ask-stack-folded",
      render: () => thread(<AskFamily />),
      settled: async () => {
        await PROPOSAL_PLACED();
        document
          .querySelector<HTMLButtonElement>(".ask-card:not([hidden]) .ask-card__fold")
          ?.click();
      },
    },
    { id: "decline-reason-card", render: () => thread(<DeclineWithReason />) },
    { id: "plan-card", render: () => thread(<PlanApproval />) },
    {
      id: "plan-card-end",
      render: () => thread(<PlanApproval />),
      settled: async () => {
        const plan = document.querySelector(".provider-level-change__plan");
        plan?.scrollTo(0, plan.scrollHeight);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      },
    },
    { id: "plan-card-changes", render: () => thread(<PlanApproval />) },
    { id: "plan-card-as-written", render: () => thread(<PlanApproval />) },
    { id: "session-answer-card", render: () => thread(<AllowForSession />) },
    {
      id: "sign-in-card",
      render: () => thread(<ThreadSecretCard answer={answerSecret} card={DEPLOY_TOKEN} />),
    },
    {
      id: "sign-in-card-fields",
      render: () => thread(<ThreadSecretCard answer={answerSecret} card={STAGING_SIGN_IN} />),
    },
    {
      id: "token-card",
      render: () =>
        thread(<CredentialRequestCard answer={async () => false} card={TRACKER_TOKEN} />),
    },
    {
      id: "thread-wait-card",
      render: () =>
        thread(
          <RoutineProposalPrompt client={waitProposals} threadId={THREAD_ID} turnActive={false} />,
        ),
      settled: drawn(".thread-pending-requests [data-ask-kind='proposal']"),
    },
    {
      // The pane supplies the lead's approval to the stack, as WorkspaceView does.
      id: "harness-approval",
      render: () => (
        <ThreadAsksContext
          value={
            <ThreadHarnessApproval
              client={harnessClient}
              reload={async () => undefined}
              threadId={THREAD_ID}
              view={HARNESS_VIEW}
            />
          }
        >
          {thread(null)}
        </ThreadAsksContext>
      ),
    },
    {
      // The same approval above a transcript many windows long.
      id: "harness-approval-long-thread",
      render: () => (
        <ThreadAsksContext
          value={
            <ThreadHarnessApproval
              client={harnessClient}
              reload={async () => undefined}
              threadId={THREAD_ID}
              view={HARNESS_VIEW}
            />
          }
        >
          {thread(null, { long: true })}
        </ThreadAsksContext>
      ),
    },
    // The helper's own thread draws itself; it is not a card in another pane.
    {
      id: "helper-question-thread",
      render: () => <HelperThread answered={false} asks={{ questions: [HELPER_QUESTION] }} />,
    },
    {
      id: "helper-question-thread-answered",
      render: () => <HelperThread answered asks={{}} />,
    },
    {
      id: "helper-approval-thread",
      render: () => <HelperThread answered={false} asks={HELPER_APPROVAL_ASKS} />,
    },
    {
      id: "helper-approval",
      render: () => thread(<HelperAsk asks={HELPER_APPROVAL_ASKS} />),
    },
    {
      id: "helper-approval-session-only",
      render: () =>
        thread(
          <HelperAsk
            asks={{
              approvals: [HELPER_SESSION_ONLY_APPROVAL],
              approvalAnswers: [{ approvalId: HELPER_APPROVAL.id, session: "only" }],
            }}
          />,
        ),
    },
  ];
}
