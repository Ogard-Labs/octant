import type { CodePlannerWorkProposal, CodeThreadId } from "@octant/contracts";
import { WORKER_ROLE_NAMES } from "@octant/domain";
import { useState } from "react";
import { coordinatorChoiceNote } from "../agents/coordinatorWorkers";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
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
  if (!planner.supported) return null;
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
  if (proposals.length === 0) return null;
  const disabled = !planner.current || planner.busy || props.creating === true;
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
  const choice = options?.choice;
  if (options === undefined || choice === undefined) return undefined;
  const note = choice.why === undefined ? coordinatorChoiceNote(choice) : choice.why;
  return [WORKER_ROLE_NAMES[choice.role], options.modelName ?? options.modelId, note]
    .filter((part): part is string => part !== undefined)
    .join(" · ");
}
