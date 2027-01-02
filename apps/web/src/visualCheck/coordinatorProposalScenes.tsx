import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodePlannerView, decodeThreadWithCheckout } from "@octant/contracts";
import { CoordinatorProposalCards } from "../checkout/CoordinatorProposalCards";
import CoordinatorWorkersPanel from "../checkout/CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { ComposerInput } from "../composer/ComposerInput";
import { RemoteCoordinatorProposals } from "../remote/RemoteCoordinatorProposals";
import { ThreadComposer } from "../composer/ThreadComposer";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { PendingRequests } from "../transcript/PendingRequests";
import { CODE_PROJECT, OCTANT_SITE, STOREFRONT, VISUAL_NOW } from "./fixtures";
import { PROJECT_PAGE_CONTROLLER } from "./projectPageFixtures";
import { ProjectPageScene } from "./projectPageScene";
import { drawn, UserTurn } from "./surfaceScenes";
import "../checkout/coordinator-workers.css";

/**
 * Work a coordinator proposed for another Project than its own, where a person
 * meets it: above the composer of the coordinator's thread, in its review, in
 * the Project overview, and as a worker in the Workers panel. Drawn by the real
 * components over fixed proposals with no host behind them.
 */

const noop = (): void => undefined;
const THREAD = decodeThreadId("11111111-1111-4111-8111-111111111111");
const AT = "2026-08-18T08:40:00.000Z";
const PROJECTS = [CODE_PROJECT, OCTANT_SITE, STOREFRONT];
const ENDED = "The thread that proposed this is no longer a coordinator.";

const COORDINATOR = decodeThreadWithCheckout({
  id: THREAD,
  projectId: CODE_PROJECT.id,
  bindingRevisionId: "70000000-0000-4000-8000-000000000101",
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "30000000-0000-4000-8000-000000000001",
  title: "Release",
  lifecycle: "active",
  coordinator: true,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  deliveryTarget: {
    branchIntent: "feature/release",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "main",
    outcomeKind: "local-implementation",
    confirmedAt: AT,
  },
  version: 1,
  createdAt: AT,
  updatedAt: AT,
});

const proposal = (
  index: number,
  title: string,
  intent: string,
  fields: Record<string, unknown> = {},
  entry: Record<string, unknown> = {},
) => ({
  proposal: {
    id: `70000000-0000-4000-8000-00000000000${String(index)}`,
    projectId: STOREFRONT.id,
    plannerThreadId: THREAD,
    fromCoordinator: true,
    title,
    intent,
    status: "pending",
    proposedAt: AT,
    workerOptions: {
      executionPolicy: "approval-gated",
      modelId: "sonnet",
      modelName: "Sonnet 5.6",
      branchBase: "main",
    },
    ...fields,
  },
  proposalVersion: 1,
  ...entry,
});
const PRICES = [
  "Show the new prices",
  "Read the price list in the release plan and show the new prices on the plans page. Keep the old ones for people who already pay.",
] as const;
const PAGE = [
  "Write the release page",
  "Write the page for this release from the finished work, with one picture for each change.",
] as const;
const LINKS = ["Check the shop's links", "Open every link on the shop's front page."] as const;
const HELD = {
  held: {
    heldAt: AT,
    reason:
      "The device this work came from no longer has Full access, so it starts nothing outside the coordinator's own Project folder.",
  },
};

const plannerView = (proposals: ReadonlyArray<unknown>) =>
  decodeCodePlannerView({
    designation: { kind: "none", projectId: CODE_PROJECT.id, updatedAt: VISUAL_NOW },
    designationVersion: 0,
    proposals,
  });

function controllerWith(
  proposals: ReadonlyArray<unknown>,
  coordinates: boolean,
): CheckoutThreadController {
  const { bootstrap, client } = PROJECT_PAGE_CONTROLLER;
  const view = plannerView(proposals);
  const { coordinator: _role, ...stopped } = COORDINATOR;
  return {
    ...PROJECT_PAGE_CONTROLLER,
    bootstrap:
      bootstrap === undefined
        ? undefined
        : { ...bootstrap, threads: [coordinates ? COORDINATOR : stopped] },
    client: {
      ...client,
      readPlanner: async () => view,
      executePlannerProposal: async () => await new Promise<never>(noop),
    },
  };
}

// One controller per scene for the life of the page, as a window keeps its own.
const WAITING = controllerWith([proposal(1, ...PRICES)], true);
const ON_HOLD = controllerWith([proposal(1, ...PRICES, HELD)], true);
const PLAN = controllerWith(
  [proposal(1, ...PRICES, HELD), proposal(2, ...PAGE, { projectId: OCTANT_SITE.id })],
  true,
);
const LEFT = controllerWith([proposal(1, ...PRICES, {}, { approvalBlocked: ENDED })], false);
const OVERVIEW = controllerWith(
  [
    proposal(1, ...PRICES),
    proposal(2, ...PAGE, { ...HELD, projectId: OCTANT_SITE.id }),
    proposal(3, ...LINKS, {}, { approvalBlocked: ENDED }),
  ],
  true,
);

