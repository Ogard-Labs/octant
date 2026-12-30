import type { CodePlannerWorkProposal, ThreadId } from "@octant/contracts";
import {
  coordinatorProposalApprovalBlock,
  coordinatorProposalPlaceFacts,
  coordinatorProposalResumable,
  declineCoordinatorProposalBatch,
  resumeCoordinatorProposal,
  type CoordinatorProposalEntry,
  type CoordinatorProposalNotStartedWorker,
} from "@octant/client-runtime/coordinator-proposal-approval";
import { WORKER_ROLE_NAMES, type PickerGroup } from "@octant/domain";
import { useEffect, useMemo, useRef, useState } from "react";
import { coordinatorChoiceNote } from "../agents/coordinatorWorkers";
import { modelDisplayName } from "../providers/providerModelLabel";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  CoordinatorDelegationPreview,
  hasBlockedOrHeldProposal,
} from "./CoordinatorDelegationPreview";
import { approveAsProposed } from "./approveAsProposed";
import type { PlannerProposalReview } from "./plannerProposalCreation";
import { proposalDestination } from "./proposalDestination";
import { readPlannerAttempt } from "./plannerProposalAttempt";
import {
  PlannerProposalReviewDialog,
  usePlannerState,
  type PlannerReviewProps,
} from "./plannerProposalReview";
import { useCoordinatorConversationNavigation } from "./coordinatorWorkersPanelStore";
import { useCoordinatorWorkspaceGraph } from "./useCoordinatorWorkspaceGraph";

/**
 * The workers a coordinator proposed while its starts need approval
 * (docs/design/coordinator-threads.md), shown in the coordinator's own thread
 * above its composer. They are the same planner proposals the Project
 * overview lists: Review and approve opens the same creation review, and both
 * decisions go through the versioned planner proposal routes, so a proposal
 * decided in another window or in the overview reads as decided here. Work for
 * another Project is reviewed as proposed, since the creation review would
 * prepare the checkout of a Project this thread is not in. A thread that
 * stopped coordinating keeps the cards it left, to decline.
 */
