import type { CodePlannerWorkProposal, CodeThreadId } from "@octant/contracts";
import {
  approveCoordinatorProposalBatch,
  declineCoordinatorProposalBatch,
  type CoordinatorProposalNotStartedWorker,
} from "@octant/client-runtime/coordinator-proposal-approval";
import { WORKER_ROLE_NAMES } from "@octant/domain";
import { useState } from "react";
import { coordinatorChoiceNote } from "../agents/coordinatorWorkers";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { PlannerProposalReview } from "./plannerProposalCreation";
import { readPlannerAttempt } from "./plannerProposalAttempt";
import {
  PlannerProposalReviewDialog,
  usePlannerState,
  type PlannerReviewProps,
} from "./plannerProposalReview";

/**
 * The workers a coordinator proposed while its starts need approval
 * (docs/design/coordinator-threads.md), shown in the coordinator's own thread
 * above its composer. They are the same planner proposals the Project
 * overview lists: Review and approve opens the same creation review, and both
 * decisions go through the versioned planner proposal routes, so a proposal
 * decided in another window or in the overview reads as decided here.
 */
export function CoordinatorProposalCards(
  props: PlannerReviewProps & { readonly coordinatorThreadId: CodeThreadId },
) {
  const { client } = props.controller;
  const planner = usePlannerState({ controller: props.controller, projectId: props.projectId });
  const [review, setReview] = useState<PlannerProposalReview>();
  const [batchNotStartedState, setBatchNotStartedState] = useState<{
    readonly coordinatorThreadId: string;
    readonly workers: ReadonlyArray<CoordinatorProposalNotStartedWorker>;
  }>();
  if (!planner.supported) return null;
  const batchNotStarted =
    batchNotStartedState?.coordinatorThreadId === String(props.coordinatorThreadId)
      ? batchNotStartedState.workers
      : [];
  const proposals = (planner.view?.proposals ?? []).filter(
    (entry) =>
      entry.proposal.fromCoordinator === true &&
      entry.proposal.status === "pending" &&
      String(entry.proposal.plannerThreadId) === String(props.coordinatorThreadId),
  );
  // The review closes with its card: once the host records the proposal as
  // approved or declined, here or in another window, nothing is left to decide.
  const reviewing =
    review === undefined
      ? undefined
      : proposals.find((entry) => String(entry.proposal.id) === String(review.proposal.id));
  if (proposals.length === 0 && batchNotStarted.length === 0) return null;
  const disabled = !planner.current || planner.busy || props.creating === true;
  const coordinatorThread = props.controller.bootstrap?.threads.find(
    (candidate) => String(candidate.id) === String(props.coordinatorThreadId),
  );
  const batchEligible = proposals.filter((entry) => readPlannerAttempt(entry).status === "none");
  const canBatchApprove =
    batchEligible.length >= 2 &&
    coordinatorThread !== undefined &&
    client.executePlannerProposal !== undefined;
  // Each proposed worker is one of the cards that ask in the stack above the
  // composer, so they stand in it as its own children rather than in a
  // section of their own; what the planner says about all of them reads first.
  return (
    <>
      {!planner.ready || planner.failure !== undefined ? (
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
      {canBatchApprove ? (
        <div
          aria-label="Batch proposal actions"
          className="coordinator-worker-card-actions"
          role="group"
        >
          <OctantButton
            disabled={disabled}
            onClick={() =>
              void planner.mutate(async () => {
                if (
                  client.executePlannerProposal === undefined ||
                  coordinatorThread === undefined
                ) {
                  return { status: "refused", message: "Proposal decisions are unavailable." };
                }
                const outcome = await approveCoordinatorProposalBatch({
                  port: {
                    execute: (command) => client.execute(command),
                    executePlannerProposal: client.executePlannerProposal,
                    putEvidence: (id, text) => client.putEvidence(id, text),
                    executeOperation: (command) => client.executeOperation(command),
                    readBranchPrefix: async () =>
                      props.controller.bootstrap?.settings.worktrees?.branchPrefix,
                  },
                  entries: batchEligible,
                  coordinator: coordinatorThread,
                });
                setBatchNotStartedState(
                  outcome.notStartedWorkers !== undefined && outcome.notStartedWorkers.length > 0
                    ? {
                        coordinatorThreadId: String(props.coordinatorThreadId),
                        workers: outcome.notStartedWorkers,
                      }
                    : undefined,
                );
                if (outcome.failure !== undefined) {
                  const created = outcome.approved + outcome.notStarted;
                  const notStartedNote =
                    outcome.notStarted > 0 ? ` (${String(outcome.notStarted)} did not start)` : "";
                  return {
                    status: "refused",
                    message: `Approved ${String(created)} of ${String(batchEligible.length)}${notStartedNote}: ${outcome.failure}`,
                  };
                }
                if (outcome.notStarted > 0) {
                  const created = outcome.approved + outcome.notStarted;
                  return {
                    status: "refused",
                    message: `Created ${String(created)} workers, but ${String(outcome.notStarted)} did not start. Open each affected worker to retry its first turn.`,
                  };
                }
                return { status: "confirmed" };
              })
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            {`Approve all (${String(batchEligible.length)})`}
          </OctantButton>
          <OctantButton
            disabled={disabled}
            onClick={() =>
              void planner.mutate(async () => {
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
        const line = roleLine(entry.proposal);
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
                    void planner.mutate(async () =>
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
                {entry.proposal.workerOptions?.choice === undefined ||
                entry.proposal.workerOptions.choice.role === "default" ? null : (
                  <AskAnswer
                    disabled={
                      disabled ||
                      attempt.status !== "none" ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={() =>
                      void planner.mutate(async () =>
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
                <AskAnswer
                  disabled={
                    disabled ||
                    attempt.status !== "none" ||
                    props.onCreateThread === undefined ||
                    client.executePlannerProposal === undefined
                  }
                  onClick={() => setReview(entry)}
                  tone="proceed"
                >
                  Review and approve
                </AskAnswer>
              </>
            }
            context={
              <>
                {line === undefined ? null : <p className="oct-row-detail">{line}</p>}
                <AskWell label="What the worker would do" text={entry.proposal.intent} />
              </>
            }
            detail="A worker the coordinator proposed"
            key={String(entry.proposal.id)}
            kind="proposal"
            label={`Proposed worker: ${entry.proposal.title}`}
            summary={entry.proposal.title}
          >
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
            onClose={() => setReview(undefined)}
            planner={planner}
            review={review}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

/**
 * "Hard problems · Opus 5.5 · <why>": the role the host chose from, the
 * model, and the coordinator's reason, for a proposal chosen from the roles.
 */
function roleLine(proposal: CodePlannerWorkProposal): string | undefined {
  const options = proposal.workerOptions;
  if (options === undefined) return undefined;
  const parts: string[] = [];
  const choice = options.choice;
  if (choice !== undefined) {
    const note = choice.why === undefined ? coordinatorChoiceNote(choice) : choice.why;
    for (const part of [
      WORKER_ROLE_NAMES[choice.role],
      options.modelName ?? options.modelId,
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