function ProposalsScene(props: {
  readonly controller: CheckoutThreadController;
  readonly coordinates?: boolean;
}) {
  return (
    <div className="checkout-environment__content" style={{ display: "flex", height: "100vh" }}>
      <section aria-label="Thread conversation" className="checkout-workspace">
        <div className="checkout-workspace__conversation transcript-scroll">
          <div className="checkout-workspace__transcript thread-column">
            <UserTurn at={AT} text="Get the release ready in the app and the shop." />
            <article
              aria-label="Assistant message"
              className="checkout-workspace__message turn-agent"
            >
              <AssistantMessageBody body="The app is ready. The shop still needs its new prices, so I proposed a worker there." />
            </article>
          </div>
        </div>
        <PendingRequests>
          <CoordinatorProposalCards
            controller={props.controller}
            coordinates={props.coordinates !== false}
            coordinatorThreadId={THREAD}
            onOpenThread={noop}
            projectId={CODE_PROJECT.id}
            projectName={CODE_PROJECT.name}
            projects={PROJECTS}
          />
        </PendingRequests>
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
    </div>
  );
}

const worker = (
  threadId: string,
  title: string,
  state: CoordinatorWorkerRow["state"],
  projectName?: string,
): CoordinatorWorkerRow => ({
  threadId,
  title,
  projectId: CODE_PROJECT.id,
  state,
  modelLabel: "Sonnet 5.6",
  updatedAt: new Date(Date.parse(VISUAL_NOW) - 12 * 60_000).toISOString(),
  ...(projectName === undefined ? {} : { projectName }),
});

/** A worker of another Project names it on its line; one at home does not. */
function WorkersScene() {
  return (
    <div style={{ display: "flex", height: "100vh", justifyContent: "flex-end" }}>
      <CoordinatorWorkersPanel
        coordinatorThreadId={THREAD}
        coordinatorTitle="Release"
        now={Date.parse(VISUAL_NOW)}
        source={{
          homeProjectId: String(CODE_PROJECT.id),
          rows: [
            worker("w1", "Show the new prices", "needs-you", STOREFRONT.name),
            worker("w2", "Write the release page", "working", "Customer payments and billing"),
            worker("w3", "Check the upgrade path", "working"),
          ],
          onOpenWorker: noop,
        }}
      />
    </div>
  );
}

/** The same proposals in a browser the host's own person paired. */
const PAIRED = {
  bootstrap: async () => await new Promise<never>(noop),
  execute: async () => await new Promise<never>(noop),
  executeOperation: async () => await new Promise<never>(noop),
  executePlannerProposal: async () => await new Promise<never>(noop),
  putEvidence: async () => await new Promise<never>(noop),
  readPlanner: async () =>
    plannerView([
      proposal(1, ...PRICES),
      proposal(2, ...PAGE, { ...HELD, projectId: OCTANT_SITE.id }),
      proposal(3, ...LINKS, {}, { approvalBlocked: ENDED }),
    ]),
};

const PAIRED_PROJECTS = {
  bootstrap: async () => ({ active: PROJECTS, archived: [], availability: [], memory: [] }),
};

function PairedScene() {
  return (
    <div className="remote-workspace__thread-view" style={{ minHeight: "100vh" }}>
      <RemoteCoordinatorProposals
        actsAsHostPerson
        client={PAIRED}
        projects={PAIRED_PROJECTS}
        thread={COORDINATOR}
      />
      {/* The conversation takes the rest of the height in the paired browser. */}
      <div />
    </div>
  );
}

const cardDrawn = drawn("[aria-label^='Proposed worker']");

export const COORDINATOR_PROPOSAL_RENDERERS = [
  {
    id: "coordinator-away-proposal",
    render: () => <ProposalsScene controller={WAITING} />,
    settled: cardDrawn,
  },
  {
    id: "coordinator-away-proposal-review",
    render: () => <ProposalsScene controller={WAITING} />,
    settled: cardDrawn,
  },
  {
    id: "coordinator-away-proposal-held",
    render: () => <ProposalsScene controller={ON_HOLD} />,
    settled: cardDrawn,
  },
  {
    id: "coordinator-away-plan-held",
    render: () => <ProposalsScene controller={PLAN} />,
    settled: drawn(".delegation-preview"),
  },
  {
    id: "coordinator-left-proposal",
    render: () => <ProposalsScene controller={LEFT} coordinates={false} />,
    settled: cardDrawn,
  },
  {
    id: "coordinator-overview-proposals",
    render: () => <ProjectPageScene controller={OVERVIEW} projects={PROJECTS} />,
    settled: drawn(".code-project-planner__controls"),
  },
  { id: "coordinator-away-workers", render: () => <WorkersScene /> },
  {
    id: "coordinator-paired-proposals",
    render: () => <PairedScene />,
    settled: drawn("[aria-label^='Proposed worker']"),
  },
];