export function CoordinatorProposalCards(
  props: PlannerReviewProps & {
    readonly coordinatorThreadId: ThreadId;
    /** False once the thread stopped coordinating and only its proposals are left. */
    readonly coordinates?: boolean;
  },
) {
  const coordinates = props.coordinates !== false;
  const { client } = props.controller;
  const planner = usePlannerState({ controller: props.controller, projectId: props.projectId });
  const [review, setReview] = useState<PlannerProposalReview>();
  // The control the person last pressed, and the composer below it.
  const pressed = useRef<{ readonly control: HTMLElement; readonly composer?: HTMLElement }>(
    undefined,
  );
  const deciding = !planner.current || planner.busy;
  useEffect(() => {
    if (pressed.current === undefined || deciding) return;
    const { control, composer } = pressed.current;
    const focused = document.activeElement;
    // The review dialog a press opens holds the focus until it is answered.
    if (review !== undefined && (focused === control || focused?.closest("[role='dialog']")))
      return;
    pressed.current = undefined;
    if (focused !== null && focused !== document.body) return;
    // The decision took the focus with it. A control that is still here gets it
    // back; when its card is gone the composer takes it, never the page.
    (control.isConnected ? control : composer)?.focus({ preventScroll: true });
  });
  const press = () => {
    const control = document.activeElement;
    if (!(control instanceof HTMLElement) || control === document.body) return;
    const composer = composerBelow(control);
    pressed.current = { control, ...(composer === undefined ? {} : { composer }) };
  };
  const decide = (action: Parameters<typeof planner.mutate>[0]) => {
    press();
    void planner.mutate(action);
  };
  const [batchNotStartedState, setBatchNotStartedState] = useState<{
    readonly coordinatorThreadId: string;
    readonly workers: ReadonlyArray<CoordinatorProposalNotStartedWorker>;
  }>();
  const graph = useCoordinatorWorkspaceGraph({
    client,
    coordinatorThreadId: props.coordinatorThreadId,
    enabled:
      coordinates &&
      client.readCoordinatorGraph !== undefined &&
      props.controller.status === "ready",
  });
  const navigation = useCoordinatorConversationNavigation(String(props.coordinatorThreadId));
  const [planOpenedForId, setPlanOpenedForId] = useState<string>();
  const lastNavRefreshNonce = useRef(0);
  useEffect(() => {
    const target = navigation.target;
    if (target === undefined || target.nonce === lastNavRefreshNonce.current) return;
    lastNavRefreshNonce.current = target.nonce;
    if (target.kind === "plan" || target.kind === "proposal") {
      setPlanOpenedForId(String(props.coordinatorThreadId));
    }
    graph.refresh();
  }, [navigation.target, props.coordinatorThreadId, graph.refresh]);
  const settledIds = useMemo(() => {
    const ids = new Set<string>();
    for (const thread of props.controller.bootstrap?.threads ?? []) {
      if (thread.markedDoneAt !== undefined || thread.completedAt !== undefined) {
        ids.add(String(thread.id));
      }
    }
    for (const node of graph.snapshot?.nodes ?? []) {
      if (node.status === "settled") {
        ids.add(node.assignmentId);
        if (node.threadId !== undefined) ids.add(String(node.threadId));
        if (node.proposalId !== undefined) ids.add(node.proposalId);
      }
    }
    return ids;
  }, [props.controller.bootstrap?.threads, graph.snapshot]);
  const proposals = (planner.view?.proposals ?? []).filter(
    (entry) =>
      entry.proposal.fromCoordinator === true &&
      entry.proposal.status === "pending" &&
      String(entry.proposal.plannerThreadId) === String(props.coordinatorThreadId),
  );
  const queuedProposals = (planner.view?.proposals ?? []).filter(
    (entry) =>
      entry.proposal.fromCoordinator === true &&
      entry.proposal.status === "queued" &&
      String(entry.proposal.plannerThreadId) === String(props.coordinatorThreadId),
  );
  const hasQueuedOrBlockedPlan = (graph.snapshot?.nodes ?? []).some(
    (node) => node.kind === "queued" && (node.status === "queued" || node.status === "blocked"),
  );
  const hasPlanNavigation =
    navigation.target !== undefined || planOpenedForId === String(props.coordinatorThreadId);
  const hasPlanSurface =
    hasQueuedOrBlockedPlan ||
    (graph.snapshot?.automaticRecords.length ?? 0) > 0 ||
    (graph.snapshot?.fallbackReviews.length ?? 0) > 0 ||
    hasPlanNavigation;
  if (!planner.supported && !hasPlanSurface) return null;
  const batchNotStarted =
    batchNotStartedState?.coordinatorThreadId === String(props.coordinatorThreadId)
      ? batchNotStartedState.workers
      : [];
  // The review closes with its card: once the host records the proposal as
  // approved or declined, here or in another window, nothing is left to decide.
  const reviewing =
    review === undefined
      ? undefined
      : proposals.find((entry) => String(entry.proposal.id) === String(review.proposal.id));
  const nothingAsks = proposals.length === 0 && batchNotStarted.length === 0 && !hasPlanSurface;
  // With the last card gone, what was decided is still said once, unseen.
  if (nothingAsks)
    return planner.notice === undefined ? null : (
      <p role="status" className="visually-hidden">
        {planner.notice}
      </p>
    );
  const disabled = !planner.current || planner.busy || props.creating === true;
  const coordinatorThread = props.controller.bootstrap?.threads.find(
    (candidate) => String(candidate.id) === String(props.coordinatorThreadId),
  );
  const destinationOf = (entry: PlannerProposalReview) =>
    proposalDestination(
      entry,
      {
        projectId: props.projectId,
        projectName: props.projectName,
        accessLimit: props.projectAccess?.accessLimit,
      },
      props.projects,
    );
  const approve = (entries: ReadonlyArray<CoordinatorProposalEntry>) =>
    decide(async () => {
      const { answer, notStarted } = await approveAsProposed({
        client,
        coordinator: coordinatorThread,
        entries,
        settledIds,
        branchPrefix: props.controller.bootstrap?.settings.worktrees?.branchPrefix,
      });
      graph.refresh();
      setBatchNotStartedState(
        notStarted.length > 0
          ? { coordinatorThreadId: String(props.coordinatorThreadId), workers: notStarted }
          : undefined,
      );
      return answer;
    });
  const batchEligible = proposals.filter((entry) => readPlannerAttempt(entry).status === "none");
  const blockedOrHeld = hasBlockedOrHeldProposal(
    batchEligible,
    coordinatorThread?.executionPolicy ?? "approval-gated",
    (entry) => destinationOf(entry).accessLimit,
  );
  const canBatchDecide =
    batchEligible.length >= 2 &&
    coordinatorThread !== undefined &&
    client.executePlannerProposal !== undefined;
  // Each proposed worker is one of the cards that ask in the stack above the
  // composer, so they stand in it as its own children rather than in a
  // section of their own; what the planner says about all of them reads first.
  return (
    <>
      {planner.supported && (!planner.ready || planner.failure !== undefined) ? (
        <OctantAlert tone="warning">
          {!planner.ready
            ? "Proposal decisions need a connection to this computer. Reconnect before deciding."
            : planner.failure}
        </OctantAlert>
      ) : null}
      {planner.notice === undefined ? null : (
        <p role="status" className="oct-row-detail">
          {planner.notice}
        </p>
      )}
      {coordinates ? (
        <CoordinatorDelegationPreview
          {...(props.controller.bootstrap?.settings.worktrees?.branchPrefix === undefined
            ? {}
            : { branchPrefix: props.controller.bootstrap.settings.worktrees.branchPrefix })}
          client={client}
          {...(coordinatorThread === undefined ? {} : { coordinatorThread })}
          coordinatorThreadId={props.coordinatorThreadId}
          disabled={disabled}
          {...(graph.snapshot === undefined ? {} : { graphSnapshot: graph.snapshot })}
          onBatchNotStarted={(workers) =>
            setBatchNotStartedState(
              workers.length > 0
                ? { coordinatorThreadId: String(props.coordinatorThreadId), workers }
                : undefined,
            )
          }
          onDecide={decide}
          onOpenThread={props.onOpenThread}
          onRefreshGraph={graph.refresh}
          onReviewSingle={(entry) => {
            press();
            setReview(entry);
          }}
          {...(props.projectAccess?.accessLimit === undefined
            ? {}
            : { projectAccessLimit: props.projectAccess.accessLimit })}
          projectName={props.projectName ?? "Project"}
          {...(props.projects === undefined ? {} : { projects: props.projects })}
          {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
          proposals={proposals}
          queuedProposals={queuedProposals}
          {...(props.providerGroups === undefined ? {} : { providerGroups: props.providerGroups })}
          {...(props.controller.bootstrap?.threads === undefined
            ? {}
            : { threads: props.controller.bootstrap.threads })}
        />
      ) : null}
      {batchNotStarted.length > 0 ? (
        <OctantAlert tone="warning">
          <p>
            {batchNotStarted.length === 1
              ? "1 approved worker was created, but its first turn did not start. Open it to retry."
              : `${String(batchNotStarted.length)} approved workers were created, but their first turns did not start. Open each worker to retry.`}
          </p>
          <div className="coordinator-worker-card-actions" role="group">
            {batchNotStarted.map((worker) => (
              <OctantButton
                key={String(worker.threadId)}
                onClick={() => props.onOpenThread(worker.threadId)}
                size="sm"
                type="button"
                variant="secondary"
              >
                {`Open ${worker.title}`}
              </OctantButton>
            ))}
            <OctantButton
              onClick={() => setBatchNotStartedState(undefined)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Dismiss
            </OctantButton>
          </div>
        </OctantAlert>
      ) : null}
      {canBatchDecide ? (
        <div
          aria-label="Batch proposal actions"
          className="coordinator-worker-card-actions"
          role="group"
        >
          {coordinates ? (
            <OctantButton
              disabled={disabled || blockedOrHeld}
              focusableWhenDisabled
              onClick={() => approve(batchEligible)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {`Approve all (${String(batchEligible.length)})`}
            </OctantButton>
          ) : null}
          <OctantButton
            disabled={disabled}
            focusableWhenDisabled
            onClick={() =>
              decide(async () => {
                if (client.executePlannerProposal === undefined) {
                  return { status: "refused", message: "Proposal decisions are unavailable." };
                }
                const outcome = await declineCoordinatorProposalBatch({
                  port: { executePlannerProposal: client.executePlannerProposal },
                  entries: batchEligible,
                });
                return outcome.failure !== undefined
                  ? {
                      status: "refused",
                      message: `Declined ${String(outcome.declined)} of ${String(batchEligible.length)}: ${outcome.failure}`,
                    }
                  : { status: "declined" };
              })
            }
            size="sm"
            type="button"
            variant="ghost"
          >
            Decline all
          </OctantButton>
        </div>
      ) : null}
      {proposals.map((entry) => {
        const attempt = readPlannerAttempt(entry);
        const line = roleLine(entry.proposal, props.providerGroups ?? []);
        const destination = destinationOf(entry);
        // A coordinator that stopped here can only have its work declined, also
        // before the host's next read says why.
        const declineOnly = !coordinates;
        const blocked =
          declineOnly && entry.approvalBlocked === undefined
            ? "This thread is no longer a coordinator. The worker can't be approved now, only declined."
            : coordinatorProposalApprovalBlock(entry);
        const { executePlannerProposal } = client;
        return (
          <OctantApprovalCard
            actions={
              <>
                <AskAnswer
                  disabled={
                    disabled ||
                    attempt.status === "blocked" ||
                    client.executePlannerProposal === undefined
                  }
                  onClick={() =>
                    decide(async () =>
                      client.executePlannerProposal === undefined
                        ? { status: "refused", message: "Proposal decisions are unavailable." }
                        : client.executePlannerProposal({
                            kind: "decline-planner-work-proposal",
                            proposalId: entry.proposal.id,
                            expectedVersion: entry.proposalVersion,
                          }),
                    )
                  }
                  tone="way-out"
                >
                  Decline
                </AskAnswer>
                {attempt.status === "blocked" ? (
                  <AskAnswer onClick={() => props.onOpenThread(attempt.threadId)} tone="quiet">
                    Inspect submitted thread
                  </AskAnswer>
                ) : null}
                {!declineOnly &&
                executePlannerProposal !== undefined &&
                coordinatorProposalResumable(entry) ? (
                  <AskAnswer
                    disabled={disabled}
                    onClick={() =>
                      decide(async () => {
                        const outcome = await resumeCoordinatorProposal({
                          port: { executePlannerProposal },
                          entry,
                        });
                        graph.refresh();
                        return outcome.status === "refused"
                          ? outcome
                          : { status: "updated", message: `Resumed ${entry.proposal.title}.` };
                      })
                    }
                    tone="quiet"
                  >
                    Resume
                  </AskAnswer>
                ) : null}
                {declineOnly ||
                entry.approvalBlocked !== undefined ||
                entry.proposal.workerOptions?.choice === undefined ||
                entry.proposal.workerOptions.choice.role === "default" ? null : (
                  <AskAnswer
                    disabled={
                      disabled ||
                      attempt.status !== "none" ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={() =>
                      decide(async () =>
                        client.executePlannerProposal === undefined
                          ? { status: "refused", message: "Proposal decisions are unavailable." }
                          : client.executePlannerProposal({
                              kind: "use-builder-for-planner-work-proposal",
                              proposalId: entry.proposal.id,
                              expectedVersion: entry.proposalVersion,
                            }),
                      )
                    }
                    tone="quiet"
                  >
                    Use Builder instead
                  </AskAnswer>
                )}
                {declineOnly ? null : (
                  <AskAnswer
                    disabled={
                      disabled ||
                      blocked !== undefined ||
                      attempt.status !== "none" ||
                      (!destination.asProposed && props.onCreateThread === undefined) ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={() => {
                      press();
                      setReview(entry);
                    }}
                    tone="proceed"
                  >
                    Review and approve
                  </AskAnswer>
                )}
              </>
            }
            context={
              <>
                {destination.away ? (
                  <p className="oct-row-detail">
                    {[
                      `Works in ${destination.name}`,
                      ...coordinatorProposalPlaceFacts(entry.proposal),
                    ].join(" · ")}
                  </p>
                ) : null}
                {line === undefined ? null : <p className="oct-row-detail">{line}</p>}
                <AskWell label="What the worker would do" text={entry.proposal.intent} />
              </>
            }
            detail={
              destination.away
                ? `A worker the coordinator proposed for ${destination.name}`
                : "A worker the coordinator proposed"
            }
            key={String(entry.proposal.id)}
            kind="proposal"
            label={`Proposed worker: ${entry.proposal.title}`}
            summary={entry.proposal.title}
          >
            {blocked === undefined ? null : <p className="oct-row-detail">{blocked}</p>}
            {attempt.status === "none" ? null : (
              <p className="oct-row-detail" role="status">
                {attempt.status === "blocked"
                  ? "The submitted approval is unresolved. Inspect its thread; another approval or decline stays blocked until this computer records its outcome."
                  : "This window cannot retain approval identity. Session storage is required before approving."}
              </p>
            )}
            {entry.proposal.creationAttempt?.status === "failed" ? (
              <p className="oct-row-detail">
                Creation did not start:{" "}
                {entry.proposal.creationAttempt.message ?? "This computer refused before creation."}{" "}
                Review the current settings before explicitly approving again.
              </p>
            ) : null}
          </OctantApprovalCard>
        );
      })}
      <OctantDialogPresence>
        {review === undefined || reviewing === undefined ? null : (
          <PlannerProposalReviewDialog
            {...props}
            heading="Review the proposed worker"
            onApproveAsProposed={(entry) => approve([entry])}
            onClose={() => setReview(undefined)}
            planner={planner}
            review={review}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

/** The message field of the composer the stack of cards stands above. */
function composerBelow(control: HTMLElement): HTMLElement | undefined {
  let place = control.closest(".ask-stack")?.parentElement;
  while (place !== undefined && place !== null) {
    const field = place.querySelector<HTMLElement>(
      ".composer-frame :is(textarea, [contenteditable='true'])",
    );
    if (field !== null) return field;
    place = place.parentElement;
  }
  return undefined;
}

/**
 * "Hard problems · Opus 5.5 · <why>": the role the host chose from, the
 * model, and the coordinator's reason, for a proposal chosen from the roles.
 */
function roleLine(
  proposal: CodePlannerWorkProposal,
  groups: ReadonlyArray<PickerGroup>,
): string | undefined {
  const options = proposal.workerOptions;
  if (options === undefined) return undefined;
  const parts: string[] = [];
  const choice = options.choice;
  if (choice !== undefined) {
    const note = choice.why === undefined ? coordinatorChoiceNote(choice) : choice.why;
    for (const part of [
      WORKER_ROLE_NAMES[choice.role],
      options.modelName ??
        (options.modelId === undefined
          ? undefined
          : modelDisplayName(groups, {
              providerInstanceId: options.providerInstanceId,
              modelId: options.modelId,
            })),
      note,
    ]) {
      if (part !== undefined) parts.push(part);
    }
  }
  if (options.after !== undefined && options.after.length > 0) {
    parts.push(
      `Waits for ${String(options.after.length)} ${options.after.length === 1 ? "worker" : "workers"}${options.baseFromDependency === true ? " (branches from dependency)" : ""}`,
    );
  }
  return parts.length === 0 ? undefined : parts.join(" · ");
}
