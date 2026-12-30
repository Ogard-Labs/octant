import { decodeThreadId } from "@octant/contracts/thread-id";
import type { CodePlannerView, ThreadWithCheckout } from "@octant/contracts";
import { CoordinatorProposalCards } from "../checkout/CoordinatorProposalCards";
import CoordinatorWorkersPanel from "../checkout/CoordinatorWorkersSidePanel";
import type { CoordinatorWorkerRow } from "../checkout/coordinatorWorkerPanel";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";
import { ComposerInput } from "../composer/ComposerInput";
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

const COORDINATOR = {
  id: THREAD,
  projectId: CODE_PROJECT.id,
  title: "Release",
  lifecycle: "active",
  coordinator: true,
  executionPolicy: "approval-gated",
  providerInstanceId: "50000000-0000-4000-8000-000000000001",
  modelId: "model-a",
  deliveryTarget: { proposedBaseBranch: "main" },
} as unknown as ThreadWithCheckout;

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
const HELD = {
  held: { heldAt: AT, reason: "This device no longer has Full access." },
};

function controllerWith(
  proposals: ReadonlyArray<unknown>,
  coordinates: boolean,
): CheckoutThreadController {
  const { bootstrap, client } = PROJECT_PAGE_CONTROLLER;
  const view = {
    designation: { kind: "none", projectId: CODE_PROJECT.id, updatedAt: VISUAL_NOW },
    designationVersion: 0,
    proposals,
  } as unknown as CodePlannerView;
  const { coordinator: _role, ...stopped } = COORDINATOR;
  return {
    ...PROJECT_PAGE_CONTROLLER,
    bootstrap: { ...bootstrap, threads: [coordinates ? COORDINATOR : stopped] },
    client: {
      ...client,
      readPlanner: async () => view,
      executePlannerProposal: async () => await new Promise<never>(noop),
    },
  } as unknown as CheckoutThreadController;
}

// One controller per scene for the life of the page, as a window keeps its own.
const WAITING = controllerWith([proposal(1, ...PRICES)], true);
const ON_HOLD = controllerWith([proposal(1, ...PRICES, HELD)], true);
const LEFT = controllerWith([proposal(1, ...PRICES, {}, { approvalBlocked: ENDED })], false);
const OVERVIEW = controllerWith(
  [
    proposal(1, ...PRICES),
    proposal(2, ...PAGE, { projectId: OCTANT_SITE.id }, { approvalBlocked: ENDED }),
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
];
