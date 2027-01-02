import { lazy, Suspense, useId, useMemo, useRef, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeCheckoutIdentity, ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeProviderSessionId } from "@octant/contracts/providers";
import type { ThreadId } from "@octant/contracts/thread-id";
import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { StatusMark } from "../ui/StatusMark";
import { ArrowLeft, List, Maximize2, Network, X } from "../ui/icons";
import type { BranchIntegrationPlan, Choice } from "./BoardBranchPreview";
import type { CheckoutThreadOpenTarget } from "./CheckoutBoard";
import { CoordinatorDependencyGraph } from "./CoordinatorDependencyGraph";
import type { CoordinatorWorkerRequestSource } from "./CoordinatorWorkerRequests";
import { PullRequestChip } from "./PullRequestChip";
import {
  COORDINATOR_WORKER_SECTION_ORDER,
  type CoordinatorWorkerRow,
  type CoordinatorWorkerState,
} from "./coordinatorWorkerPanel";
import {
  useCoordinatorWorkersPanelState,
  type CoordinatorConversationTargetInput,
} from "./coordinatorWorkersPanelStore";
import type { CoordinatorWorkersSource } from "./CoordinatorWorkersPanel";
import { useCoordinatorWorkspaceGraph } from "./useCoordinatorWorkspaceGraph";
import "../styles/tool-parts.css";

const BoardBranchDialog = lazy(() => import("./BoardBranchDialog"));

export interface CoordinatorBranchPreviewContext {
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly coordinatorThread: Pick<ThreadWithCheckout, "id" | "checkoutId" | "deliveryTarget">;
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly threads: ReadonlyArray<ThreadWithCheckout>;
  readonly checkouts: ReadonlyArray<CodeCheckoutIdentity>;
  readonly onOpenThread?: (target: CheckoutThreadOpenTarget) => void;
}

/** What has a result to combine; a failed worker can be added by hand. */
const TICKED_AT_FIRST: ReadonlySet<CoordinatorWorkerState> = new Set([
  "finished",
  "idle",
  "in-review",
]);

function workerBranchChoices(
  coordinatorThreadId: string,
  context: CoordinatorBranchPreviewContext | undefined,
  rows: ReadonlyArray<CoordinatorWorkerRow>,
): ReadonlyArray<Choice> {
  if (context === undefined) return [];
  const checkoutById = new Map(context.checkouts.map((item) => [String(item.id), item] as const));
  const stateOf = new Map(rows.map((row) => [row.threadId, row.state] as const));
  const items: Choice[] = [];
  for (const thread of context.threads) {
    if (
      String(thread.coordinatorThreadId) !== coordinatorThreadId ||
      // Branches of two Projects never combine.
      String(thread.projectId) !== String(context.projectId) ||
      thread.lifecycle !== "active"
    ) {
      continue;
    }
    const checkout = checkoutById.get(String(thread.checkoutId));
    if (
      checkout === undefined ||
      (checkout.kind !== "managed-worktree" && checkout.kind !== "existing-worktree") ||
      checkout.availability !== "available" ||
      checkout.head.kind !== "branch"
    ) {
      continue;
    }
    const standing = stateOf.get(String(thread.id));
    items.push({
      threadId: thread.id,
      projectId: thread.projectId,
      checkoutId: thread.checkoutId,
      title: thread.title,
      branch: checkout.head.name,
      worktree: checkout.kind === "managed-worktree" ? "Managed worktree" : "Project worktree",
      head: checkout.head.oid,
      idle: thread.markedDoneAt === undefined,
      ...(standing === undefined ? {} : { standing }),
      kind: checkout.kind,
    });
  }
  return new Set(items.map((item) => item.branch)).size >= 2 ? items : [];
}

function formatIntegrationPlanPrompt(plan: BranchIntegrationPlan): string {
  const ordered = plan.sources
    .map(
      (source, index) =>
        `${String(index + 1)}. ${source.branch} (${source.commit.slice(0, 12)}) — ${source.title}`,
    )
    .join("\n");
  return [
    `Combine these verified worker branches onto base branch \`${plan.baseBranch}\` (base commit ${plan.baseCommit.slice(0, 12)}) in this order:`,
    ordered,
    `Acceptance criteria: ${plan.acceptanceCriteria}`,
    "Create an integration branch or worker to apply them cleanly and verify the acceptance criteria before reporting back.",
  ].join("\n\n");
}

/**
 * The Workers panel beside a coordinator's transcript. It loads when Workers
 * is first opened, so it costs the window's first load nothing.
 */

/**
 * The line of facts under a title. A fact shows whole or not at all. On a
 * thread the person put here the line stays one line and gives way from its
 * end; on a worker it takes another line, since each fact there says something
 * no other place does.
 */
function WorkerFacts(props: {
  readonly row: CoordinatorWorkerRow;
  readonly now: number;
  readonly handedBack: boolean;
}) {
  const { row } = props;
  const model = (
    <span className="coordinator-workers-panel__model" data-fact="model" title={row.modelLabel}>
      {row.modelLabel}
    </span>
  );
  const flow =
    row.flow === undefined ? null : (
      <span
        className="coordinator-workers-panel__model"
        data-fact="flow"
        title={`Review flow: ${row.flow}`}
      >
        <span className="sr-only">Review flow: </span>
        {row.flow}
      </span>
    );
  const time =
    row.updatedAt === undefined ? null : (
      <span className="coordinator-workers-panel__model" data-fact="time" title={row.updatedAt}>
        {relativeTimeLabel(row.updatedAt, props.now)}
      </span>
    );
  if (row.directed !== true)
    return (
      <span className="coordinator-workers-panel__facts">
        {row.projectName === undefined ? null : (
          <span
            className="coordinator-workers-panel__model"
            data-fact="project"
            title={`Works in ${row.projectName}`}
          >
            <span className="sr-only">Works in </span>
            {row.projectName}
          </span>
        )}
        {model}
        {flow}
        {time}
      </span>
    );
  // Beside a pull request the line has no room for the model too, so the label
  // comes first there instead of standing after an empty place.
  const short = row.pullRequest !== undefined;
  if (props.handedBack)
    return (
      <span className="coordinator-workers-panel__facts" data-directed="">
        {short ? null : <span className="coordinator-workers-panel__gives">{model}</span>}
        <span className="coordinator-workers-panel__model" data-fact="handed-back">
          Handed back
        </span>
        <span className="coordinator-workers-panel__gives" data-first="">
          {short ? model : null}
          {flow}
          {time}
        </span>
      </span>
    );
  return (
    <span className="coordinator-workers-panel__facts" data-directed="">
      {model}
      <span className="coordinator-workers-panel__gives" data-first="">
        {flow}
        {time}
        <span className="coordinator-workers-panel__model" data-fact="added">
          Added by you
        </span>
      </span>
    </span>
  );
}

function WorkerRow(props: {
  readonly row: CoordinatorWorkerRow;
  readonly headingId: string;
  readonly now: number;
  readonly waitingReason?: string | undefined;
  /** It was handed back here a moment ago and only keeps its place. */
  readonly handedBack: boolean;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
  readonly onHandBack?: ((threadId: string, byPointer: boolean) => void) | undefined;
}) {
  const { row } = props;
  const handBack = row.directed === true ? props.onHandBack : undefined;
  const select = props.onSelectPullRequest;
  const waitingReason = row.waitingReason ?? props.waitingReason;
  return (
    <li className="coordinator-workers-panel__row" data-state={row.state}>
      <OctantButton
        aria-describedby={props.headingId}
        className="coordinator-workers-panel__open"
        onClick={() => props.onOpen(row.threadId)}
        type="button"
        variant="bare"
      >
        <span className="coordinator-workers-panel__title" title={row.title}>
          {row.title}
        </span>
        {row.progress === undefined ? null : (
          <span
            className="coordinator-workers-panel__progress"
            title={`${row.progress.count} tasks done, now: ${row.progress.step}`}
          >
            {row.progress.count}
            <span className="sr-only"> tasks done</span>
            {` · ${row.progress.step}`}
          </span>
        )}
        {waitingReason === undefined ? null : (
          <span className="coordinator-workers-panel__waiting" title={waitingReason}>
            {waitingReason}
          </span>
        )}
        <WorkerFacts handedBack={props.handedBack} now={props.now} row={row} />
      </OctantButton>
      {row.pullRequest === undefined ? null : (
        <PullRequestChip
          checks={row.pullRequest.checks}
          className="coordinator-workers-panel__pull-request"
          number={row.pullRequest.identity.number}
          state={row.pullRequest.state}
          {...(select === undefined ? {} : { onOpen: () => select(row) })}
        />
      )}
      {handBack === undefined ? null : (
        <OctantButton
          aria-label={`Hand back ${row.title}`}
          disabled={props.handedBack}
          onClick={(event) => handBack(row.threadId, event.detail > 0)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Hand back
        </OctantButton>
      )}
    </li>
  );
}

/** A row the person handed back with the pointer, and where it stood. */
interface HeldRow {
  readonly row: CoordinatorWorkerRow;
  readonly index: number;
}

/** The section's rows, with those just handed back still in their places. */
function withHeld(
  rows: ReadonlyArray<CoordinatorWorkerRow>,
  held: ReadonlyArray<HeldRow>,
): ReadonlyArray<CoordinatorWorkerRow> {
  const placed = [...rows];
  for (const { index, row } of [...held].sort((a, b) => a.index - b.index)) {
    placed.splice(index, 0, row);
  }
  return placed;
}

function Section(props: {
  readonly state: CoordinatorWorkerState;
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly held: ReadonlyArray<HeldRow>;
  readonly now: number;
  readonly waitingByThreadId?: ReadonlyMap<string, string> | undefined;
  readonly onOpen: (threadId: string) => void;
  readonly onSelectPullRequest?: ((row: CoordinatorWorkerRow) => void) | undefined;
  readonly onHandBack?: ((threadId: string, byPointer: boolean) => void) | undefined;
}) {
  const headingId = useId();
  const folded = props.state === "settled";
  const [shown, setShown] = useState(!folded);
  const drawn = withHeld(props.rows, props.held);
  if (drawn.length === 0) return null;
  const presentation = WORKER_STATE_PRESENTATION[props.state];
  return (
    <section aria-label={presentation.label} className="coordinator-workers-panel__section">
      <div className="tool-part__head">
        <StatusMark state={presentation} />
        <h3 className="tool-part__name" id={headingId}>
          {presentation.label}
        </h3>
        <span className="tool-part__count">{props.rows.length}</span>
      </div>
      {shown ? (
        <ul>
          {drawn.map((row) => (
            <WorkerRow
              handedBack={props.held.some((item) => item.row === row)}
              headingId={headingId}
              key={row.threadId}
              now={props.now}
              onOpen={props.onOpen}
              onHandBack={props.onHandBack}
              onSelectPullRequest={props.onSelectPullRequest}
              row={row}
              waitingReason={props.waitingByThreadId?.get(row.threadId)}
            />
          ))}
        </ul>
      ) : null}
      {folded ? (
        <OctantButton
          aria-expanded={shown}
          onClick={() => setShown((current) => !current)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {shown ? "Show less" : "Show more"}
        </OctantButton>
      ) : null}
    </section>
  );
}

export interface CoordinatorGraphContext {
  readonly client: Pick<CheckoutThreadClient, "readCoordinatorGraph">;
  readonly coordinatorThreadId: ThreadId;
  readonly pendingRequestSource?: CoordinatorWorkerRequestSource;
  readonly onInspectPartialEdits?: (threadId: ThreadId) => void;
  readonly onFollowUpWorker?: (threadId: ThreadId, prompt: string) => Promise<void>;
  readonly onNavigateToTarget?: (target: CoordinatorConversationTargetInput) => void;
}

export default function CoordinatorWorkersPanel(props: {
  readonly coordinatorThreadId: string;
  readonly coordinatorTitle: string;
  readonly source: CoordinatorWorkersSource;
  readonly now?: number;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  readonly onPreviewBranches?: () => void;
  readonly branchPreview?: CoordinatorBranchPreviewContext;
  readonly graphContext?: CoordinatorGraphContext;
}) {
  const { state, setOpen, setView, setFullPane, selectNode, navigateToTarget } =
    useCoordinatorWorkersPanelState(props.coordinatorThreadId);
  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const now = props.now ?? Date.now();
  // A row handed back keeps its place until the pointer leaves the panel. The
  // one below would move up under it and take the next press.
  const [handedBack, setHandedBack] = useState<ReadonlyArray<HeldRow>>([]);
  const held = handedBack.filter(
    (item) => !props.source.rows.some(({ threadId }) => threadId === item.row.threadId),
  );
  const handBack = (threadId: string, byPointer: boolean) => {
    const row = props.source.rows.find((candidate) => candidate.threadId === threadId);
    if (byPointer && row !== undefined) {
      const index = withHeld(
        props.source.rows.filter(({ state: of }) => of === row.state),
        held.filter((item) => item.row.state === row.state),
      ).indexOf(row);
      setHandedBack((current) => [
        ...current.filter((item) => item.row.threadId !== threadId),
        { row, index },
      ]);
    }
    props.source.onHandBack?.(threadId);
  };
  const hasGraph = props.graphContext !== undefined;
  const { homeProjectId } = props.source;
  const activeView = hasGraph ? state.view : "list";
  const graph = useCoordinatorWorkspaceGraph({
    client: props.graphContext?.client,
    coordinatorThreadId: props.graphContext?.coordinatorThreadId,
    enabled: hasGraph,
  });
  const { waitingByThreadId, pendingWaitingNodes } = useMemo(() => {
    const map = new Map<string, string>();
    const pendingNodes: Array<{
      readonly assignmentId: string;
      readonly title: string;
      readonly waitingReason: string;
      readonly modelLabel?: string;
      readonly projectName?: string;
    }> = [];
    const nodes = graph.snapshot?.nodes;
    if (nodes === undefined) return { waitingByThreadId: map, pendingWaitingNodes: pendingNodes };
    const titles = new Map<string, string>();
    for (const node of nodes) {
      titles.set(node.assignmentId, node.title);
      if (node.threadId !== undefined) titles.set(String(node.threadId), node.title);
      if (node.proposalId !== undefined) titles.set(node.proposalId, node.title);
    }
    const formatReason = (node: (typeof nodes)[number]): string | undefined => {
      const reason = node.waitingReason;
      if (reason === undefined) return undefined;
      const names = (reason.prerequisiteIds ?? []).map((id) => titles.get(id) ?? id);
      if (reason.kind === "missing-prerequisites" && names.length > 0) {
        return `Waiting on prerequisites: ${names.join(", ")}`;
      }
      if (reason.kind === "prerequisite-failed" && names.length > 0) {
        return `Blocked by failed prerequisite: ${names.join(", ")}`;
      }
      if (reason.kind === "prerequisite-archived" && names.length > 0) {
        return `Blocked by archived prerequisite: ${names.join(", ")}`;
      }
      return reason.message;
    };
    for (const node of nodes) {
      const text = formatReason(node);
      if (text === undefined) continue;
      if (node.threadId !== undefined) {
        map.set(String(node.threadId), text);
      } else if (node.status === "queued" || node.status === "blocked") {
        pendingNodes.push({
          assignmentId: node.assignmentId,
          title: node.title,
          waitingReason: text,
          ...(node.modelName === undefined ? {} : { modelLabel: node.modelName }),
          ...(homeProjectId === undefined || String(node.destination.projectId) === homeProjectId
            ? {}
            : {
                projectName:
                  node.destination.restricted === true
                    ? "another Project"
                    : node.destination.projectName,
              }),
        });
      }
    }
    return { waitingByThreadId: map, pendingWaitingNodes: pendingNodes };
  }, [graph.snapshot, homeProjectId]);
  const combinableCount = props.source.rows.filter(
    (row) =>
      row.directed !== true &&
      row.projectName === undefined &&
      (row.state === "in-review" || row.state === "settled"),
  ).length;
  const branchChoices = useMemo(
    () => workerBranchChoices(props.coordinatorThreadId, props.branchPreview, props.source.rows),
    [props.coordinatorThreadId, props.branchPreview, props.source.rows],
  );
  const previewFn = props.branchPreview?.checkoutThreadClient.previewBranches;
  const canOpenInlinePreview =
    props.branchPreview !== undefined && previewFn !== undefined && branchChoices.length >= 2;
  const showPreviewButton =
    activeView === "list" &&
    (canOpenInlinePreview || (props.onPreviewBranches !== undefined && combinableCount >= 2));
  return (
    <aside
      aria-label={`Workers of ${props.coordinatorTitle}`}
      className="coordinator-workers-panel"
      data-full-pane={hasGraph && state.fullPane ? "true" : undefined}
      data-view={activeView}
      onPointerLeave={() => setHandedBack([])}
    >
      <header className="coordinator-workers-panel__header">
        {hasGraph ? (
          <>
            <div className="coordinator-workers-panel__heading-group">
              {state.fullPane ? (
                <OctantButton
                  onClick={() => setFullPane(false)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <ArrowLeft aria-hidden="true" size={16} />
                  Back to conversation
                </OctantButton>
              ) : null}
              <h2>Workers</h2>
            </div>
            <div className="coordinator-workers-panel__header-actions">
              <OctantToggleGroup
                aria-label="Workers view"
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "list" || next === "graph") setView(next);
                }}
                value={[activeView]}
              >
                <OctantToggleGroupItem aria-label="List" value="list">
                  <List aria-hidden="true" size={16} />
                  List
                </OctantToggleGroupItem>
                <OctantToggleGroupItem aria-label="Graph" value="graph">
                  <Network aria-hidden="true" size={16} />
                  Graph
                </OctantToggleGroupItem>
              </OctantToggleGroup>
              {activeView === "graph" && !state.fullPane ? (
                <OctantIconButton label="Open Graph full pane" onClick={() => setFullPane(true)}>
                  <Maximize2 aria-hidden="true" size={16} />
                </OctantIconButton>
              ) : null}
              <OctantIconButton label="Close Workers" onClick={() => setOpen(false)}>
                <X aria-hidden="true" size={16} />
              </OctantIconButton>
            </div>
          </>
        ) : (
          <>
            <h2>Workers</h2>
            <OctantIconButton label="Close Workers" onClick={() => setOpen(false)}>
              <X aria-hidden="true" size={16} />
            </OctantIconButton>
          </>
        )}
      </header>
      {showPreviewButton ? (
        <OctantButton
          {...(canOpenInlinePreview ? { "aria-haspopup": "dialog" as const } : {})}
          className="self-start"
          ref={previewTrigger}
          onClick={() => {
            if (canOpenInlinePreview) setBranchDialogOpen(true);
            else props.onPreviewBranches?.();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Preview branches
        </OctantButton>
      ) : null}
      {branchDialogOpen &&
      canOpenInlinePreview &&
      props.branchPreview !== undefined &&
      previewFn !== undefined ? (
        <Suspense fallback={null}>
          <BoardBranchDialog
            initialBaseBranch={
              props.branchPreview.coordinatorThread.deliveryTarget.proposedBaseBranch
            }
            initialProject={props.branchPreview.projectId}
            initialSources={branchChoices
              .filter((row) => row.standing === undefined || TICKED_AT_FIRST.has(row.standing))
              .slice(0, 6)}
            onChecked={() => undefined}
            onClose={() => setBranchDialogOpen(false)}
            onIntegrateWithCoordinator={async (plan) => {
              const context = props.branchPreview;
              if (context === undefined) return;
              const prompt = formatIntegrationPlanPrompt(plan);
              const reference = await context.checkoutThreadClient.putEvidence(
                context.coordinatorThread.id,
                prompt,
              );
              const outcome = await context.checkoutThreadClient.executeOperation({
                kind: "start-provider-turn",
                operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
                threadId: context.coordinatorThread.id,
                checkoutId: context.coordinatorThread.checkoutId,
                sessionId: decodeProviderSessionId(globalThis.crypto.randomUUID()),
                prompt: reference,
              });
              if (outcome.kind === "operation-failed") {
                throw new Error(outcome.failure.message || "The plan was refused.");
              }
              if (outcome.kind !== "provider-turn-state" || outcome.state !== "running") {
                throw new Error(
                  (outcome.kind === "provider-turn-state" ? outcome.failure?.message : undefined) ||
                    "The turn did not start.",
                );
              }
            }}
            onOpenThread={props.branchPreview.onOpenThread}
            preview={previewFn}
            projectNames={
              new Map([[String(props.branchPreview.projectId), props.branchPreview.projectName]])
            }
            projects={[[props.branchPreview.projectId, [...branchChoices]]]}
            ready
            trigger={previewTrigger}
          />
        </Suspense>
      ) : null}
      {activeView === "graph" ? (
        <CoordinatorDependencyGraph
          {...(props.graphContext?.client === undefined
            ? {}
            : { client: props.graphContext.client })}
          coordinatorThreadId={props.coordinatorThreadId}
          {...(graph.error === undefined ? {} : { error: graph.error })}
          fullPane={state.fullPane}
          loading={graph.loading}
          {...(props.graphContext?.onFollowUpWorker === undefined
            ? {}
            : { onFollowUpWorker: props.graphContext.onFollowUpWorker })}
          {...(props.graphContext?.onInspectPartialEdits === undefined
            ? {}
            : { onInspectPartialEdits: props.graphContext.onInspectPartialEdits })}
          onOpenPlanOrProposal={(target) => {
            navigateToTarget(target);
            props.graphContext?.onNavigateToTarget?.(target);
          }}
          onOpenWorker={props.source.onOpenWorker}
          onRefresh={graph.refresh}
          onSelectNode={selectNode}
          {...(props.onSelectPullRequest === undefined
            ? {}
            : { onSelectPullRequest: props.onSelectPullRequest })}
          {...(props.graphContext?.pendingRequestSource === undefined
            ? {}
            : { pendingRequestSource: props.graphContext.pendingRequestSource })}
          rows={props.source.rows}
          {...(state.selectedNodeId === undefined ? {} : { selectedNodeId: state.selectedNodeId })}
          {...(graph.snapshot === undefined ? {} : { snapshot: graph.snapshot })}
          stale={graph.stale}
        />
      ) : (
        <>
          {props.source.rows.length === 0 &&
          held.length === 0 &&
          pendingWaitingNodes.length === 0 ? (
            <p className="coordinator-workers-panel__empty">
              No workers yet. Ask the coordinator to start some.
            </p>
          ) : null}
          {pendingWaitingNodes.length > 0 ? (
            <section aria-label="Queued and waiting" className="coordinator-workers-panel__section">
              <h3>{`Queued · ${String(pendingWaitingNodes.length)}`}</h3>
              <ul>
                {pendingWaitingNodes.map((node) => (
                  <li className="coordinator-workers-panel__row" key={node.assignmentId}>
                    <OctantButton
                      className="coordinator-workers-panel__open"
                      onClick={() => {
                        selectNode(node.assignmentId);
                        setView("graph");
                      }}
                      type="button"
                      variant="bare"
                    >
                      <span className="coordinator-workers-panel__title" title={node.title}>
                        {node.title}
                      </span>
                      <span
                        className="coordinator-workers-panel__waiting"
                        title={node.waitingReason}
                      >
                        {node.waitingReason}
                      </span>
                      {node.modelLabel === undefined && node.projectName === undefined ? null : (
                        <span className="coordinator-workers-panel__facts">
                          {node.projectName === undefined ? null : (
                            <span
                              className="coordinator-workers-panel__model"
                              data-fact="project"
                              title={`Will work in ${node.projectName}`}
                            >
                              <span className="sr-only">Will work in </span>
                              {node.projectName}
                            </span>
                          )}
                          {node.modelLabel === undefined ? null : (
                            <span
                              className="coordinator-workers-panel__model"
                              data-fact="model"
                              title={node.modelLabel}
                            >
                              {node.modelLabel}
                            </span>
                          )}
                        </span>
                      )}
                    </OctantButton>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {COORDINATOR_WORKER_SECTION_ORDER.map((sectionState) => (
            <Section
              key={sectionState}
              now={now}
              held={held.filter(({ row }) => row.state === sectionState)}
              onHandBack={props.source.onHandBack === undefined ? undefined : handBack}
              onOpen={props.source.onOpenWorker}
              onSelectPullRequest={props.onSelectPullRequest}
              rows={props.source.rows.filter((row) => row.state === sectionState)}
              state={sectionState}
              waitingByThreadId={waitingByThreadId}
            />
          ))}
        </>
      )}
    </aside>
  );
}
